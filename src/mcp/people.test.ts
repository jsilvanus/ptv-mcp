import { describe, expect, it } from 'vitest';
import { maskContacts, MemberReferences, PeopleView, referenceKey } from './people.js';
import type { ReviewCandidate } from './proposalQueue.js';

const SECRET = Buffer.from('a'.repeat(43) + '=', 'utf8').toString('base64');
const OTHER_SECRET = Buffer.from('b'.repeat(43) + '=', 'utf8').toString('base64');
const TENANT = 'tenant-1';
const ME = '00000000-0000-4000-8000-00000000000a';
const COLLEAGUE = '00000000-0000-4000-8000-00000000000b';
const THIRD = '00000000-0000-4000-8000-00000000000c';

const CROCKFORD_REF = /^member:[0-9A-HJKMNP-TV-Z]{8}$/;

function candidate(userId: string, role: ReviewCandidate['role'] = 'contributor'): ReviewCandidate {
  return { userId, name: `Name ${userId.slice(-1)}`, email: `${userId}@example.test`, role };
}

describe('MemberReferences', () => {
  const references = new MemberReferences(SECRET);

  it('gives self for the signed-in user', () => {
    expect(references.reference({ tenantId: TENANT, viewerUserId: ME }, ME)).toBe('self');
  });

  it('gives a stable member reference of 8 Crockford characters', () => {
    const first = references.reference({ tenantId: TENANT, viewerUserId: ME }, COLLEAGUE);
    const again = references.reference({ tenantId: TENANT, viewerUserId: ME }, COLLEAGUE);
    expect(first).toMatch(CROCKFORD_REF);
    expect(again).toBe(first);
  });

  it('differs by viewer and by tenant', () => {
    const asMe = references.reference({ tenantId: TENANT, viewerUserId: ME }, THIRD);
    const asColleague = references.reference({ tenantId: TENANT, viewerUserId: COLLEAGUE }, THIRD);
    const otherTenant = references.reference({ tenantId: 'tenant-2', viewerUserId: ME }, THIRD);
    expect(asMe).not.toBe(asColleague);
    expect(asMe).not.toBe(otherTenant);
  });

  it('changes with the secret', () => {
    const changed = new MemberReferences(OTHER_SECRET).reference(
      { tenantId: TENANT, viewerUserId: ME },
      COLLEAGUE,
    );
    expect(changed).not.toBe(
      references.reference({ tenantId: TENANT, viewerUserId: ME }, COLLEAGUE),
    );
  });

  it('never contains the user id', () => {
    const ref = references.reference({ tenantId: TENANT, viewerUserId: ME }, COLLEAGUE);
    expect(ref).not.toContain(COLLEAGUE);
  });
});

describe('referenceKey', () => {
  it('accepts self and references, with prefix and case optional', () => {
    expect(referenceKey(' Self ')).toBe('self');
    expect(referenceKey('member:7K3QXW2P')).toBe('member:7K3QXW2P');
    expect(referenceKey('7k3qxw2p')).toBe('member:7K3QXW2P');
  });

  it('refuses what is not a reference', () => {
    expect(referenceKey('viewer@example.test')).toBeUndefined();
    expect(referenceKey('Matti Meikäläinen')).toBeUndefined();
    expect(referenceKey('7K3QXW2I')).toBeUndefined(); // I is not in Crockford base32
    expect(referenceKey(COLLEAGUE)).toBeUndefined();
  });
});

describe('PeopleView.resolve', () => {
  const references = new MemberReferences(SECRET);
  const view = new PeopleView(references, { tenantId: TENANT, viewerUserId: ME });
  const candidates = [
    candidate(ME, 'publisher'),
    candidate(COLLEAGUE),
    candidate(THIRD, 'approver'),
  ];
  const colleagueRef = view.ref(COLLEAGUE);

  it('finds a candidate by its reference, case-insensitively and with or without the prefix', () => {
    expect(view.resolve(colleagueRef, candidates)?.userId).toBe(COLLEAGUE);
    expect(view.resolve(colleagueRef.toUpperCase(), candidates)?.userId).toBe(COLLEAGUE);
    expect(view.resolve(colleagueRef.slice('member:'.length), candidates)?.userId).toBe(COLLEAGUE);
  });

  it('resolves self to the signed-in user when they are a candidate', () => {
    expect(view.resolve('self', candidates)?.userId).toBe(ME);
    expect(view.resolve('self', [candidate(COLLEAGUE)])).toBeUndefined();
  });

  it('returns undefined for an unknown reference, an email, a name or a user id', () => {
    expect(view.resolve('member:00000000', candidates)).toBeUndefined();
    expect(view.resolve('colleague@example.test', candidates)).toBeUndefined();
    expect(view.resolve('Name b', candidates)).toBeUndefined();
    expect(view.resolve(COLLEAGUE, candidates)).toBeUndefined();
  });

  it('refuses a reference of someone who is not a possible reviewer', () => {
    const thirdRef = view.ref(THIRD);
    expect(view.resolve(thirdRef, [candidate(COLLEAGUE)])).toBeUndefined();
  });

  it('names the references of the possible reviewers in the refusal, and echoes only reference-shaped input', () => {
    expect(() => view.reviewerUserIds(['viewer@example.test'], candidates)).toThrow(
      /^That is not a member reference of a possible reviewer\./,
    );
    try {
      view.reviewerUserIds(['viewer@example.test'], candidates);
    } catch (err) {
      expect((err as Error).message).not.toContain('viewer@example.test');
      expect((err as Error).message).toContain(colleagueRef);
    }
  });
});

