import { describe, expect, it } from 'vitest';
import { PtvV11Adapter } from './adapter.js';
import type { V11ApiTokenCache } from './auth/apiTokenCache.js';

// A stateful stand-in for PTV v11's service endpoints. A PUT changes what the
// next read returns, so an apply can be checked by reading back. No network.
const SERVICE_ID = 'c67da57e-ea12-4c90-bd53-1fa5f82e26af';

interface FakeService {
  id: string;
  type: 'Service';
  publishingStatus: string;
  serviceNames: Array<{ language: string; value: string; type: string }>;
  serviceDescriptions: Array<{ language: string; value: string; type: string }>;
  [key: string]: unknown;
}

function freshService(overrides: Partial<FakeService> = {}): FakeService {
  return {
    id: SERVICE_ID,
    type: 'Service',
    generalDescriptionId: null,
    publishingStatus: 'Published',
    serviceNames: [{ language: 'fi', value: 'Hautauspalvelu', type: 'Name' }],
    serviceDescriptions: [
      { language: 'fi', value: 'Tiivistelmä', type: 'Summary' },
      { language: 'fi', value: 'Kuvaus', type: 'Description' },
    ],
    serviceClasses: [],
    ontologyTerms: [],
    targetGroups: [],
    lifeEvents: [],
    industrialClasses: [],
    languages: ['fi'],
    organizations: [
      { organization: { id: 'ae788356-6950-48fc-b3ff-63243f74fe53' }, roleType: 'Responsible' },
    ],
    serviceChannels: null,
    modified: '2026-09-24T00:00:00',
    ...overrides,
  };
}

interface Recorded {
  method: string;
  path: string;
  body?: unknown;
}

function fakePtv(initial: FakeService, options: { failActiveReadWith?: number } = {}) {
  let store = structuredClone(initial);
  const recorded: Recorded[] = [];
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    const method = init?.method ?? 'GET';
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    recorded.push({ method, path: url.pathname, body });
    const json = (value: unknown, status = 200) =>
      new Response(JSON.stringify(value), {
        status,
        headers: { 'content-type': 'application/json' },
      });
    if (method === 'GET' && url.pathname === `/api/v11/Service/active/${SERVICE_ID}`) {
      if (options.failActiveReadWith) return json({ error: 'boom' }, options.failActiveReadWith);
      return json(store);
    }
    if (method === 'GET' && url.pathname === `/api/v11/Service/${SERVICE_ID}`) {
      return json(store);
    }
    if (method === 'PUT' && url.pathname === `/api/v11/Service/${SERVICE_ID}`) {
      store = { ...store, ...(body as object), publishingStatus: 'Modified' } as FakeService;
      return json(store);
    }
    return json({ error: 'not found in fake' }, 404);
  }) as typeof fetch;
  return {
    fetchImpl,
    recorded,
    current: () => store,
    setStatus: (status: string) => {
      store = { ...store, publishingStatus: status };
    },
  };
}

const tokenCache = {
  getToken: async () => 'api-user-token',
  invalidate: () => {},
} as unknown as V11ApiTokenCache;
const apiUser = { username: 'API15', password: 'not-a-real-password' };

function writer(fetchImpl: typeof fetch) {
  return new PtvV11Adapter({
    environment: 'test',
    apiUser,
    apiTokenCache: tokenCache,
    canWrite: true,
    fetchImpl,
  });
}

describe('PTV v11 service change against a stateful fake', () => {
  it('applies a description change and reads it back through the public read', async () => {
    const ptv = fakePtv(freshService({ publishingStatus: 'Draft' }));
    const adapter = writer(ptv.fetchImpl);

    await adapter.applyServiceChange({
      serviceId: SERVICE_ID,
      changes: { descriptions: { fi: 'Uusi kuvaus' } },
    });

    const put = ptv.recorded.find((call) => call.method === 'PUT');
    expect(put?.body).toEqual(
      expect.objectContaining({
        serviceDescriptions: expect.arrayContaining([
          { language: 'fi', value: 'Uusi kuvaus', type: 'Description' },
        ]),
      }),
    );

    const readBack = await new PtvV11Adapter({
      environment: 'test',
      fetchImpl: ptv.fetchImpl,
    }).getService(SERVICE_ID);
    expect(readBack?.descriptions.fi).toBe('Uusi kuvaus');
    expect(readBack?.names.fi).toBe('Hautauspalvelu');
  });

  it('refuses to write when PTV says the service is Modified, before any PUT', async () => {
    const ptv = fakePtv(freshService({ publishingStatus: 'Modified' }));
    const adapter = writer(ptv.fetchImpl);

    await expect(
      adapter.applyServiceChange({
        serviceId: SERVICE_ID,
        changes: { descriptions: { fi: 'Uusi kuvaus' } },
      }),
    ).rejects.toThrow();
    expect(ptv.recorded.some((call) => call.method === 'PUT')).toBe(false);
  });

  it('does not fall back to the published version when the draft read fails', async () => {
    // Finding 6: a transient failure of Service/active must not build a PUT
    // from the older published version.
    const ptv = fakePtv(freshService({ publishingStatus: 'Published' }), {
      failActiveReadWith: 500,
    });
    const adapter = writer(ptv.fetchImpl);

    await expect(
      adapter.applyServiceChange({
        serviceId: SERVICE_ID,
        changes: { descriptions: { fi: 'Uusi kuvaus' } },
      }),
    ).rejects.toThrow();
    expect(ptv.recorded.some((call) => call.method === 'PUT')).toBe(false);
    expect(ptv.current().serviceDescriptions.find((d) => d.type === 'Description')?.value).toBe(
      'Kuvaus',
    );
  });
});
