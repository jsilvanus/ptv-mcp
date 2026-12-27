import { eq } from 'drizzle-orm';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/client.js';
import { users } from '../db/schema/index.js';
import { hashPassword } from './password.js';
import {
  AuthService,
  InvalidCredentialsError,
  PasswordRegistrationDisabledError,
} from './authService.js';
import type { Mailer } from './mailer.js';

const PASSWORD = 'correct-horse-42';
const BREAK_GLASS = 'breakglass-admin@ptv-mcp.test';
const MEMBER = 'sso-member@ptv-mcp.test';

const mailer: Mailer = {
  async sendVerificationEmail() {},
  async sendPasswordResetEmail() {},
};

describe('SSO-only mode (AUTH_MODE=oidc)', () => {
  const config = loadConfig();
  let db: Database;
  let service: AuthService;

  beforeEach(async () => {
    db = createDatabase(config.databaseUrl);
    service = new AuthService({
      db,
      jwtSecret: config.jwtSecret,
      mailer,
      authMode: 'oidc',
      breakGlassEmails: [BREAK_GLASS],
    });
    await db.delete(users).where(eq(users.email, BREAK_GLASS));
    await db.delete(users).where(eq(users.email, MEMBER));
    const passwordHash = await hashPassword(PASSWORD);
    await db.insert(users).values([
      { email: BREAK_GLASS, name: 'Break glass', passwordHash, emailVerifiedAt: new Date() },
      { email: MEMBER, name: 'Member', passwordHash, emailVerifiedAt: new Date() },
    ]);
  });

  afterEach(async () => {
    await db.delete(users).where(eq(users.email, BREAK_GLASS));
    await db.delete(users).where(eq(users.email, MEMBER));
  });

  afterAll(async () => {
    await db.$client.end();
  });

  it('refuses a correct password for an account that is not break-glass', async () => {
    await expect(service.verifyCredentials(MEMBER, PASSWORD)).rejects.toBeInstanceOf(
      InvalidCredentialsError,
    );
    await expect(service.login(MEMBER, PASSWORD)).rejects.toBeInstanceOf(InvalidCredentialsError);
  });

  it('still accepts the password of a break-glass account', async () => {
    const session = await service.login(BREAK_GLASS, PASSWORD);
    expect(session.accessToken).toBeTruthy();
  });

  it('refuses self-registration', async () => {
    await expect(
      service.register('new-member@ptv-mcp.test', 'New', PASSWORD),
    ).rejects.toBeInstanceOf(PasswordRegistrationDisabledError);
  });

  it('sends no password reset to a non-break-glass account', async () => {
    const sent: string[] = [];
    const recording = new AuthService({
      db,
      jwtSecret: config.jwtSecret,
      mailer: {
        async sendVerificationEmail() {},
        async sendPasswordResetEmail(to: string) {
          sent.push(to);
        },
      },
      authMode: 'oidc',
      breakGlassEmails: [BREAK_GLASS],
    });
    await recording.requestPasswordReset(MEMBER);
    await recording.requestPasswordReset(BREAK_GLASS);
    expect(sent).toEqual([BREAK_GLASS]);
  });
});

describe('SSO-only mode over HTTP', () => {
  const config = loadConfig();
  let db: Database;
  const apps: FastifyInstance[] = [];

  beforeEach(async () => {
    db = createDatabase(config.databaseUrl);
    await db.delete(users).where(eq(users.email, BREAK_GLASS));
    await db.delete(users).where(eq(users.email, MEMBER));
    const passwordHash = await hashPassword(PASSWORD);
    await db.insert(users).values([
      { email: BREAK_GLASS, name: 'Break glass', passwordHash, emailVerifiedAt: new Date() },
      { email: MEMBER, name: 'Member', passwordHash, emailVerifiedAt: new Date() },
    ]);
  });

  afterEach(async () => {
    for (const instance of apps.splice(0)) await instance.close();
    await db.delete(users).where(eq(users.email, BREAK_GLASS));
    await db.delete(users).where(eq(users.email, MEMBER));
  });

  afterAll(async () => {
    await db.$client.end();
  });

  async function ssoOnlyApp(): Promise<FastifyInstance> {
    const base = { ...config };
    delete base.oidc;
    const instance = await buildApp({
      config: {
        ...base,
        logLevel: 'silent',
        authMode: 'oidc',
        breakGlassEmails: [BREAK_GLASS],
        oidc: {
          issuer: 'https://idp.example.test/',
          clientId: 'ptv-mcp',
          scopes: 'openid email profile',
          buttonLabel: 'Kirjaudu',
          createUsers: false,
          trustEmail: false,
        },
      },
      db,
    });
    apps.push(instance);
    return instance;
  }

  it('reports SSO-only mode to the web UI', async () => {
    const instance = await ssoOnlyApp();
    const res = await instance.inject({ method: 'GET', url: '/oidc/config' });
    expect(res.json()).toEqual({ buttonLabel: 'Kirjaudu', ssoOnly: true, breakGlass: true });
  });

  it('refuses the password login of a member and accepts the break-glass account', async () => {
    const instance = await ssoOnlyApp();
    const member = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: MEMBER, password: PASSWORD },
    });
    expect(member.statusCode).toBe(401);

    const breakGlass = await instance.inject({
      method: 'POST',
      url: '/auth/login',
      payload: { email: BREAK_GLASS, password: PASSWORD },
    });
    expect(breakGlass.statusCode).toBe(200);
  });

  it('refuses self-registration with 403', async () => {
    const instance = await ssoOnlyApp();
    const res = await instance.inject({
      method: 'POST',
      url: '/auth/register',
      payload: { email: 'new-member@ptv-mcp.test', name: 'New', password: PASSWORD },
    });
    expect(res.statusCode).toBe(403);
  });
});

