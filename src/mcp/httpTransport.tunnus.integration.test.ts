import { createServer, type Server } from 'node:http';
import { randomUUID } from 'node:crypto';
import { exportJWK, generateKeyPair, SignJWT } from 'jose';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig, loadOidcConfig } from '../config.js';
import { createDatabase, type Database } from '../db/client.js';
import { oidcIdentities } from '../db/schema/index.js';
import { IntegrationFixtures, listenLocally } from '../testing/integrationFixtures.js';
import { connectMcpClient, toolText } from '../testing/mcpClient.js';
import { TUNNUS_REFUSED_TOOLS } from './tunnusAccess.js';

/**
 * A Tunnus token on the real /mcp route, with a local key server standing in for
 * Tunnus (discovery + jwks). The gateway's audience is MCP_PUBLIC_URL + /mcp.
 */
describe('POST /mcp with a Tunnus token', () => {
  const baseConfig = loadConfig();
  const db: Database = createDatabase(baseConfig.databaseUrl);
  const fixtures = new IntegrationFixtures(db, baseConfig);
  const publicUrl = 'https://ptv.test.example';
  const audience = `${publicUrl}/mcp`;
  const clientId = 'toolhub-gateway';
  const keys = generateKeyPair('RS256');

  let idp: Server;
  let issuer = '';
  let app: FastifyInstance;
  let baseUrl: string;

  beforeAll(async () => {
    const { publicKey, privateKey } = await keys;
    const jwk = { ...(await exportJWK(publicKey)), alg: 'RS256', kid: 'k1', use: 'sig' };
    idp = createServer((req, res) => {
      if (req.url === '/tunnus/.well-known/openid-configuration') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ issuer, jwks_uri: `${issuer}/jwks` }));
      } else if (req.url === '/tunnus/jwks') {
        res.setHeader('content-type', 'application/json');
        res.end(JSON.stringify({ keys: [jwk] }));
      } else {
        res.statusCode = 404;
        res.end();
      }
    });
    await new Promise<void>((resolve) => idp.listen(0, '127.0.0.1', () => resolve()));
    issuer = `http://127.0.0.1:${(idp.address() as { port: number }).port}/tunnus`;
    void privateKey;

    const oidc = loadOidcConfig(
      { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: 'ptv-browser', OIDC_CLIENT_SECRET: 'browser-secret' },
      'test',
    );
    const config = {
      ...baseConfig,
      logLevel: 'silent' as const,
      mcpPublicUrl: publicUrl,
      mcpGatewayClientIds: [clientId],
      ...(oidc ? { oidc } : {}),
    };
    app = await buildApp({ config, db });
    baseUrl = await listenLocally(app);
  });

  afterAll(async () => {
    await app.close();
    await new Promise<void>((resolve) => idp.close(() => resolve()));
  });

  afterEach(() => fixtures.cleanup());

  async function tunnusToken(sub: string, overrides: { aud?: string; client?: string } = {}) {
    const { privateKey } = await keys;
    return new SignJWT({ client_id: overrides.client ?? clientId, scope: 'mcp' })
      .setProtectedHeader({ alg: 'RS256', kid: 'k1', typ: 'at+jwt' })
      .setIssuer(issuer)
      .setAudience(overrides.aud ?? audience)
      .setSubject(sub)
      .setIssuedAt()
      .setExpirationTime('5m')
      .sign(privateKey);
  }

  /** A person linked to Tunnus, a contributor in one organisation. */
  async function linkedPerson() {
    const userId = await fixtures.user('Gateway person');
    const sub = `sub-${randomUUID()}`;
    await db.insert(oidcIdentities).values({ issuer, subject: sub, userId });
    const tenantId = await fixtures.tenant({ name: 'Gateway tenant', slugPrefix: 'gw' });
    await fixtures.addMembership(tenantId, userId, 'contributor');
    return { userId, tenantId, sub };
  }

  it('a read works through the gateway', async () => {
    const { sub } = await linkedPerson();
    const client = await connectMcpClient(baseUrl, await tunnusToken(sub));
    const result = await client.callTool({ name: 'ptv_my_tasks', arguments: {} });
    expect(result.isError).not.toBe(true);
    await client.close();
  });

  for (const tool of TUNNUS_REFUSED_TOOLS) {
    it(`refuses ${tool} through the gateway`, async () => {
      const { sub } = await linkedPerson();
      const client = await connectMcpClient(baseUrl, await tunnusToken(sub));
      // Empty arguments fail the tool's input schema before the gateway check runs,
      // so this only shows the call is not a success. The refusal text itself is
      // covered by tools/toolRefusal.test.ts with valid calls.
      const result = await client.callTool({ name: tool, arguments: {} });
      expect(result.isError).toBe(true);
      await client.close();
    });
  }

  it('with valid arguments, the gateway refusal reaches the caller (resolve is refused, not run)', async () => {
    const { sub } = await linkedPerson();
    const client = await connectMcpClient(baseUrl, await tunnusToken(sub));
    const result = await client.callTool({
      name: 'ptv_resolve_proposal',
      arguments: { proposalId: randomUUID(), action: 'reject' },
    });
    expect(result.isError).toBe(true);
    expect(toolText(result)).toContain('Through the Toolhub gateway');
    await client.close();
  });

  it("does not treat PTV's own token as a gateway token", async () => {
    const { userId, tenantId } = await linkedPerson();
    const client = await connectMcpClient(baseUrl, await fixtures.mcpToken(userId, tenantId));
    const result = await client.callTool({ name: 'ptv_resolve_proposal', arguments: {} });
    expect(toolText(result) ?? '').not.toContain('Through the Toolhub gateway');
    await client.close();
  });

  it('refuses a token for MCP_PUBLIC_URL without /mcp', async () => {
    const { sub } = await linkedPerson();
    const client = await connectMcpClient(baseUrl, await tunnusToken(sub, { aud: publicUrl }));
    const result = await client.callTool({ name: 'ptv_my_tasks', arguments: {} });
    expect(result.isError).toBe(true);
    await client.close();
  });

  it('refuses a client that is not on the gateway list', async () => {
    const { sub } = await linkedPerson();
    const client = await connectMcpClient(
      baseUrl,
      await tunnusToken(sub, { client: 'some-other-app' }),
    );
    const result = await client.callTool({ name: 'ptv_my_tasks', arguments: {} });
    expect(result.isError).toBe(true);
    await client.close();
  });
});
