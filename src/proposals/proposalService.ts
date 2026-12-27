import { and, asc, desc, eq, inArray } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { withContext } from '../db/context.js';
import {
  memberships,
  proposalComments,
  proposalKindEnum,
  proposalReviewers,
  proposals,
  proposalStatusEnum,
  reviewDecisionEnum,
  users,
} from '../db/schema/index.js';
import type { ServiceDiffEntry } from '../mcp/proposeChanges.js';

export type ProposalStatus = (typeof proposalStatusEnum.enumValues)[number];
export type ProposalKind = (typeof proposalKindEnum.enumValues)[number];

/**
 * A proposal's `changes` as stored (the jsonb column). Each kind's handler
 * reads it as that kind's typed changes (PROPOSAL_KINDS in
 * src/mcp/proposalKinds.ts); a connection keeps its channel id here.
 */
export type StoredChanges = Record<string, unknown>;

export interface ProposalRecord {
  id: string;
  tenantId: string;
  kind: ProposalKind;
  /** The target service or channel; for `service_create`, the new service once applied, else ''. */
  serviceId: string;
  /** The target's name for lists (see src/mcp/targetName.ts); null when there is none. */
  targetName: string | null;
  environment: 'test' | 'production';
  proposedByUserId: string;
  status: ProposalStatus;
  changes: StoredChanges;
  queuedDiff: ServiceDiffEntry[];
  correlationId: string;
  resolvedByUserId: string | null;
  resolvedAt: Date | null;
  /** The review item this proposal came from (docs/review-campaigns-plan.md), if any. */
  reviewItemId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface ProposalComment {
  id: string;
  userId: string;
  /** Display name of the author, for the review page. */
  userName: string;
  body: string;
  createdAt: Date;
}

export type ReviewDecision = (typeof reviewDecisionEnum.enumValues)[number];

export interface ProposalReviewer {
  userId: string;
  /** Display name of the reviewer, for the review page. */
  userName: string;
  requestedByUserId: string;
  decision: ReviewDecision;
  comment: string | null;
  requestedAt: Date;
  decidedAt: Date | null;
}

export class NotARequestedReviewerError extends Error {
  constructor(proposalId: string) {
    super(`You are not a requested reviewer of proposal ${proposalId}`);
    this.name = 'NotARequestedReviewerError';
  }
}

export class ProposalNotFoundError extends Error {
  constructor(proposalId: string) {
    super(`Proposal not found: ${proposalId}`);
    this.name = 'ProposalNotFoundError';
  }
}

export class ProposalAlreadyResolvedError extends Error {
  constructor(proposalId: string, status: ProposalStatus) {
    super(`Proposal ${proposalId} is already ${status}`);
    this.name = 'ProposalAlreadyResolvedError';
  }
}

export class ProposalService {
  constructor(private readonly db: Database) {}

  async createPending(input: {
    tenantId: string;
    kind?: ProposalKind;
    serviceId: string;
    /** See ProposalRecord.targetName; stored as null when omitted. */
    targetName?: string | null;
    environment: 'test' | 'production';
    proposedByUserId: string;
    changes: StoredChanges;
    queuedDiff: ServiceDiffEntry[];
    correlationId: string;
    reviewItemId?: string;
  }): Promise<ProposalRecord> {
    const row = await withContext(this.db, { tenantId: input.tenantId }, async (tx) => {
      const created = await tx
        .insert(proposals)
        .values({
          tenantId: input.tenantId,
          kind: input.kind ?? 'service_update',
          serviceId: input.serviceId,
          targetName: input.targetName ?? null,
          environment: input.environment,
          proposedByUserId: input.proposedByUserId,
          status: 'pending',
          changes: input.changes,
          queuedDiff: input.queuedDiff,
          correlationId: input.correlationId,
          reviewItemId: input.reviewItemId ?? null,
        })
        .returning();
      return created[0];
    });
    if (!row) {
      throw new Error('Proposal insert did not return a row');
    }
    return row as ProposalRecord;
  }

  async listForTenant(
    tenantId: string,
    options?: { status?: ProposalStatus; limit?: number },
  ): Promise<ProposalRecord[]> {
    return withContext(
      this.db,
      { tenantId },
      async (tx) =>
        (await tx.query.proposals.findMany({
          where: and(
            eq(proposals.tenantId, tenantId),
            options?.status ? eq(proposals.status, options.status) : undefined,
          ),
          orderBy: desc(proposals.createdAt),
          limit: options?.limit ?? 100,
        })) as ProposalRecord[],
    );
  }

