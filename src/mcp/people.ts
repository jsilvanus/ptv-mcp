import { createHmac } from 'node:crypto';
import type { QualityFinding } from '../quality/contentChecks.js';
import type {
  ProposalComment,
  ProposalKind,
  ProposalReviewer,
  ProposalStatus,
  ReviewDecision,
} from '../proposals/proposalService.js';
import type {
  CampaignProgress,
  ReviewCampaignRecord,
  ReviewItemStatus,
  ReviewItemView,
  ReviewTargetKind,
} from '../reviews/reviewService.js';
import type {
  ReviewCampaignDetails,
  ReviewCampaignSummary,
  ReviewItemDetails,
  ReviewItemWithProposals,
} from '../reviews/reviewCampaigns.js';
import type { MyTasks } from './myTasks.js';
import type { ProposalDetails, ProposalSummary, ReviewCandidate } from './proposalQueue.js';

/**
 * Personal data in the MCP tools (docs/mcp-personal-data.md). An AI client
 * sees member references (`member:XXXXXXXX`, or `self` for the signed-in
 * user) instead of user ids, names and email addresses, and contact details
 * in free text are masked. The web UI does not use this module.
 *
 * Every result that can name people is built here field by field, so a new
 * field stays hidden until it is added to a projection.
 */

const CROCKFORD = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const REFERENCE_LABEL = 'ptv-mcp member reference v1';
const SELF = 'self';

function hmac(key: Buffer, data: string): Buffer {
  return createHmac('sha256', key).update(data).digest();
}

