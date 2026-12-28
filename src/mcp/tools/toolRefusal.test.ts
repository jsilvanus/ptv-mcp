import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { toolRegistrar } from './shared.js';
import { TUNNUS_REFUSED_TOOLS } from '../tunnusAccess.js';

type Callback = (
  args: unknown,
  extra: unknown,
) => Promise<{ isError?: boolean; content: Array<{ text: string }> }>;

/** A stand-in McpServer that remembers each registered callback by tool name. */
function fakeServer() {
  const callbacks = new Map<string, Callback>();
  return {
    callbacks,
    server: {
      registerTool(name: string, _config: unknown, callback: Callback) {
        callbacks.set(name, callback);
      },
    } as never,
  };
}

function extraWithVia(via: 'tunnus' | undefined) {
  return {
    authInfo: { token: 't', clientId: 'c', scopes: [], extra: via ? { via } : {} },
  };
}

describe('gateway refusal in the tool wrapper', () => {
  const { callbacks, server } = fakeServer();
  const register = toolRegistrar(server, 'https://ptv.example.test', (() => undefined) as never);
  const names = [...TUNNUS_REFUSED_TOOLS];
  for (const name of names) {
    register(name, { description: 'd', inputSchema: { x: z.string().optional() } }, async () => ({
      ran: true,
    }));
  }

  it('covers all five refused tools', () => {
    expect(names.sort()).toEqual(
      [
        'ptv_apply_changes',
        'ptv_confirm_manual_publish',
        'ptv_export_for_manual_publish',
        'ptv_resolve_proposal',
        'ptv_sign_off_proposal',
      ].sort(),
    );
  });

  for (const name of names) {
    it(`refuses ${name} through a Tunnus session, without running it`, async () => {
      const result = await callbacks.get(name)!({}, extraWithVia('tunnus'));
      expect(result.isError).toBe(true);
      expect(result.content[0]!.text).toContain('Through the Toolhub gateway');
    });

    it(`runs ${name} for a local session`, async () => {
      const result = await callbacks.get(name)!({}, extraWithVia(undefined));
      expect(result.isError).not.toBe(true);
      expect(result.content[0]!.text).toContain('"ran": true');
    });
  }

  it('still runs a read tool through a Tunnus session', async () => {
    register('ptv_search_services', { description: 'd', inputSchema: {} }, async () => ({ ok: 1 }));
    const result = await callbacks.get('ptv_search_services')!({}, extraWithVia('tunnus'));
    expect(result.isError).not.toBe(true);
  });
});