  async getById(tenantId: string, proposalId: string): Promise<ProposalRecord> {
    const row = await withContext(this.db, { tenantId }, async (tx) =>
      tx.query.proposals.findFirst({
        where: and(eq(proposals.tenantId, tenantId), eq(proposals.id, proposalId)),
      }),
    );
    if (!row) {
      throw new ProposalNotFoundError(proposalId);
    }
    return row as ProposalRecord;
  }

  async markResolved(
    tenantId: string,
    proposalId: string,
    status: Exclude<ProposalStatus, 'pending' | 'applying'>,
    resolvedByUserId: string,
    /** Records the id PTV gave a service created by this proposal. */
    serviceId?: string,
  ): Promise<ProposalRecord> {
    const now = new Date();
    return this.transition(tenantId, proposalId, 'pending', {
      status,
      resolvedByUserId,
      resolvedAt: now,
      updatedAt: now,
      ...(serviceId ? { serviceId } : {}),
    });
  }

  /**
   * Claims a pending proposal for writing to PTV: it becomes `applying`, so
   * no second resolution can also write. Fails if it is not pending.
   */
  async claimForApply(
    tenantId: string,
    proposalId: string,
    resolvedByUserId: string,
  ): Promise<ProposalRecord> {
    return this.transition(tenantId, proposalId, 'pending', {
      status: 'applying',
      resolvedByUserId,
      updatedAt: new Date(),
    });
  }

  /**
   * Gives back a claim taken by `claimForApply` when nothing was written to
   * PTV, so the proposal is pending again.
   */
  async releaseApplyClaim(tenantId: string, proposalId: string): Promise<ProposalRecord> {
    return this.transition(tenantId, proposalId, 'applying', {
      status: 'pending',
      resolvedByUserId: null,
      updatedAt: new Date(),
    });
  }

  /**
   * Ends a claim taken by `claimForApply`: `applied` once PTV has the change
   * (with the id PTV gave a created service), `failed` when the write failed.
   */
  async finishApply(
    tenantId: string,
    proposalId: string,
    status: 'applied' | 'failed',
    resolvedByUserId: string,
    serviceId?: string,
  ): Promise<ProposalRecord> {
    const now = new Date();
    return this.transition(tenantId, proposalId, 'applying', {
      status,
      resolvedByUserId,
      resolvedAt: now,
      updatedAt: now,
      ...(serviceId ? { serviceId } : {}),
    });
  }

  /**
   * Closes an approved (exported) proposal once a person has published it
   * in PTV's own UI: it becomes `applied`, keeping who approved it, and a
   * new item gets the id PTV gave it.
   */
  async markPublished(
    tenantId: string,
    proposalId: string,
    serviceId?: string,
  ): Promise<ProposalRecord> {
    return this.transition(tenantId, proposalId, 'approved', {
      status: 'applied',
      updatedAt: new Date(),
      ...(serviceId ? { serviceId } : {}),
    });
  }

  /**
   * Updates the proposal only while it is still in `from` status, in one
   * statement, so two concurrent resolutions cannot both succeed. When
   * nothing was updated, reads the proposal to say why: not found, or
   * already moved on.
   */
  private async transition(
    tenantId: string,
    proposalId: string,
    from: ProposalStatus,
    set: Partial<typeof proposals.$inferInsert>,
  ): Promise<ProposalRecord> {
    const [row] = await withContext(this.db, { tenantId }, async (tx) =>
      tx
        .update(proposals)
        .set(set)
        .where(
          and(
            eq(proposals.tenantId, tenantId),
            eq(proposals.id, proposalId),
            eq(proposals.status, from),
          ),
        )
        .returning(),
    );
    if (row) return row as ProposalRecord;
    const current = await this.getById(tenantId, proposalId);
    throw new ProposalAlreadyResolvedError(proposalId, current.status);
  }

  /** Links a proposal to a review campaign item. */
  async setReviewItem(tenantId: string, proposalId: string, reviewItemId: string): Promise<void> {
    await withContext(this.db, { tenantId }, async (tx) =>
      tx
        .update(proposals)
        .set({ reviewItemId, updatedAt: new Date() })
        .where(and(eq(proposals.tenantId, tenantId), eq(proposals.id, proposalId))),
    );
  }

  async addComment(
    tenantId: string,
    proposalId: string,
    userId: string,
    body: string,
  ): Promise<ProposalComment> {
    await this.getById(tenantId, proposalId);
    const comment = await withContext(this.db, { tenantId }, async (tx) => {
      const [created] = await tx
        .insert(proposalComments)
        .values({ tenantId, proposalId, userId, body })
        .returning({
          id: proposalComments.id,
          userId: proposalComments.userId,
          body: proposalComments.body,
          createdAt: proposalComments.createdAt,
        });
      if (!created) return undefined;
      const [author] = await tx
        .select({ name: users.name })
        .from(users)
        .where(eq(users.id, created.userId));
      return author ? { ...created, userName: author.name } : undefined;
    });
    if (!comment) throw new Error('Comment insert did not return a row');
    return comment;
  }