describe('maskContacts', () => {
  it.each([
    ['+358 40 123 4567', '[phone hidden]'],
    ['040-1234567', '[phone hidden]'],
    ['040 123 4567', '[phone hidden]'],
    ['(09) 123 456 78', '[phone hidden]'],
    ['0401234567', '[phone hidden]'],
    ['0401234567/0501234567', '[phone hidden]/[phone hidden]'],
    ['2026-12-27', '2026-12-27'],
    ['01.02.2026', '01.02.2026'],
    ['1234567-8', '1234567-8'],
    ['01800 Hyvinkää', '01800 Hyvinkää'],
    ['P25.6', 'P25.6'],
    ['08:00-16:00', '08:00-16:00'],
    ['0,50 €', '0,50 €'],
    ['Etu.Suku+x@example.test.', '[email hidden].'],
  ])('masks %s', (input, expected) => {
    expect(maskContacts(input)).toBe(expected);
  });

  it.each([
    ['hannu.mäkinen@example.test', '[email hidden]'],
    ['Åsa.Öberg@example.test', '[email hidden]'],
    ['ville_ää-1@kirkko.fi.', '[email hidden].'],
  ])('hides an email address with non-ASCII letters whole: %s', (input, expected) => {
    expect(maskContacts(input)).toBe(expected);
  });

  it.each([
    ['08.00-16.00', '08.00-16.00'],
    ['klo 09.00 - 15.00', 'klo 09.00 - 15.00'],
    ['08.00–16.00', '08.00–16.00'],
    ['8.00-16.00', '8.00-16.00'],
    ['Auki 08.00-16.00 ja 09.00 - 15.00.', 'Auki 08.00-16.00 ja 09.00 - 15.00.'],
  ])('keeps opening hours: %s', (input, expected) => {
    expect(maskContacts(input)).toBe(expected);
  });

  it('still hides a phone number that is not a time range', () => {
    expect(maskContacts('klo 09.00 - 15.00, puh 040 123 4567')).toBe(
      'klo 09.00 - 15.00, puh [phone hidden]',
    );
  });

  it('keeps a UUID, including one with all-digit groups or leading zeros', () => {
    const uuids = ['12345678-1234-4123-8123-123456789012', '01234567-0123-4012-8012-012345678901'];
    for (const uuid of uuids) {
      expect(maskContacts(uuid)).toBe(uuid);
      expect(maskContacts(`id ${uuid}, tel 040 123 4567`)).toBe(`id ${uuid}, tel [phone hidden]`);
    }
  });
});

describe('PeopleView.redact', () => {
  it('replaces the signed-in user and every remembered id by their references', () => {
    const references = new MemberReferences(SECRET);
    const view = new PeopleView(references, { tenantId: TENANT, viewerUserId: ME });
    const colleagueRef = view.ref(COLLEAGUE);
    const text = `User ${ME} and ${COLLEAGUE} at 040 123 4567`;
    expect(view.redact(text)).toBe(`User self and ${colleagueRef} at [phone hidden]`);
  });

  it('leaves ids it has not seen alone, but still masks contacts', () => {
    const view = new PeopleView(new MemberReferences(SECRET), {
      tenantId: TENANT,
      viewerUserId: ME,
    });
    expect(view.redact(`stranger ${THIRD} a@example.test`)).toBe(
      `stranger ${THIRD} [email hidden]`,
    );
  });

  it('redactIds replaces the ids but leaves contact details for validation messages', () => {
    const view = new PeopleView(new MemberReferences(SECRET), {
      tenantId: TENANT,
      viewerUserId: ME,
    });
    expect(view.redactIds(`Not an email address: x@example.test (${ME})`)).toBe(
      'Not an email address: x@example.test (self)',
    );
  });
});

describe('member references across MCP sessions', () => {
  it('gives the same reference from separate instances (two sessions, or a gateway call)', () => {
    const secret = Buffer.from('a-test-secret-for-references-only-0123456789').toString('base64');
    const scope = { tenantId: 'tenant-1', viewerUserId: 'viewer-1' };
    const first = new MemberReferences(secret).reference(scope, 'member-9');
    const second = new MemberReferences(secret).reference(scope, 'member-9');
    expect(first).toMatch(/^member:/);
    expect(second).toBe(first);
  });

  it('changes when the viewer changes, so references are per viewer', () => {
    const secret = Buffer.from('a-test-secret-for-references-only-0123456789').toString('base64');
    const refs = new MemberReferences(secret);
    const asA = refs.reference({ tenantId: 'tenant-1', viewerUserId: 'viewer-a' }, 'member-9');
    const asB = refs.reference({ tenantId: 'tenant-1', viewerUserId: 'viewer-b' }, 'member-9');
    expect(asA).not.toBe(asB);
  });
});