/** The first 40 bits of `bytes` as 8 Crockford base32 characters. */
function crockford40(bytes: Buffer): string {
  let value = 0;
  let bits = 0;
  let out = '';
  for (const byte of bytes.subarray(0, 5)) {
    value = ((value << 8) | byte) & 0xffff;
    bits += 8;
    while (bits >= 5) {
      out += CROCKFORD[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  return out;
}

export interface ReferenceScope {
  /** The organisation; absent on a public connection (then only `self` is meaningful). */
  tenantId: string | undefined;
  /** The signed-in user the references are for. */
  viewerUserId: string;
}

/**
 * Member references: derived from `JWT_SECRET`, stored nowhere. The same
 * person has a different reference for each signed-in user and organisation.
 */
export class MemberReferences {
  private readonly key: Buffer;

  constructor(jwtSecret: string) {
    this.key = hmac(Buffer.from(jwtSecret, 'base64'), REFERENCE_LABEL);
  }

  reference(scope: ReferenceScope, userId: string): string {
    if (userId === scope.viewerUserId) return SELF;
    const digest = hmac(this.key, `${scope.tenantId ?? ''}:${scope.viewerUserId}:${userId}`);
    return `member:${crockford40(digest)}`;
  }
}

/** Contact details in free text: UUIDs, dates and time ranges are kept, emails and phone numbers hidden. */
const UUID = '[0-9A-Fa-f]{8}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{4}-[0-9A-Fa-f]{12}';
const ISO_DATE = '\\d{4}-\\d{2}-\\d{2}';
const FI_DATE = '\\d{1,2}\\.\\d{1,2}\\.\\d{4}';
/** Opening hours such as 08.00-16.00, klo 09.00 - 15.00 or 08.00–16.00; no digit may follow. */
const TIME_RANGE = '\\d{1,2}\\.\\d{2}\\s*[-\\u2013]\\s*\\d{1,2}\\.\\d{2}(?!\\d)';
/** Letters, digits and underscore, for words in the Unicode sense (so "mäkinen" counts). */
const WORD = '\\p{L}\\p{N}_';
const EMAIL = `[${WORD}._%+-]+@[${WORD}-]+(?:\\.[${WORD}-]+)*\\.\\p{L}{2,}`;
/** One digit, with any run of separators before it (`/` is not one). */
const DIGIT = '(?:[ ()\\-.]*\\d)';
const PHONE = `(?<![${WORD}-])(?:\\+${DIGIT}{7,15}|00${DIGIT}{5,13}|\\(0${DIGIT}{6,14}|0${DIGIT}{6,14})(?![${WORD}-])`;
const CONTACT = new RegExp(
  `(?<keep>${UUID}|${ISO_DATE}|${FI_DATE}|${TIME_RANGE})|(?<email>${EMAIL})|(?<phone>${PHONE})`,
  'gu',
);

/** Masks email addresses and phone numbers in free text; UUIDs and dates are kept. */
export function maskContacts(text: string): string {
  return text.replace(CONTACT, (match, ...args: unknown[]) => {
    const groups = args[args.length - 1] as { keep?: string; email?: string };
    if (groups.keep !== undefined) return match;
    if (groups.email !== undefined) return '[email hidden]';
    return '[phone hidden]';
  });
}

/**
 * The normalised reference an input names (`self`, or `member:` plus 8
 * Crockford characters, prefix and case optional), or undefined.
 */
export function referenceKey(input: string): string | undefined {
  const text = input.trim().toUpperCase();
  if (text === 'SELF') return SELF;
  const body = text.startsWith('MEMBER:') ? text.slice('MEMBER:'.length) : text;
  return /^[0-9A-HJKMNP-TV-Z]{8}$/.test(body) ? `member:${body}` : undefined;
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// -- Output shapes ----------------------------------------------------------

export interface ProposalSummaryView {
  id: string;
  kind: ProposalKind;
  serviceId: string;
  environment: 'test' | 'production';
  proposedBy: string;
  status: ProposalStatus;
  correlationId: string;
  resolvedBy: string | null;
  resolvedAt: Date | null;
  reviewItemId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProposalCommentView {
  id: string;
  author: string;
  body: string;
  createdAt: Date;
}

export interface ProposalReviewerView {
  reviewer: string;
  requestedBy: string;
  decision: ReviewDecision;
  comment: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
}

export interface ProposalDetailsView extends ProposalSummaryView {
  changes: ProposalDetails['changes'];
  queuedDiff: ProposalDetails['queuedDiff'];
  diff: ProposalDetails['diff'];
  current: ProposalDetails['current'];
  proposed: ProposalDetails['proposed'];
  comments: ProposalCommentView[];
  reviewers: ProposalReviewerView[];
  quality: ProposalDetails['quality'];
  manualPublish: ProposalDetails['manualPublish'];
  publishedInPtv: boolean | null;
}

export interface ChangeToHandleView extends ProposalSummaryView {
  readiness: MyTasks['changesToHandle'][number]['readiness'];
  reviewers: { reviewer: string; decision: ReviewDecision }[];
}

export interface CampaignView {
  id: string;
  tenantId: string;
  environment: 'test' | 'production';
  name: string;
  organizationId: string;
  status: ReviewCampaignRecord['status'];
  dueDate: string | null;
  createdBy: string;
  correlationId: string;
  createdAt: Date;
  closedAt: Date | null;
}

export interface CampaignSummaryView extends CampaignView {
  progress: CampaignProgress;
}

export interface CampaignDetailsView extends CampaignSummaryView {
  items: ReviewItemOutView[];
}

export interface LinkedProposalView {
  id: string;
  reviewItemId: string;
  kind: ProposalKind;
  status: ProposalStatus;
  createdAt: Date;
}

export interface ReviewItemOutView {
  id: string;
  tenantId: string;
  campaignId: string;
  targetKind: ReviewTargetKind;
  targetId: string;
  targetName: string;
  channelType: string | null;
  organizationId: string;
  status: ReviewItemStatus;
  findings: QualityFinding[];
  note: string | null;
  reviewer: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
  proposals: LinkedProposalView[];
}

export interface ReviewItemDetailsView extends ReviewItemOutView {
  campaign: CampaignView;
  current: ReviewItemDetails['current'];
  quality: ReviewItemDetails['quality'];
}

export interface PossibleReviewerView {
  reviewer: string;
  role: ReviewCandidate['role'];
}

export interface MyTasksView {
  reviewItems: ReviewItemOutView[];
  proposalsAwaitingMySignOff: ProposalSummaryView[];
  changesToHandle: ChangeToHandleView[];
  openCampaigns: CampaignSummaryView[];
  summary: string[];
}

/** The MCP's own error for a reviewer that is not a reference of a possible reviewer. */
export class UnknownReviewerReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'UnknownReviewerReferenceError';
  }
}

/** Sort key for reviewers: when they were asked, then their reference. */
function byRequestThenReference(
  a: { requestedAt: Date; reviewer: string },
  b: { requestedAt: Date; reviewer: string },
): number {
  return a.requestedAt.getTime() - b.requestedAt.getTime() || a.reviewer.localeCompare(b.reviewer);
}

/**
 * One tool call's view of the people in it: the references for one tenant and
 * one signed-in user. It remembers every user id it turned into a reference,
 * so `redact` can hide them in error messages.
 */
export class PeopleView {
  private readonly known = new Set<string>();

  constructor(
    private readonly references: MemberReferences,
    private readonly scope: ReferenceScope,
  ) {
    this.known.add(scope.viewerUserId);
  }

  ref(userId: string): string {
    this.known.add(userId);
    return this.references.reference(this.scope, userId);
  }

  refOrNull(userId: string | null): string | null {
    return userId === null ? null : this.ref(userId);
  }

  /** Masks contact details, then replaces every user id this view knows by its reference. */
  redact(text: string): string {
    return this.redactIds(maskContacts(text));
  }

  /** Replaces every user id this view knows by its reference; contact details are left as they are. */
  redactIds(text: string): string {
    const ids = [...this.known].sort((a, b) => b.length - a.length);
    if (ids.length === 0) return text;
    const pattern = new RegExp(ids.map(escapeRegExp).join('|'), 'g');
    return text.replace(pattern, (id) => this.ref(id));
  }

  /**
   * The candidate that `input` names: a reference or `self` (prefix and case
   * optional). Undefined for none, or for more than one.
   */
  resolve(input: string, candidates: ReviewCandidate[]): ReviewCandidate | undefined {
    const key = referenceKey(input);
    if (!key) return undefined;
    const matches = candidates.filter((candidate) => this.ref(candidate.userId) === key);
    return matches.length === 1 ? matches[0] : undefined;
  }

  /**
   * The user ids for reviewer inputs (references or `self`), each checked
   * against the possible reviewers. Throws UnknownReviewerReferenceError with
   * a message that does not repeat anything that is not a reference.
   */
  reviewerUserIds(inputs: string[], candidates: ReviewCandidate[]): string[] {
    const ids = new Set<string>();
    for (const input of inputs) {
      const match = this.resolve(input, candidates);
      if (!match) throw this.unknownReviewer(input, candidates);
      ids.add(match.userId);
    }
    return [...ids];
  }

  private unknownReviewer(
    input: string,
    candidates: ReviewCandidate[],
  ): UnknownReviewerReferenceError {
    const key = referenceKey(input);
    const subject = key ? `"${key}"` : 'That';
    return new UnknownReviewerReferenceError(
      `${subject} is not a member reference of a possible reviewer. Use a reference (member:XXXXXXXX) or self; people are never named by email, name or user id here. Possible reviewers: ${this.possibleReviewers(
        candidates,
      )
        .map((p) => `${p.reviewer} (${p.role})`)
        .join(', ')}`,
    );
  }

  /** The message for a proposal waiting on required reviewers, with references. */
  reviewsPending(waiting: ProposalReviewer[]): string {
    return `Waiting for required reviewers: ${waiting
      .map((reviewer) => `${this.ref(reviewer.userId)} (${reviewer.decision})`)
      .join(
        ', ',
      )}. Approve after every reviewer has signed off with approved; reject is always possible.`;
  }

  // -- Projections ----------------------------------------------------------

  proposalSummary(proposal: ProposalSummary): ProposalSummaryView {
    return {
      id: proposal.id,
      kind: proposal.kind,
      serviceId: proposal.serviceId,
      environment: proposal.environment,
      proposedBy: this.ref(proposal.proposedByUserId),
      status: proposal.status,
      correlationId: proposal.correlationId,
      resolvedBy: this.refOrNull(proposal.resolvedByUserId),
      resolvedAt: proposal.resolvedAt,
      reviewItemId: proposal.reviewItemId,
      createdAt: proposal.createdAt,
      updatedAt: proposal.updatedAt,
    };
  }

  proposalDetails(details: ProposalDetails): ProposalDetailsView {
    return {
      ...this.proposalSummary(details),
      changes: details.changes,
      queuedDiff: details.queuedDiff,
      diff: details.diff,
      current: details.current,
      proposed: details.proposed,
      comments: details.comments.map((comment) => this.comment(comment)),
      reviewers: this.proposalReviewers(details.reviewers),
      quality: details.quality,
      manualPublish: details.manualPublish,
      publishedInPtv: details.publishedInPtv,
    };
  }

  comment(comment: ProposalComment): ProposalCommentView {
    return {
      id: comment.id,
      author: this.ref(comment.userId),
      body: maskContacts(comment.body),
      createdAt: comment.createdAt,
    };
  }

  /** Oldest request first, then by reference. */
  proposalReviewers(reviewers: ProposalReviewer[]): ProposalReviewerView[] {
    return reviewers
      .map((reviewer) => this.proposalReviewer(reviewer))
      .sort(byRequestThenReference);
  }

  proposalReviewer(reviewer: ProposalReviewer): ProposalReviewerView {
    return {
      reviewer: this.ref(reviewer.userId),
      requestedBy: this.ref(reviewer.requestedByUserId),
      decision: reviewer.decision,
      comment: reviewer.comment === null ? null : maskContacts(reviewer.comment),
      requestedAt: reviewer.requestedAt,
      decidedAt: reviewer.decidedAt,
    };
  }

  campaign(campaign: ReviewCampaignRecord): CampaignView {
    return {
      id: campaign.id,
      tenantId: campaign.tenantId,
      environment: campaign.environment,
      name: maskContacts(campaign.name),
      organizationId: campaign.organizationId,
      status: campaign.status,
      dueDate: campaign.dueDate,
      createdBy: this.ref(campaign.createdByUserId),
      correlationId: campaign.correlationId,
      createdAt: campaign.createdAt,
      closedAt: campaign.closedAt,
    };
  }

  campaignSummary(summary: ReviewCampaignSummary): CampaignSummaryView {
    const { progress } = summary;
    return {
      ...this.campaign(summary),
      progress: {
        total: progress.total,
        open: progress.open,
        confirmed: progress.confirmed,
        changesProposed: progress.changesProposed,
        unassigned: progress.unassigned,
      },
    };
  }

  campaignDetails(details: ReviewCampaignDetails): CampaignDetailsView {
    return {
      ...this.campaignSummary(details),
      items: details.items.map((item) => this.reviewItem(item)),
    };
  }

  reviewItem(item: ReviewItemWithProposals | ReviewItemView): ReviewItemOutView {
    const proposals = 'proposals' in item ? item.proposals : [];
    return {
      id: item.id,
      tenantId: item.tenantId,
      campaignId: item.campaignId,
      targetKind: item.targetKind,
      targetId: item.targetId,
      targetName: item.targetName,
      channelType: item.channelType,
      organizationId: item.organizationId,
      status: item.status,
      findings: item.findings,
      note: item.note === null ? null : maskContacts(item.note),
      reviewer: this.refOrNull(item.assigneeUserId),
      reviewedBy: this.refOrNull(item.reviewedByUserId),
      reviewedAt: item.reviewedAt,
      createdAt: item.createdAt,
      updatedAt: item.updatedAt,
      proposals: proposals.map((proposal) => ({
        id: proposal.id,
        reviewItemId: proposal.reviewItemId,
        kind: proposal.kind,
        status: proposal.status,
        createdAt: proposal.createdAt,
      })),
    };
  }

  reviewItemDetails(details: ReviewItemDetails): ReviewItemDetailsView {
    return {
      ...this.reviewItem(details),
      campaign: this.campaign(details.campaign),
      current: details.current,
      quality: details.quality,
    };
  }

  /** Possible reviewers as references with their roles, in reference order. */
  possibleReviewers(candidates: ReviewCandidate[]): PossibleReviewerView[] {
    return candidates
      .map((candidate) => ({ reviewer: this.ref(candidate.userId), role: candidate.role }))
      .sort((a, b) => a.reviewer.localeCompare(b.reviewer));
  }

  assignResult(result: { assigned: number; reviewer: ReviewCandidate }): {
    assigned: number;
    reviewer: string;
  } {
    return { assigned: result.assigned, reviewer: this.ref(result.reviewer.userId) };
  }

  myTasks(tasks: MyTasks): MyTasksView {
    return {
      reviewItems: tasks.reviewItems.map((item) => this.reviewItem(item)),
      proposalsAwaitingMySignOff: tasks.proposalsAwaitingMySignOff.map((p) =>
        this.proposalSummary(p),
      ),
      changesToHandle: tasks.changesToHandle.map((change) => ({
        ...this.proposalSummary(change),
        readiness: change.readiness,
        reviewers: change.reviewers
          .map((reviewer) => ({ reviewer: this.ref(reviewer.userId), decision: reviewer.decision }))
          .sort((a, b) => a.reviewer.localeCompare(b.reviewer)),
      })),
      openCampaigns: tasks.openCampaigns.map((campaign) => this.campaignSummary(campaign)),
      summary: tasks.summary.map((line) => maskContacts(line)),
    };
  }
}
