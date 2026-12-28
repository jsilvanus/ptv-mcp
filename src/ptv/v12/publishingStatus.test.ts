import { describe, expect, it } from 'vitest';
import { normalizePublishingStatus } from './mappers/common.js';
import { toV11WritePublishingStatus } from '../v11/mappers/common.js';

describe('publishing status', () => {
  it('reports Unknown when a v12 response carries no status, instead of guessing Published', () => {
    expect(normalizePublishingStatus(undefined)).toBe('Unknown');
    expect(normalizePublishingStatus('Draft')).toBe('Draft');
    expect(normalizePublishingStatus('Published')).toBe('Published');
  });

  it('never writes Unknown to v11', () => {
    expect(() => toV11WritePublishingStatus('Unknown')).toThrow(/unknown publishing status/);
  });
});