  /** Oldest first, with each author's display name. */
  async listComments(tenantId: string, proposalId: string): Promise<ProposalComment[]> {
    return withContext(this.db, { tenantId }, async (tx) =>
      tx
        .select({
          id: proposalComments.id,
          userId: proposalComments.userId,
          userName: users.name,
          body: proposalComments.body,
          createdAt: proposalComments.createdAt,
        })
        .from(proposalComments)
        .innerJoin(users, eq(users.id, proposalComments.userId))
        .where(
          and(eq(proposalComments.tenantId, tenantId), eq(proposalComments.proposalId, proposalId)),
        )
        .orderBy(asc(proposalComments.createdAt)),
    );
  }

  /** Adds required reviewers; a user already on the list keeps their decision. */
  async addReviewers(
    tenantId: string,
    proposalId: string,
    userIds: string[],
    requestedByUserId: string,
  ): Promise<ProposalReviewer[]> {
    if (userIds.length > 0) {
      await withContext(this.db, { tenantId }, async (tx) => {
        await tx
          .insert(proposalReviewers)
          .values(userIds.map((userId) => ({ tenantId, proposalId, userId, requestedByUserId })))
          .onConflictDoNothing({
            target: [proposalReviewers.proposalId, proposalReviewers.userId],
          });
      });
    }
    return this.listReviewers(tenantId, proposalId);
  }

  /**
   * In request order, with each reviewer's display name. `membersOnly` keeps
   * only reviewers who are still members of the tenant (the approval gate
   * uses it, so a reviewer who left cannot block approval).
   */
  async listReviewers(
    tenantId: string,
    proposalId: string,
    options: { membersOnly?: boolean } = {},
  ): Promise<ProposalReviewer[]> {
    return withContext(this.db, { tenantId }, async (tx) =>
      tx
        .select({
          userId: proposalReviewers.userId,
          userName: users.name,
          requestedByUserId: proposalReviewers.requestedByUserId,
          decision: proposalReviewers.decision,
          comment: proposalReviewers.comment,
          requestedAt: proposalReviewers.requestedAt,
          decidedAt: proposalReviewers.decidedAt,
        })
        .from(proposalReviewers)
        .innerJoin(users, eq(users.id, proposalReviewers.userId))
        .where(
          and(
            eq(proposalReviewers.tenantId, tenantId),
            eq(proposalReviewers.proposalId, proposalId),
            options.membersOnly
              ? inArray(
                  proposalReviewers.userId,
                  tx
                    .select({ userId: memberships.userId })
                    .from(memberships)
                    .where(eq(memberships.tenantId, tenantId)),
                )
              : undefined,
          ),
        )
        .orderBy(asc(proposalReviewers.requestedAt), asc(users.name)),
    );
  }

  /** Records (or changes) a requested reviewer's sign-off. */
  async recordDecision(
    tenantId: string,
    proposalId: string,
    userId: string,
    decision: Exclude<ReviewDecision, 'pending'>,
    comment: string | null,
  ): Promise<ProposalReviewer[]> {
    const updated = await withContext(this.db, { tenantId }, async (tx) =>
      tx
        .update(proposalReviewers)
        .set({ decision, comment, decidedAt: new Date() })
        .where(
          and(
            eq(proposalReviewers.tenantId, tenantId),
            eq(proposalReviewers.proposalId, proposalId),
            eq(proposalReviewers.userId, userId),
          ),
        )
        .returning({ id: proposalReviewers.id }),
    );
    if (updated.length === 0) throw new NotARequestedReviewerError(proposalId);
    return this.listReviewers(tenantId, proposalId);
  }

  /** Pending proposals where `userId` is a requested reviewer who has not signed off yet. */
  async listAwaitingReview(tenantId: string, userId: string): Promise<ProposalRecord[]> {
    return withContext(this.db, { tenantId }, async (tx) => {
      const rows = await tx
        .select({ proposal: proposals })
        .from(proposals)
        .innerJoin(proposalReviewers, eq(proposalReviewers.proposalId, proposals.id))
        .where(
          and(
            eq(proposals.tenantId, tenantId),
            eq(proposals.status, 'pending'),
            eq(proposalReviewers.userId, userId),
            eq(proposalReviewers.decision, 'pending'),
          ),
        )
        .orderBy(desc(proposals.createdAt));
      return rows.map((row) => row.proposal as ProposalRecord);
    });
  }
}