/** The MCP sign-in page and the web config, for one set of break-glass addresses. */
describe('SSO-only sign-in page and config', () => {
  const config = loadConfig();
  const apps: FastifyInstance[] = [];
  const db = createDatabase(config.databaseUrl);
  const REDIRECT = 'https://sso-page-test.example.test/callback';

  afterAll(async () => {
    for (const instance of apps) await instance.close();
    await db.$client.end();
  });

  async function appWith(breakGlassEmails: string[], withButton = true): Promise<FastifyInstance> {
    const base = { ...config };
    delete base.oidc;
    const instance = await buildApp({
      config: {
        ...base,
        logLevel: 'silent',
        authMode: 'oidc',
        breakGlassEmails,
        ...(withButton
          ? {
              oidc: {
                issuer: 'https://idp.example.test/',
                clientId: 'ptv-mcp',
                scopes: 'openid email profile',
                buttonLabel: 'Kirjaudu',
                createUsers: false,
                trustEmail: false,
              },
            }
          : {}),
      },
      db,
    });
    apps.push(instance);
    return instance;
  }

  async function signInPage(instance: FastifyInstance): Promise<string> {
    const registered = await instance.inject({
      method: 'POST',
      url: '/oauth/register',
      payload: { client_name: 'SSO page client', redirect_uris: [REDIRECT] },
    });
    const clientId = (registered.json() as { client_id: string }).client_id;
    const res = await instance.inject({
      method: 'GET',
      url: `/oauth/authorize?${new URLSearchParams({
        response_type: 'code',
        client_id: clientId,
        redirect_uri: REDIRECT,
        code_challenge: 'x',
        code_challenge_method: 'S256',
      }).toString()}`,
    });
    expect(res.statusCode).toBe(200);
    return res.body;
  }

  it('reports breakGlass true to the web UI only when addresses exist', async () => {
    const withAccounts = await appWith([BREAK_GLASS]);
    const res = await withAccounts.inject({ method: 'GET', url: '/oidc/config' });
    expect(res.json()).toEqual({ buttonLabel: 'Kirjaudu', ssoOnly: true, breakGlass: true });

    const without = await appWith([]);
    const empty = await without.inject({ method: 'GET', url: '/oidc/config' });
    expect(empty.json()).toEqual({ buttonLabel: 'Kirjaudu', ssoOnly: true, breakGlass: false });
  });

  it('shows the SSO button and a collapsed break-glass form when addresses exist', async () => {
    const html = await signInPage(await appWith([BREAK_GLASS]));
    expect(html).toContain('class="sso"');
    expect(html).toContain('<details>');
    expect(html).toContain('name="password"');
  });

  it('renders no password form at all with SSO only and no break-glass addresses', async () => {
    const html = await signInPage(await appWith([]));
    expect(html).toContain('class="sso"');
    expect(html).not.toContain('<details');
    expect(html).not.toContain('name="password"');
    expect(html).not.toContain('<form');
  });

  it('keeps the password form when SSO is set but no OIDC button exists (misconfigured)', async () => {
    const html = await signInPage(await appWith([], false));
    expect(html).not.toContain('class="sso"');
    expect(html).toContain('name="password"');
  });
});
