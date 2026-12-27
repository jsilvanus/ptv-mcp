import { describe, expect, it } from 'vitest';
import { pickTargetName, targetNameOf, TARGET_NAME_MAX_LENGTH } from './targetName.js';

describe('pickTargetName', () => {
  it('prefers fi, then sv, then en', () => {
    expect(pickTargetName({ fi: 'Suomi', sv: 'Svenska', en: 'English' })).toBe('Suomi');
    expect(pickTargetName({ sv: 'Svenska', en: 'English' })).toBe('Svenska');
    expect(pickTargetName({ en: 'English' })).toBe('English');
  });

  it('falls back to the first non-empty name in another language', () => {
    expect(pickTargetName({ de: 'Deutsch', ru: 'Русский' })).toBe('Deutsch');
  });

  it('skips blank preferred names and trims the one it picks', () => {
    expect(pickTargetName({ fi: '   ', sv: '  Svenska nimi  ' })).toBe('Svenska nimi');
    expect(pickTargetName({ fi: '', de: '\tDeutsch\n' })).toBe('Deutsch');
  });

  it('returns null when there is no usable name', () => {
    expect(pickTargetName({})).toBeNull();
    expect(pickTargetName({ fi: ' ', en: '' })).toBeNull();
    expect(pickTargetName(undefined)).toBeNull();
    expect(pickTargetName(null)).toBeNull();
  });

  it('caps the name at 300 characters without splitting a character', () => {
    const long = 'ä'.repeat(TARGET_NAME_MAX_LENGTH + 50);
    const picked = pickTargetName({ fi: long });
    expect(picked).toBe('ä'.repeat(TARGET_NAME_MAX_LENGTH));
    expect(Array.from(picked ?? '')).toHaveLength(TARGET_NAME_MAX_LENGTH);
  });

  it('caps after trimming', () => {
    expect(pickTargetName({ fi: `  ${'a'.repeat(400)}  ` })?.length).toBe(TARGET_NAME_MAX_LENGTH);
  });
});

describe('targetNameOf', () => {
  it('reads the names of a prepared entity', () => {
    expect(targetNameOf({ id: '1', names: { fi: 'Palvelu' } })).toBe('Palvelu');
  });

  it('gives null for an entity without names, such as a connection', () => {
    expect(targetNameOf({ serviceId: '1', channelId: '2', hours: [] })).toBeNull();
    expect(targetNameOf({ names: 'not names' })).toBeNull();
    expect(targetNameOf(undefined)).toBeNull();
    expect(targetNameOf('text')).toBeNull();
  });
});
