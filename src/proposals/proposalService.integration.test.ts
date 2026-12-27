import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/client.js';
import { ProposalService } from './proposalService.js';
import { IntegrationFixtures } from '../testing/integrationFixtures.js';

describe('ProposalService target names (integration)', () => {
  const config = loadConfig();
  const db: Database = createDatabase(config.databaseUrl);
  const proposals = new ProposalService(db);
  const fixtures = new IntegrationFixtures(db, config);

  afterEach(() => fixtures.cleanup());

  async function setup() {
    const tenantId = await fixtures.tenant();
    const userId = await fixtures.user('Proposer');
    return { tenantId, userId };
  }

  function create(
    tenantId: string,
    userId: string,
    extra: { kind?: 'service_update' | 'service_create'; targetName?: string | null },
  ) {
    return proposals.createPending({
      tenantId,
      serviceId: extra.kind === 'service_create' ? '' : 'svc-1',
      environment: 'test',
      proposedByUserId: userId,
      changes: {},
      queuedDiff: [],
      correlationId: randomUUID(),
      ...(extra.kind ? { kind: extra.kind } : {}),
      ...(extra.targetName !== undefined ? { targetName: extra.targetName } : {}),
    });
  }

  it('stores and returns the target name of an update', async () => {
    const { tenantId, userId } = await setup();
    const created = await create(tenantId, userId, {
      kind: 'service_update',
      targetName: 'Nykyinen nimi',
    });

    expect(created.targetName).toBe('Nykyinen nimi');
    const listed = await proposals.listForTenant(tenantId);
    expect(listed.find((p) => p.id === created.id)?.targetName).toBe('Nykyinen nimi');
  });

  it('stores the proposed name of a create', async () => {
    const { tenantId, userId } = await setup();
    const created = await create(tenantId, userId, {
      kind: 'service_create',
      targetName: 'Ehdotettu nimi',
    });

    const read = (await proposals.listForTenant(tenantId)).find((p) => p.id === created.id);
    expect(read).toMatchObject({ kind: 'service_create', targetName: 'Ehdotettu nimi' });
  });

  it('leaves the name null when none is given, as for rows queued before the column', async () => {
    const { tenantId, userId } = await setup();
    const created = await create(tenantId, userId, { kind: 'service_update' });
    expect(created.targetName).toBeNull();

    const read = (await proposals.listForTenant(tenantId)).find((p) => p.id === created.id);
    expect(read?.targetName).toBeNull();
  });
});
