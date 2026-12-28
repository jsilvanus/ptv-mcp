import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/client.js';
import { oidcIdentities, users } from '../db/schema/index.js';
import { AuthService } from '../auth/authService.js';
import { LoggingMailer } from '../auth/mailer.js';
import { AuditService } from '../audit/auditService.js';
import { TenantService } from '../tenants/tenantService.js';
import { PtvAdapterConfigService } from '../credentials/ptvAdapterConfigService.js';
import { TenantEnvironmentService } from '../credentials/tenantEnvironmentService.js';
import { IntegrationFixtures } from '../testing/integrationFixtures.js';
import { TunnusTokenError } from './tunnusAccess.js';
import { resolveTunnusPrincipal, type TunnusIdentityDeps } from './tunnusIdentity.js';

describe('resolveTunnusPrincipal', () => {
  const config = loadConfig();
  const db: Database = createDatabase(config.databaseUrl);
  const deps: TunnusIdentityDeps = {
    db,
    tenantService: new TenantService(db, new AuditService(db)),
    authService: new AuthService({
      db,
      jwtSecret: config.jwtSecret,
      mailer: new LoggingMailer(() => undefined),
      authMode: config.authMode ?? 'both',
      breakGlassEmails: config.breakGlassEmails ?? [],
    }),
    adapterConfigService: new PtvAdapterConfigService(db),
    tenantEnvironmentService: new TenantEnvironmentService(db, config.masterEncryptionKey),
  };
  const fixtures = new IntegrationFixtures(db, config);
  const issuer = 'https://tunnus.example.test';

  afterEach(() => fixtures.cleanup());

  async function linkedUser(name: string): Promise<{ userId: string; sub: string }> {
    const userId = await fixtures.user(name);
    const sub = `sub-${randomUUID()}`;
    await db.insert(oidcIdentities).values({ issuer, subject: sub, userId });
    return { userId, sub };
  }

  const verified = (sub: string) => ({ sub, issuer, clientId: 'gateway', scope: 'mcp' });

  async function setConfig(
    tenantId: string,
    environment: 'test' | 'production',
    apiVersion: string,
    supportsWrite: boolean,
  ) {
    await deps.adapterConfigService.upsert(tenantId, environment, apiVersion, {
      authMode: 'api_login',
      credentialScope: 'tenant',
      supportsRead: true,
      supportsWrite,
      supportsDraftRead: true,
    });
    if (supportsWrite) {
      await deps.tenantEnvironmentService.storeCredentials(tenantId, environment, apiVersion, {
        username: 'api-user',
        password: 'not-a-real-password',
      });
    }
  }

  it('refuses a Tunnus subject that is not linked to any person', async () => {
    await expect(
      resolveTunnusPrincipal(deps, verified(`unlinked-${randomUUID()}`)),
    ).rejects.toMatchObject({
      reason: 'unknown_person',
    });
  });

  it('refuses a locked person, with the same checks as PTV sign-in', async () => {
    const { userId, sub } = await linkedUser('Locked');
    await fixtures.addMembership(await fixtures.tenant(), userId, 'contributor');
    await db
      .update(users)
      .set({ lockedUntil: new Date(Date.now() + 60_000) })
      .where(eq(users.id, userId));
    await expect(resolveTunnusPrincipal(deps, verified(sub))).rejects.toMatchObject({
      reason: 'disabled_person',
    });
  });

  it('refuses a person with no organisation', async () => {
    const { sub } = await linkedUser('No tenant');
    await expect(resolveTunnusPrincipal(deps, verified(sub))).rejects.toMatchObject({
      reason: 'no_membership',
    });
  });

  it('refuses a person in several organisations', async () => {
    const { userId, sub } = await linkedUser('Two tenants');
    await fixtures.addMembership(await fixtures.tenant(), userId, 'contributor');
    await fixtures.addMembership(await fixtures.tenant(), userId, 'contributor');
    await expect(resolveTunnusPrincipal(deps, verified(sub))).rejects.toMatchObject({
      reason: 'several_memberships',
    });
  });

  it('reads on test with v11 when the organisation has no PTV setting, as PTV sign-in does', async () => {
    const { userId, sub } = await linkedUser('No key yet');
    const tenantId = await fixtures.tenant();
    await fixtures.addMembership(tenantId, userId, 'contributor');
    const principal = await resolveTunnusPrincipal(deps, verified(sub));
    expect(principal).toEqual({ userId, tenantId, environment: 'test', readApiVersion: 'v11' });
  });

  it('uses the organisation write key: production and its version, with write allowed', async () => {
    const { userId, sub } = await linkedUser('With key');
    const tenantId = await fixtures.tenant();
    await fixtures.addMembership(tenantId, userId, 'publisher');
    await setConfig(tenantId, 'production', 'v11', true);
    const principal = await resolveTunnusPrincipal(deps, verified(sub));
    expect(principal).toMatchObject({
      tenantId,
      environment: 'production',
      readApiVersion: 'v11',
      writeApiVersion: 'v11',
    });
  });

  it('refuses when the organisation has two different write keys', async () => {
    const { userId, sub } = await linkedUser('Two keys');
    const tenantId = await fixtures.tenant();
    await fixtures.addMembership(tenantId, userId, 'publisher');
    await setConfig(tenantId, 'test', 'v11', true);
    await setConfig(tenantId, 'production', 'v11', true);
    await expect(resolveTunnusPrincipal(deps, verified(sub))).rejects.toMatchObject({
      reason: 'several_connections',
    });
  });

  it('stays read only on test when the organisation has a read setting but no write key', async () => {
    const { userId, sub } = await linkedUser('Read only');
    const tenantId = await fixtures.tenant();
    await fixtures.addMembership(tenantId, userId, 'contributor');
    await setConfig(tenantId, 'production', 'v11', false);
    const principal = await resolveTunnusPrincipal(deps, verified(sub));
    expect(principal.writeApiVersion).toBeUndefined();
    expect(principal.environment).toBe('test');
  });

  it('returns a TunnusTokenError for every refusal', async () => {
    await expect(resolveTunnusPrincipal(deps, verified('nobody'))).rejects.toBeInstanceOf(
      TunnusTokenError,
    );
  });
});
