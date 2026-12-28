import Fastify from 'fastify';
import { describe, expect, it } from 'vitest';
import { mcpRoutes, type TunnusGateway } from './httpTransport.js';
import { TunnusTokenError } from './tunnusAccess.js';

/** Builds /mcp with a local-token check that always fails, so only the Tunnus path is exercised. */
async function appWithGateway(gateway: TunnusGateway) {
  const app = Fastify();
  await app.register(mcpRoutes, {
    jwtSecret: 'x'.repeat(32),
    publicUrl: 'https://ptv.example.test',
    oauthService: {
      verifyAccessToken: async () => {
        throw new Error('invalid_token');
      },
    } as never,
    serverDeps: {} as never,
    tunnus: gateway,
  });
  return app;
}

const bearer = {
  authorization: 'Bearer a.b.c',
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
};

describe('POST /mcp with a Tunnus token', () => {
  it('answers 403 with the reason for a refusal that is safe to show', async () => {
    const app = await appWithGateway({
      verify: async () => ({ sub: 's', issuer: 'i', clientId: 'c', scope: 'mcp' }),
      resolve: async () => {
        throw new TunnusTokenError('several_memberships', 'Use the PTV web app for now.');
      },
    });
    const response = await app.inject({
      method: 'POST',
      url: '/mcp',
      headers: bearer,
      payload: {},
    });
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { message: 'Use the PTV web app for now.' } });
    await app.close();
  });

  it('does not resolve a person whose token failed verification', async () => {
    let resolved = false;
    const app = await appWithGateway({
      verify: async () => {
        throw new TunnusTokenError(
          'wrong_audience',
          'Token must be issued for this MCP server only.',
        );
      },
      resolve: async () => {
        resolved = true;
        throw new Error('must not run');
      },
    });
    await app.inject({ method: 'POST', url: '/mcp', headers: bearer, payload: {} });
    expect(resolved).toBe(false);
    await app.close();
  });
});
