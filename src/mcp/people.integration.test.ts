import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.js';
import { loadConfig } from '../config.js';
import { createDatabase, type Database } from '../db/client.js';
import type { MembershipRole } from '../auth/rbac.js';
import { inMemoryV11Factory } from '../ptv/testing/fixtures.js';
import type { Organization, Service, ServiceChannel } from '../ptv/domain.js';
import { IntegrationFixtures } from '../testing/integrationFixtures.js';
import { injectToolCall } from '../testing/mcpClient.js';
import { TOOL_METADATA } from './toolAnnotations.js';

/**
 * Personal data never reaches the AI through the MCP tools
 * (docs/mcp-personal-data.md). One whole flow runs through the tools as
 * different users; every raw response text is checked for the seeded names,
 * email addresses, user ids and phone number, and for SQL in a database error.
 */

const ROOT_ORG = 'c0a1c2d3-0000-4000-8000-000000000001';
const SUB_ORG = 'c0a1c2d3-0000-4000-8000-000000000002';
const OTHER_ORG = 'c0a1c2d3-0000-4000-8000-000000000003';

const ORGANISATIONS: Organization[] = [
  { id: ROOT_ORG, publishingStatus: 'Published', names: { fi: 'Pääseurakunta' } },
  {
    id: SUB_ORG,
    parentOrganizationId: ROOT_ORG,
    publishingStatus: 'Published',
    names: { fi: 'Alaseurakunta' },
  },
  { id: OTHER_ORG, publishingStatus: 'Published', names: { fi: 'Muu organisaatio' } },
];

function service(id: string, overrides: Partial<Service> = {}): Service {
  return {
    id,
    organizationId: SUB_ORG,
    serviceType: 'Service',
    publishingStatus: 'Published',
    names: { fi: `Palvelu ${id}` },
    summaries: { fi: 'Lyhyt kuvaus palvelusta asiakkaalle.' },
    descriptions: { fi: 'Palvelussa saat apua. Varaa aika verkossa.' },
    serviceClasses: [{ code: 'P27.1', names: {} }],
    ontologyTerms: [{ uri: 'http://www.yso.fi/onto/koko/p1', names: {} }],
    targetGroups: [{ code: 'KR1', names: {} }],
    lifeEvents: [],
    industrialClasses: [],
    languages: ['fi'],
    serviceChannelIds: [],
    ...overrides,
  };
}

const GOOD_SERVICE = service('privacy-good', { serviceChannelIds: ['privacy-channel-1'] });
const BAD_SERVICE = service('privacy-bad');

function channel(id: string): ServiceChannel {
  return {
    id,
    organizationId: SUB_ORG,
    channelType: 'Phone',
    publishingStatus: 'Published',
    names: { fi: `Kanava ${id}` },
    descriptions: { fi: 'Puhelinpalvelussa saat neuvontaa.' },
    languages: ['fi'],
  };
}

/** Distinctive names; the surnames are checked on their own too. */
const PEOPLE = {
  publisher: { name: 'Maija Mäkitalo', role: 'publisher' as MembershipRole },
  proposer: { name: 'Pekka Korhonen', role: 'contributor' as MembershipRole },
  approver: { name: 'Liisa Lahtinen', role: 'approver' as MembershipRole },
  reviewer: { name: 'Timo Saarinen', role: 'contributor' as MembershipRole },
  viewer: { name: 'Katja Pelkonen', role: 'viewer' as MembershipRole },
};
const SURNAMES = ['Mäkitalo', 'Korhonen', 'Lahtinen', 'Saarinen', 'Pelkonen'];

const PHONE = '040 123 4567';
const EMAIL = 'tarkastaja.saarinen@example.test';

/** Every tool that this flow calls. The rest are listed in NAMES_NOBODY. */
const NAMES_NOBODY = [
  'ptv_get_guide',
  'ptv_search_services',
  'ptv_get_service',
  'ptv_search_channels',
  'ptv_get_channel',
  'ptv_search_organisations',
  'ptv_find_organisation_and_children',
  'ptv_get_organisation',
  'ptv_get_organisation_hierarchy',
  'ptv_search_service_collections',
  'ptv_search_general_descriptions',
  'ptv_search_connections',
  'ptv_search_ontology_terms',
  'ptv_list_codes',
  'ptv_check_quality',
  'ptv_propose_new_service',
  'ptv_propose_channel_changes',
  'ptv_propose_connection_changes',
  'ptv_propose_organisation_changes',
  'ptv_propose_new_organisation',
  'ptv_propose_new_channel',
  'ptv_validate_changes',
  'ptv_export_for_manual_publish',
  'ptv_apply_changes',
];

