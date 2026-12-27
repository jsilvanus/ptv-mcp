import { jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import { proposalKindEnum, proposalStatusEnum, ptvEnvironmentEnum } from './enums.js';
import { tenants } from './tenant.js';
import { users } from './user.js';
import { reviewItems } from './reviewCampaign.js';

/**
 * Persisted proposal queue (Phase 8): Readers can queue changes; Editor+
 * users review and resolve them later. Stores the original change payload
 * and the queue-time diff for auditable review.
 */
export const proposals = pgTable('proposals', {
  id: uuid('id').primaryKey().defaultRandom(),
  tenantId: uuid('tenant_id')
    .notNull()
    .references(() => tenants.id, { onDelete: 'cascade' }),
  kind: proposalKindEnum('kind').notNull().default('service_update'),
  serviceId: text('service_id').notNull(),
  /**
   * The name shown in lists: an update's target as it is now, a create's
   * proposed name (names fi, else sv, else en). Filled at queue time from
   * entities already read, so listing never reads PTV. Null when there is
   * no name (a connection, or a proposal queued before this column existed).
   */
  targetName: text('target_name'),
  environment: ptvEnvironmentEnum('environment').notNull(),
  proposedByUserId: uuid('proposed_by_user_id')
    .notNull()
    .references(() => users.id, { onDelete: 'restrict' }),
  status: proposalStatusEnum('status').notNull().default('pending'),
  changes: jsonb('changes').notNull(),
  queuedDiff: jsonb('queued_diff').notNull(),
  correlationId: uuid('correlation_id').notNull(),
  resolvedByUserId: uuid('resolved_by_user_id').references(() => users.id, {
    onDelete: 'restrict',
  }),
  resolvedAt: timestamp('resolved_at', { withTimezone: true }),
  /** The review item this proposal came from, when made during a review campaign. */
  reviewItemId: uuid('review_item_id').references(() => reviewItems.id, {
    onDelete: 'set null',
  }),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp('updated_at', { withTimezone: true }).notNull().defaultNow(),
});
