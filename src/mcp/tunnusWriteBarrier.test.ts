import { describe, expect, it } from 'vitest';
import { auditedApply } from './proposalPipeline.js';
import { TunnusRefusedToolError } from './tunnusAccess.js';
import { resolveWriteAdapter, type ToolContext } from './toolContext.js';

/** Second barrier: even if a tool were allowed, a gateway session cannot reach PTV's write path. */
describe('write barrier for gateway sessions', () => {
  const ctx: ToolContext = {
    tenantId: '00000000-0000-4000-8000-000000000001',
    environment: 'test',
    readApiVersion: 'v11',
    writeApiVersion: 'v11',
    actingUserId: '00000000-0000-4000-8000-000000000002',
    via: 'tunnus',
  };
  let resolved = false;
  const registry = {
    resolve: async () => {
      resolved = true;
      throw new Error('must not reach the registry');
    },
  } as never;

  it('resolveWriteAdapter refuses a gateway session before any adapter is looked up', async () => {
    await expect(resolveWriteAdapter(registry, ctx)).rejects.toBeInstanceOf(TunnusRefusedToolError);
    expect(resolved).toBe(false);
  });

  it('auditedApply refuses a gateway session before validating or planning', async () => {
    let planned = false;
    await expect(
      auditedApply({ registry, auditService: {} as never }, ctx, 'service_update', async () => {
        planned = true;
        throw new Error('must not plan');
      }),
    ).rejects.toBeInstanceOf(TunnusRefusedToolError);
    expect(planned).toBe(false);
  });

  it('a local session is not refused by this barrier', async () => {
    await expect(resolveWriteAdapter(registry, { ...ctx, via: 'local' })).rejects.toThrow(
      'must not reach the registry',
    );
  });
});
