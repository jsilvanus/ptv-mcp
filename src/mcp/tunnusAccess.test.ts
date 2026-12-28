import { createServer, type Server } from 'node:http';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import {
  assertToolAllowedForSource,
  createTunnusVerifier,
  TUNNUS_ALLOWED_TOOLS,
  TUNNUS_REFUSED_TOOLS,
  TunnusRefusedToolError,
  TunnusTokenError,
} from './tunnusAccess.js';

type KeyLike = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];

const ISSUER = 'https://tunnus.example.test';
const AUDIENCE = 'https://ptv.example.test/mcp';
const BASE = 'https://ptv.example.test';
const CLIENT = 'toolhub-gateway';

const keys = await generateKeyPair('RS256');

function verifierWith(getKey: NonNullable<Parameters<typeof createTunnusVerifier>[0]['getKey']>) {
  return createTunnusVerifier({
    issuer: ISSUER,
    audiences: [AUDIENCE],
    clientIds: [CLIENT],
    getKey,
  });
}

const verify = verifierWith(async () => keys.publicKey);

async function tokenWith(
  claims: Record<string, unknown> = {},
  options: { iss?: string; aud?: string | string[]; exp?: string | null; key?: KeyLike } = {},
) {
  let jwt = new SignJWT({ client_id: CLIENT, scope: 'mcp', ...claims })
    .setProtectedHeader({ alg: 'RS256', typ: 'at+jwt' })
    .setIssuer(options.iss ?? ISSUER)
    .setAudience(options.aud ?? AUDIENCE)
    .setSubject('tunnus-sub-1')
    .setIssuedAt();
  if (options.exp !== null) jwt = jwt.setExpirationTime(options.exp ?? '5m');
  return jwt.sign(options.key ?? keys.privateKey);
}

describe('verifyTunnusAccessToken', () => {
  it('accepts a token from the configured issuer for this audience and an allowed client', async () => {
    expect(await verify(await tokenWith())).toEqual({
      sub: 'tunnus-sub-1',
      issuer: ISSUER,
      clientId: CLIENT,
      scope: 'mcp',
    });
  });

  it('refuses another issuer, including one that differs only by a trailing slash', async () => {
    await expect(
      verify(await tokenWith({}, { iss: 'https://evil.example.test' })),
    ).rejects.toMatchObject({
      reason: 'wrong_issuer',
    });
    await expect(verify(await tokenWith({}, { iss: `${ISSUER}/` }))).rejects.toMatchObject({
      reason: 'wrong_issuer',
    });
  });

  it('refuses a token for MCP_PUBLIC_URL without /mcp', async () => {
    await expect(verify(await tokenWith({}, { aud: BASE }))).rejects.toMatchObject({
      reason: 'wrong_audience',
    });
  });

  it('refuses a token whose only audience is a path under another app', async () => {
    await expect(verify(await tokenWith({}, { aud: `${BASE}/vuorot/mcp` }))).rejects.toMatchObject({
      reason: 'wrong_audience',
    });
  });

  it('refuses a token without the at+jwt type', async () => {
    const plain = await new SignJWT({ client_id: CLIENT, scope: 'mcp' })
      .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject('tunnus-sub-1')
      .setExpirationTime('5m')
      .sign(keys.privateKey);
    await expect(verify(plain)).rejects.toMatchObject({ reason: 'bad_token' });
  });

  it('refuses a token for another MCP address', async () => {
    await expect(
      verify(await tokenWith({}, { aud: 'https://vuorot.example.test/mcp' })),
    ).rejects.toMatchObject({ reason: 'wrong_audience' });
  });

  it('refuses a token that names several audiences, even if this one is among them', async () => {
    await expect(
      verify(await tokenWith({}, { aud: [AUDIENCE, 'https://vuorot.example.test/mcp'] })),
    ).rejects.toMatchObject({ reason: 'wrong_audience' });
  });

  it('refuses a client that is not on the gateway allowlist', async () => {
    await expect(verify(await tokenWith({ client_id: 'some-other-app' }))).rejects.toMatchObject({
      reason: 'wrong_client',
    });
  });

  it('refuses a token without the mcp scope', async () => {
    await expect(verify(await tokenWith({ scope: 'openid email' }))).rejects.toMatchObject({
      reason: 'missing_scope',
    });
  });

  it('refuses an expired token and a token with no expiry', async () => {
    await expect(verify(await tokenWith({}, { exp: '-1m' }))).rejects.toMatchObject({
      reason: 'bad_token',
    });
    await expect(verify(await tokenWith({}, { exp: null }))).rejects.toMatchObject({
      reason: 'bad_token',
    });
  });

  it('refuses a token signed with a key the issuer does not publish', async () => {
    const other = await generateKeyPair('RS256');
    await expect(verify(await tokenWith({}, { key: other.privateKey }))).rejects.toMatchObject({
      reason: 'bad_token',
    });
  });

  it('refuses an HMAC token', async () => {
    const hmac = await new SignJWT({ scope: 'mcp', client_id: CLIENT })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject('x')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('a-secret-that-is-long-enough-for-hs256-xx'));
    await expect(verify(hmac)).rejects.toMatchObject({ reason: 'bad_token' });
  });

  it('refuses agent accounts, and any account_type other than person', async () => {
    await expect(verify(await tokenWith({ account_type: 'agent' }))).rejects.toMatchObject({
      reason: 'agent_token',
    });
    await expect(verify(await tokenWith({ account_type: 'service' }))).rejects.toMatchObject({
      reason: 'agent_token',
    });
    await expect(verify(await tokenWith({ account_type: 'person' }))).resolves.toMatchObject({
      sub: 'tunnus-sub-1',
    });
  });

  it('refuses garbage', async () => {
    await expect(verify('not-a-jwt')).rejects.toBeInstanceOf(TunnusTokenError);
  });

  it('with the gateway off (no clients), refuses every client', async () => {
    const off = createTunnusVerifier({
      issuer: ISSUER,
      audiences: [AUDIENCE],
      clientIds: [],
      getKey: async () => keys.publicKey,
    });
    await expect(off(await tokenWith())).rejects.toMatchObject({ reason: 'wrong_client' });
  });
});

