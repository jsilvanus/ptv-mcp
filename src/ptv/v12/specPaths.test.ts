import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// Every v12 path the adapter and code-list mappers call must exist in the
// vendored OpenAPI document (docs/ptv-api-documentation.json). If PTV renames
// one, this fails and points at the spec to re-vendor.
const spec = JSON.parse(
  readFileSync(join(process.cwd(), 'docs', 'ptv-api-documentation.json'), 'utf8'),
) as { paths: Record<string, unknown> };

const USED = [
  '/api/v12/service/search',
  '/api/v12/service/{contentId}',
  '/api/v12/service-channel/search',
  '/api/v12/service-channel/{contentId}',
  '/api/v12/organization/search',
  '/api/v12/organization/{contentId}',
  '/api/v12/service-collection/search',
  '/api/v12/service-collection/{contentId}',
  '/api/v12/general-description/search',
  '/api/v12/general-description/{contentId}',
  '/api/v12/connection/search',
  '/api/v12/ontology-terms',
  '/api/v12/country-codes',
  '/api/v12/industrial-classes',
  '/api/v12/language-codes',
  '/api/v12/life-events',
  '/api/v12/municipality-codes',
  '/api/v12/postal-codes',
  '/api/v12/region-codes',
  '/api/v12/service-classes',
  '/api/v12/target-groups',
  '/api/v12/wellbeing-services-county-codes',
];

describe('PTV v12 vendored spec', () => {
  it.each(USED)('documents %s', (path) => {
    expect(Object.keys(spec.paths)).toContain(path);
  });
});
