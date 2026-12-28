import { describe, expect, it } from 'vitest';
import { generateKeyPair, SignJWT } from 'jose';

type KeyLike = Awaited<ReturnType<typeof generateKeyPair>>['privateKey'];
import {
  assertToolAllowedForSource,
  createTunnusVerifier,
  TunnusRefusedToolError,
  TunnusTokenError,
} from './tunnusAccess.js';

const ISSUER = 'https://tunnus.example.test';
const AUDIENCE = 'https://ptv.example.test/mcp';

const keys = await generateKeyPair('RS256');
const verify = createTunnusVerifier({
  issuer: ISSUER,
  audience: AUDIENCE,
  getKey: async () => keys.publicKey,
});

async function tokenWith(
  claims: Record<string, unknown> = {},
  options: { iss?: string; aud?: string; exp?: string; key?: KeyLike } = {},
) {
  let jwt = new SignJWT({ client_id: 'gateway', scope: 'mcp', ...claims })
    .setProtectedHeader({ alg: 'RS256' })
    .setIssuer(options.iss ?? ISSUER)
    .setAudience(options.aud ?? AUDIENCE)
    .setSubject('tunnus-sub-1')
    .setIssuedAt();
  jwt = jwt.setExpirationTime(options.exp ?? '5m');
  return jwt.sign(options.key ?? keys.privateKey);
}

describe('verifyTunnusAccessToken', () => {
  it('accepts a token from the configured issuer for this audience', async () => {
    const result = await verify(await tokenWith());
    expect(result).toEqual({
      sub: 'tunnus-sub-1',
      issuer: ISSUER,
      clientId: 'gateway',
      scope: 'mcp',
    });
  });

  it('refuses a token from another issuer', async () => {
    await expect(
      verify(await tokenWith({}, { iss: 'https://evil.example.test' })),
    ).rejects.toMatchObject({
      reason: 'wrong_issuer',
    });
  });

  it('refuses a token whose audience is another MCP address', async () => {
    await expect(
      verify(await tokenWith({}, { aud: 'https://vuorot.example.test/mcp' })),
    ).rejects.toMatchObject({ reason: 'wrong_audience' });
  });

  it('refuses an expired token', async () => {
    const expired = await tokenWith({}, { exp: '-1m' });
    await expect(verify(expired)).rejects.toMatchObject({ reason: 'bad_token' });
  });

  it('refuses a token signed with a key the issuer does not publish', async () => {
    const other = await generateKeyPair('RS256');
    await expect(verify(await tokenWith({}, { key: other.privateKey }))).rejects.toMatchObject({
      reason: 'bad_token',
    });
  });

  it('refuses an HMAC token, so a local ptv-mcp secret cannot be replayed as a Tunnus token', async () => {
    const hmac = await new SignJWT({ scope: 'mcp' })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuer(ISSUER)
      .setAudience(AUDIENCE)
      .setSubject('x')
      .setExpirationTime('5m')
      .sign(new TextEncoder().encode('a-secret-that-is-long-enough-for-hs256-xx'));
    await expect(verify(hmac)).rejects.toMatchObject({ reason: 'bad_token' });
  });

  it('refuses agent accounts (account_type "agent")', async () => {
    await expect(verify(await tokenWith({ account_type: 'agent' }))).rejects.toMatchObject({
      reason: 'agent_token',
    });
  });

  it('refuses an account_type it does not expect', async () => {
    await expect(verify(await tokenWith({ account_type: 'service' }))).rejects.toMatchObject({
      reason: 'agent_token',
    });
  });

  it('accepts a person token that carries account_type "person"', async () => {
    await expect(verify(await tokenWith({ account_type: 'person' }))).resolves.toMatchObject({
      sub: 'tunnus-sub-1',
    });
  });

  it('refuses garbage', async () => {
    await expect(verify('not-a-jwt')).rejects.toBeInstanceOf(TunnusTokenError);
  });
});

describe('assertToolAllowedForSource', () => {
  it('refuses approve, apply and publish tools through a Tunnus session', () => {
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
    expect(() => assertToolAllowedForSource('ptv_resolve_proposal', 'local')).not.toThrow();
    expect(() => assertToolAllowedForSource('ptv_resolve_proposal', undefined)).not.toThrow();
  });
});