describe('personal data in the MCP tools', () => {
  const config = loadConfig();
  const db: Database = createDatabase(config.databaseUrl);
  const fixtures = new IntegrationFixtures(db, config);
  let app: FastifyInstance;

  /** Tool names the flow called (checked against TOOL_METADATA at the end). */
  const called = new Set<string>();

  beforeAll(async () => {
    app = await buildApp({
      config: { ...config, logLevel: 'silent' },
      db,
      adapterFactories: {
        v11: inMemoryV11Factory(() => ({
          organizations: ORGANISATIONS,
          services: [{ ...GOOD_SERVICE }, { ...BAD_SERVICE }],
          channels: [channel('privacy-channel-1'), channel('privacy-channel-2')],
          connections: [{ serviceId: GOOD_SERVICE.id, channelId: 'privacy-channel-1' }],
        })),
      },
    });
  });

  afterAll(async () => {
    await app.close();
  });

  afterEach(() => fixtures.cleanup());

  const auth = (token: string) => ({ authorization: `Bearer ${token}` });

  it('runs a whole flow as several users and leaks no name, email, user id, phone number or SQL', async () => {
    const tenantId = await fixtures.tenant({
      name: 'Privacy tenant',
      slugPrefix: 'pd',
      requireFourEyes: true,
      v11: { supportsWrite: true },
    });
    type Member = Awaited<ReturnType<typeof member>>;
    async function member(role: MembershipRole, name: string) {
      const userId = await fixtures.user(name);
      await fixtures.addMembership(tenantId, userId, role);
      return {
        userId,
        token: await fixtures.webToken(userId),
        mcp: await fixtures.mcpToken(userId, tenantId),
      };
    }
    const publisher = await member(PEOPLE.publisher.role, PEOPLE.publisher.name);
    const proposer = await member(PEOPLE.proposer.role, PEOPLE.proposer.name);
    const approver = await member(PEOPLE.approver.role, PEOPLE.approver.name);
    const reviewer = await member(PEOPLE.reviewer.role, PEOPLE.reviewer.name);
    const viewer = await member(PEOPLE.viewer.role, PEOPLE.viewer.name);
    const everyone: Member[] = [publisher, proposer, approver, reviewer, viewer];

    // Raw texts of every response, checked at the end.
    const raw: string[] = [];

    async function call(
      who: Member,
      name: string,
      args: Record<string, unknown>,
      // Tool results are JSON of many shapes; each use below checks its own fields.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
    ): Promise<{ isError: boolean; data: any; text: string }> {
      called.add(name);
      const { statusCode, result, data } = await injectToolCall(app, who.mcp, name, args);
      expect(statusCode).toBe(200);
      for (const part of result.content) raw.push(part.text);
      return { isError: result.isError === true, data, text: result.content[0]?.text ?? '' };
    }

    /** The references one user's web UI shows: name -> reference. */
    async function referencesOf(who: Member): Promise<Record<string, string>> {
      const res = await app.inject({
        method: 'GET',
        url: `/tenants/${tenantId}/review-candidates`,
        headers: auth(who.token),
      });
      expect(res.statusCode).toBe(200);
      const list = res.json() as { name: string; reference: string }[];
      // Not added to `raw`: the web UI shows names by design.
      return Object.fromEntries(list.map((c) => [c.name, c.reference]));
    }

    const pubRefs = await referencesOf(publisher);
    const proRefs = await referencesOf(proposer);
    const reviewerRef = pubRefs[PEOPLE.reviewer.name]!;
    expect(reviewerRef).toMatch(/^member:[0-9A-HJKMNP-TV-Z]{8}$/);
    expect(proRefs[PEOPLE.reviewer.name]).toMatch(/^member:/);
    expect(proRefs[PEOPLE.reviewer.name]).not.toBe(reviewerRef);
    expect(pubRefs[PEOPLE.publisher.name]).toBe('self');
    expect(pubRefs[PEOPLE.viewer.name]).toBeUndefined();

    // A campaign whose name holds an email address and a phone number.
    const started = await call(publisher, 'ptv_review_start_campaign', {
      name: `Syyskuu, yhteys ${PHONE} ja ${EMAIL}`,
      organizationId: ROOT_ORG,
    });
    expect(started.isError).toBe(false);
    expect(started.data.name).toBe('Syyskuu, yhteys [phone hidden] ja [email hidden]');
    expect(started.data.createdBy).toBe('self');
    const campaignId = started.data.id as string;

    // Assign by reference: the possible reviewers and the reference the web UI shows agree.
    const listing = await call(publisher, 'ptv_review_assign', { campaignId });
    const possible = listing.data.possibleReviewers as { reviewer: string; role: string }[];
    expect(possible.map((p) => p.reviewer).sort()).toEqual(
      Object.values(pubRefs)
        .filter((ref) => ref !== undefined)
        .sort(),
    );
    expect(possible.map((p) => p.reviewer)).toContain(reviewerRef);

    // Unknown reviewers: an email, a name, a user id, and a reference of the proposer's view.
    for (const unknown of [
      `${reviewer.userId}@example.test`,
      PEOPLE.reviewer.name,
      reviewer.userId,
      proRefs[PEOPLE.reviewer.name]!,
    ]) {
      const refused = await call(publisher, 'ptv_review_assign', {
        campaignId,
        reviewer: unknown,
        targetKind: 'service',
      });
      expect(refused.isError).toBe(true);
      expect(refused.text).not.toContain(PEOPLE.reviewer.name);
      expect(refused.text).not.toContain(reviewer.userId);
      expect(refused.text).not.toContain(`${reviewer.userId}@example.test`);
    }

    // Assign the reviewer by reference: services and channels.
    for (const targetKind of ['service', 'channel']) {
      const assigned = await call(publisher, 'ptv_review_assign', {
        campaignId,
        reviewer: reviewerRef,
        targetKind,
      });
      expect(assigned.isError).toBe(false);
      expect(assigned.data.assigned).toBe(2);
      expect(assigned.data.reviewer).toBe(reviewerRef);
    }

    // The proposer's change to a service, with the reviewer named by the proposer's reference.
    const queued = await call(proposer, 'ptv_propose_changes', {
      serviceId: GOOD_SERVICE.id,
      changes: { descriptions: { fi: 'Palvelussa saat apua. Soita aikaa varattaessa.' } },
    });
    expect(queued.isError).toBe(false);
    const p1 = queued.data.proposalId as string;
    const p1Details = await call(proposer, 'ptv_get_proposal', { proposalId: p1 });
    expect(p1Details.data.proposedBy).toBe('self');
    const requested = await call(proposer, 'ptv_request_review', {
      proposalId: p1,
      reviewers: [proRefs[PEOPLE.reviewer.name]!],
    });
    expect(requested.isError).toBe(false);
    expect(requested.data[0].reviewer).toBe(proRefs[PEOPLE.reviewer.name]);
    expect(requested.data[0].requestedBy).toBe('self');

    // The proposer's own possible reviewers: the same references as the web UI.
    const proPossible = await call(proposer, 'ptv_request_review', { proposalId: p1 });
    expect(
      (proPossible.data.possibleReviewers as { reviewer: string }[]).map((p) => p.reviewer).sort(),
    ).toEqual(Object.values(proRefs).sort());

    // The approver cannot approve while the reviewer has not signed off; the reference is the approver's.
    const pending = await call(approver, 'ptv_resolve_proposal', {
      proposalId: p1,
      action: 'approve_and_export',
    });
    expect(pending.isError).toBe(true);
    const approverRefs = await referencesOf(approver);
    expect(pending.text).toContain(`${approverRefs[PEOPLE.reviewer.name]} (pending)`);

    // Four-eyes: a publisher cannot approve their own proposal.
    const own = await call(publisher, 'ptv_propose_changes', {
      serviceId: BAD_SERVICE.id,
      changes: { descriptions: { fi: 'Palvelu on auki arkisin.' } },
    });
    const p2 = own.data.proposalId as string;
    const fourEyes = await call(publisher, 'ptv_resolve_proposal', {
      proposalId: p2,
      action: 'approve_and_export',
    });
    expect(fourEyes.isError).toBe(true);
    expect(fourEyes.text).toMatch(/^Four-eyes review/);

    // The reviewer signs off with a note holding an email address and a phone number.
    const signed = await call(reviewer, 'ptv_sign_off_proposal', {
      proposalId: p1,
      decision: 'approved',
      comment: `Tarkistettu, soita ${PHONE} tai kirjoita ${EMAIL}`,
    });
    expect(signed.isError).toBe(false);
    const signedBy = (signed.data as { reviewer: string; comment: string | null }[]).find(
      (r) => r.comment !== null,
    )!;
    expect(signedBy.comment).toBe('Tarkistettu, soita [phone hidden] tai kirjoita [email hidden]');

    // The proposer comments on it.
    const comment = await call(proposer, 'ptv_comment_proposal', {
      proposalId: p1,
      comment: `Kiitos. Lisätiedot: ${PHONE}, ${EMAIL}`,
    });
    expect(comment.isError).toBe(false);
    expect(comment.data.author).toBe('self');
    expect(comment.data.body).toBe('Kiitos. Lisätiedot: [phone hidden], [email hidden]');

    // With the sign-off in, the approver can approve and export.
    const approved = await call(approver, 'ptv_resolve_proposal', {
      proposalId: p1,
      action: 'approve_and_export',
    });
    expect(approved.isError).toBe(false);
    expect(approved.data.status).toBe('approved');
    // The approver sees the proposer by the approver's own reference, and themselves as self.
    expect(approved.data.proposedBy).toBe(approverRefs[PEOPLE.proposer.name]);
    expect(approved.data.resolvedBy).toBe('self');

    // A second proposal waits for its reviewer: the approver gets the pending message.
    const p3Queued = await call(proposer, 'ptv_propose_changes', {
      serviceId: BAD_SERVICE.id,
      changes: { descriptions: { fi: 'Palvelu on auki maanantaista perjantaihin.' } },
    });
    const p3 = p3Queued.data.proposalId as string;
    await call(proposer, 'ptv_request_review', {
      proposalId: p3,
      reviewers: [proRefs[PEOPLE.reviewer.name]!],
    });
    const waiting = await call(approver, 'ptv_resolve_proposal', {
      proposalId: p3,
      action: 'approve_and_export',
    });
    expect(waiting.isError).toBe(true);
    expect(waiting.text).toMatch(/^Waiting for required reviewers: member:[0-9A-Z]{8} \(pending\)/);

    // The reviewer's items and the item details.
    const reviewerMine = await call(reviewer, 'ptv_review_my_items', {});
    expect(reviewerMine.data.length).toBeGreaterThan(0);
    for (const item of reviewerMine.data as { reviewer: string }[]) {
      expect(item.reviewer).toBe('self');
    }
    const campaign = await call(publisher, 'ptv_review_get_campaign', { campaignId });
    const channelItem = (
      campaign.data.items as { id: string; targetId: string; reviewer: string | null }[]
    ).find((item) => item.targetId === 'privacy-channel-1')!;
    expect(channelItem.reviewer).toBe(reviewerRef);
    const itemDetails = await call(reviewer, 'ptv_review_get_item', { itemId: channelItem.id });
    expect(itemDetails.data.reviewer).toBe('self');
    expect(itemDetails.data.campaign.createdBy).toMatch(/^member:|^self$/);
    const mineOnly = await call(reviewer, 'ptv_review_get_campaign', {
      campaignId,
      assignedToMe: true,
    });
    for (const item of mineOnly.data.items as { reviewer: string }[]) {
      expect(item.reviewer).toBe('self');
    }
    const confirmed = await call(reviewer, 'ptv_review_complete_item', {
      itemId: channelItem.id,
      decision: 'confirmed',
      note: `Tarkistettu ${PHONE}, ${EMAIL}`,
    });
    expect(confirmed.isError).toBe(false);
    expect(confirmed.data.note).toBe('Tarkistettu [phone hidden], [email hidden]');
    expect(confirmed.data.reviewedBy).toBe('self');
    const reopened = await call(publisher, 'ptv_review_reopen_item', {
      itemId: channelItem.id,
      note: `Uusi tarkistus, ${EMAIL}`,
    });
    expect(reopened.isError).toBe(false);

    // Attach the second proposal to the service item; the reviewer becomes required.
    const serviceItem = (campaign.data.items as { id: string; targetId: string }[]).find(
      (item) => item.targetId === BAD_SERVICE.id,
    )!;
    const attached = await call(publisher, 'ptv_review_attach_proposal', {
      itemId: serviceItem.id,
      proposalId: p3,
    });
    expect(attached.isError).toBe(false);

    // Lists, get tools and the inbox, as each user.
    const myTasks = await call(reviewer, 'ptv_my_tasks', {});
    expect(myTasks.isError).toBe(false);
    for (const item of myTasks.data.reviewItems as { reviewer: string }[]) {
      expect(item.reviewer).toBe('self');
    }
    expect(Array.isArray(myTasks.data.summary)).toBe(true);
    const approverTasks = await call(approver, 'ptv_my_tasks', {});
    expect(approverTasks.isError).toBe(false);
    const proposerTasks = await call(proposer, 'ptv_my_tasks', {});
    expect(proposerTasks.isError).toBe(false);
    const publisherTasks = await call(publisher, 'ptv_my_tasks', {});
    expect(publisherTasks.isError).toBe(false);
    const listed = await call(publisher, 'ptv_list_proposals', { status: 'pending' });
    expect(listed.isError).toBe(false);
    expect((listed.data as { id: string }[]).map((p) => p.id)).toContain(p3);
    const waitingForReviewer = await call(reviewer, 'ptv_list_proposals', {
      waitingForMe: true,
    });
    expect((waitingForReviewer.data as { id: string }[]).map((p) => p.id)).toContain(p3);
    await call(proposer, 'ptv_list_proposals', {});
    await call(publisher, 'ptv_review_list_campaigns', {});
    await call(publisher, 'ptv_review_get_campaign', { campaignId, status: 'open' });
    await call(reviewer, 'ptv_review_my_items', {});
    await call(viewer, 'ptv_my_tasks', {});

    // The publisher rejects the own proposal (allowed under four-eyes).
    const rejected = await call(publisher, 'ptv_resolve_proposal', {
      proposalId: p2,
      action: 'reject',
    });
    expect(rejected.isError).toBe(false);
    expect(rejected.data.status).toBe('rejected');

    // Publishing is not done in PTV yet.
    const notYet = await call(approver, 'ptv_confirm_manual_publish', { proposalId: p1 });
    expect(notYet.isError).toBe(true);

    // Malformed ids: a readable message, never SQL.
    const badId = await call(publisher, 'ptv_get_proposal', { proposalId: 'not-a-uuid' });
    expect(badId.isError).toBe(true);
    expect(badId.text).toBe('An id in the call is not valid.');
    const badItem = await call(reviewer, 'ptv_review_get_item', { itemId: 'not-a-uuid' });
    expect(badItem.isError).toBe(true);

    // The viewer's refusal names nothing.
    const viewerTry = await call(viewer, 'ptv_review_list_campaigns', {});
    expect(viewerTry.isError).toBe(true);

    await call(publisher, 'ptv_review_close_campaign', { campaignId });

    // Nothing that a user is called, or that their account holds, reached the AI.
    const everything = raw.join('\n');
    for (const who of Object.values(PEOPLE)) {
      expect(everything).not.toContain(who.name);
    }
    for (const surname of SURNAMES) {
      expect(everything).not.toContain(surname);
    }
    for (const who of everyone) {
      expect(everything).not.toContain(who.userId);
      expect(everything).not.toContain(`${who.userId}@example.test`);
    }
    expect(everything).not.toContain(PHONE);
    expect(everything).not.toContain('040123');
    expect(everything).not.toContain(EMAIL);
    expect(everything).not.toContain('example.test');
    expect(everything).not.toContain('Failed query');
  });

  it('calls every tool that can name people, and lists every other tool as naming nobody', () => {
    const named = [...called].sort();
    const nobody = [...NAMES_NOBODY].sort();
    const overlap = named.filter((name) => nobody.includes(name));
    expect(overlap).toEqual([]);
    expect([...named, ...nobody].sort()).toEqual(Object.keys(TOOL_METADATA).sort());
  });
});