describe('keys from the issuer discovery document', () => {
  let server: Server;
  let issuer = '';
  let publicJwk: Record<string, unknown>;
  let discoveryIssuer = '';

  beforeAll(async () => {
    publicJwk = { ...(await exportJWK(keys.publicKey)), alg: 'RS256', kid: 'k1', use: 'sig' };
    server = createServer((req, res) => {
      if (req.url === '/tunnus-prefix/.well-known/openid-configuration') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ issuer: discoveryIssuer, jwks_uri: `${issuer}/jwks` }));
      } else if (req.url === '/tunnus-prefix/jwks') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ keys: [publicJwk] }));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    issuer = `http://127.0.0.1:${port}/tunnus-prefix`;
    discoveryIssuer = issuer;
  });

  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  it('finds the keys through jwks_uri, with a path-prefixed issuer and no injected key', async () => {
    const real = createTunnusVerifier({ issuer, audiences: [AUDIENCE], clientIds: [CLIENT] });
    const jwt = await new SignJWT({ client_id: CLIENT, scope: 'mcp' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1', typ: 'at+jwt' })
      .setIssuer(issuer)
      .setAudience(AUDIENCE)
      .setSubject('tunnus-sub-2')
      .setExpirationTime('5m')
      .sign(keys.privateKey);
    await expect(real(jwt)).resolves.toMatchObject({ sub: 'tunnus-sub-2' });
  });

  it('refuses when the discovery document names another issuer', async () => {
    const saved = discoveryIssuer;
    discoveryIssuer = 'http://127.0.0.1:1/elsewhere';
    try {
      const real = createTunnusVerifier({ issuer, audiences: [AUDIENCE], clientIds: [CLIENT] });
      const jwt = await tokenWith({}, { iss: issuer });
      await expect(real(jwt)).rejects.toMatchObject({ reason: 'discovery_failed' });
    } finally {
      discoveryIssuer = saved;
    }
  });
});

describe('tool allowlist for gateway sessions', () => {
  const toolsDir = join(dirname(fileURLToPath(import.meta.url)), 'tools');

  function registeredToolNames(): string[] {
    // Tool names are quoted in the registration calls: 'ptv_<name>'.
    const names = new Set<string>();
    const files = [join(toolsDir, '..', 'mcpServer.ts')];
    for (const file of readdirSync(toolsDir)) {
      if (file.endsWith('.ts') && !file.endsWith('.test.ts')) files.push(join(toolsDir, file));
    }
    for (const file of files) {
      for (const match of readFileSync(file, 'utf8').matchAll(/'(ptv_[a-z_]+)'/g))
        names.add(match[1]!);
    }
    return [...names];
  }

  it('puts every registered tool on exactly one of the two lists', () => {
    const names = registeredToolNames();
    expect(names.length).toBeGreaterThan(30);
    for (const name of names) {
      const onAllowed = TUNNUS_ALLOWED_TOOLS.has(name);
      const onRefused = TUNNUS_REFUSED_TOOLS.has(name);
      expect(onAllowed !== onRefused, `${name} must be on exactly one list`).toBe(true);
    }
  });

  it('refuses a tool that is on neither list', () => {
    expect(() => assertToolAllowedForSource('ptv_brand_new_tool', 'tunnus')).toThrow(
      TunnusRefusedToolError,
    );
  });

  it('refuses approve, apply and publish tools through a gateway session', () => {
    for (const tool of [
      'ptv_resolve_proposal',
      'ptv_apply_changes',
      'ptv_confirm_manual_publish',
    ]) {
      expect(() => assertToolAllowedForSource(tool, 'tunnus')).toThrow(TunnusRefusedToolError);
    }
  });

  it('allows reads, proposals and local sessions', () => {
    expect(() => assertToolAllowedForSource('ptv_propose_changes', 'tunnus')).not.toThrow();
    expect(() => assertToolAllowedForSource('ptv_search_services', 'tunnus')).not.toThrow();
    expect(() => assertToolAllowedForSource('ptv_resolve_proposal', 'local')).not.toThrow();
    expect(() => assertToolAllowedForSource('ptv_resolve_proposal', undefined)).not.toThrow();
  });
});
