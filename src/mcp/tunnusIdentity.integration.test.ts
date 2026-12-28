import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/client.js';
import { withContext } from '../db/context.js';
import { oidcIdentities, userPtvConnections, users } from '../db/schema/index.js';
import { TenantService } from '../tenants/tenantService.js';
import { AuditService } from '../audit/auditService.js';
import { IntegrationFixtures } from '../testing/integrationFixtures.js';
import { TunnusTokenError } from './tunnusAccess.js';
import { resolveTunnusPrincipal } from './tunnusIdentity.js';

describe('resolveTunnusPrincipal', () => {
  const config = loadConfig();
  const db: Database = createDatabase(config.databaseUrl);
  const tenants = new TenantService(db, new AuditService(db));
  const fixtures = new IntegrationFixtures(db, config);
  const issuer = 'https://tunnus.example.test';

  afterEach(() => fixtures.cleanup());

  async function linkedUser(name: string): Promise<{ userId: string; sub: string }> {
    const userId = await fixtures.user(name);
    const sub = `sub-${randomUUID()}`;
    await db.insert(oidcIdentities).values({ issuer, subject: sub, userId });
    return { userId, sub };
  }

  function verified(sub: string) {
    return { sub, issuer, clientId: 'gateway', scope: 'mcp' };
  }

  async function addConnection(
    userId: string,
    apiVersion: string,
    environment: 'test' | 'production',
  ) {
    await withContext(db, { userId }, (tx) =>
      tx.insert(userPtvConnections).values({
        userId,
        apiVersion,
        environment,
        encryptedAccessToken: 'not-a-real-ciphertext',
        encryptedDataKey: 'not-a-real-key',
      }),
    );
  }

  it('refuses a Tunnus subject that is not linked to any person', async () => {
    await expect(
      resolveTunnusPrincipal(db, tenants, verified(`unlinked-${randomUUID()}`)),
    ).rejects.toMatchObject({ reason: 'unknown_person' });
  });

  it('refuses a locked person even with a valid token', async () => {
    const { userId, sub } = await linkedUser('Locked');
    const tenantId = await fixtures.tenant();
    await fixtures.addMembership(tenantId, userId, 'contributor');
    await db
      .update(users)
      .set({ lockedUntil: new Date(Date.now() + 60_000) })
      .where(eq(users.id, userId));
    await expect(resolveTunnusPrincipal(db, tenants, verified(sub))).rejects.toMatchObject({
      reason: 'disabled_person',
    });
  });

  it('refuses a person with no organisation', async () => {
    const { sub } = await linkedUser('No tenant');
    await expect(resolveTunnusPrincipal(db, tenants, verified(sub))).rejects.toMatchObject({
      reason: 'no_membership',
    });
  });

  it('refuses a person in several organisations', async () => {
    const { userId, sub } = await linkedUser('Two tenants');
    await fixtures.addMembership(await fixtures.tenant(), userId, 'contributor');
    await fixtures.addMembership(await fixtures.tenant(), userId, 'contributor');
    await expect(resolveTunnusPrincipal(db, tenants, verified(sub))).rejects.toMatchObject({
      reason: 'several_memberships',
    });
  });

  it('reads on the test environment without a saved connection, as PTV sign-in does', async () => {
    const { userId, sub } = await linkedUser('No key yet');
    const tenantId = await fixtures.tenant();
    await fixtures.addMembership(tenantId, userId, 'contributor');
    const principal = await resolveTunnusPrincipal(db, tenants, verified(sub));
    expect(principal).toEqual({
      userId,
      tenantId,
      environment: 'test',
      readApiVersion: 'v11',
    });
  });

  it('takes the environment and API version from the one saved connection', async () => {
    const { userId, sub } = await linkedUser('With key');
    const tenantId = await fixtures.tenant();
    await fixtures.addMembership(tenantId, userId, 'publisher');
    await addConnection(userId, 'v11', 'production');
    const principal = await resolveTunnusPrincipal(db, tenants, verified(sub));
    expect(principal).toMatchObject({
      tenantId,
      environment: 'production',
      readApiVersion: 'v11',
      writeApiVersion: 'v11',
    });
  });

  it('refuses when two saved connections make the choice ambiguous', async () => {
    const { userId, sub } = await linkedUser('Two keys');
    await fixtures.addMembership(await fixtures.tenant(), userId, 'publisher');
    await addConnection(userId, 'v11', 'test');
    await addConnection(userId, 'v11', 'production');
    await expect(resolveTunnusPrincipal(db, tenants, verified(sub))).rejects.toBeInstanceOf(
      TunnusTokenError,
    );
  });
});
