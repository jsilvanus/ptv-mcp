import type { LocalizedText } from '../ptv/domain.js';

/** The longest target name stored on a proposal, in characters. */
export const TARGET_NAME_MAX_LENGTH = 300;

const PREFERRED_LANGUAGES = ['fi', 'sv', 'en'] as const;

/**
 * The name a proposal shows for its target: names fi, else sv, else en,
 * else the first non-empty name. Trimmed and capped at 300 characters.
 * Null when no language has a non-blank name.
 */
export function pickTargetName(names: LocalizedText | null | undefined): string | null {
  if (!names) return null;
  const candidates: (string | undefined)[] = [
    ...PREFERRED_LANGUAGES.map((language) => names[language]),
    ...Object.values(names),
  ];
  for (const candidate of candidates) {
    const trimmed = typeof candidate === 'string' ? candidate.trim() : '';
    if (trimmed) return Array.from(trimmed).slice(0, TARGET_NAME_MAX_LENGTH).join('');
  }
  return null;
}

/**
 * The target name of a prepared entity (a service, channel, organisation or
 * a new one), read from its `names`. An entity without names, such as a
 * connection, gives null.
 */
export function targetNameOf(entity: unknown): string | null {
  if (typeof entity !== 'object' || entity === null || !('names' in entity)) return null;
  const names = (entity as { names?: unknown }).names;
  if (typeof names !== 'object' || names === null) return null;
  return pickTargetName(names as LocalizedText);
}
