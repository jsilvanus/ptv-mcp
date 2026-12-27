import type { ChangeReadiness, MembershipRole, MyTasks, PtvEnvironment } from '../api/types';
import { roleAtLeast } from '../auth/roles';
import { RowLink } from './reviews/RowLink';
import { ENVIRONMENT_LABELS, KIND_LABELS, checkSummary } from './reviews/labels';
import { PROPOSAL_KIND_LABELS } from './ptvLabels';
import { proposalTitle } from './proposalTitle';

const READINESS_LABELS: Record<ChangeReadiness, string> = {
  ready_to_resolve: 'Ready to approve or reject',
  waiting_for_reviewers: 'Waiting for required reviewers',
  needs_another_resolver: 'Your own: another member resolves it (four-eyes)',
  approved_for_manual_publish: "Approved + exported: publish in PTV's own UI",
};

/** What the server's my-tasks answer holds for this page, with its environment. */
export interface TasksOutcome {
  ok: boolean;
  error?: string;
  tasks?: MyTasks;
}

/**
 * "Waiting for you" and "Changes to handle", from the same inbox the MCP's
 * ptv_my_tasks uses (src/mcp/myTasks.ts). The server filters changesToHandle
 * by environment only; review items and sign-offs are filtered here, by
 * their campaign's or their own environment. Rows that the environment hides
 * are counted in one line with a button that switches to it.
 */
export function MyTasksPanel({
  tenantId,
  role,
  environment,
  outcome,
  campaignEnvironment,
  onShowEnvironment,
}: {
  tenantId: string;
  role: MembershipRole | undefined;
  environment: PtvEnvironment;
  outcome: TasksOutcome | null;
  /** Campaign id → environment. A campaign missing here is shown in every environment. */
  campaignEnvironment: Map<string, PtvEnvironment>;
  onShowEnvironment(environment: PtvEnvironment): void;
}) {
  const other: PtvEnvironment = environment === 'test' ? 'production' : 'test';
  const base = `/tenants/${tenantId}`;

  if (outcome === null) {
    return <p className="muted">Loading your tasks…</p>;
  }
  if (!outcome.ok || !outcome.tasks) {
    return (
      <p className="error" role="alert">
        {outcome.error ?? 'Could not load your tasks.'}
      </p>
    );
  }
  const tasks = outcome.tasks;
  const itemEnv = (campaignId: string): PtvEnvironment | undefined =>
    campaignEnvironment.get(campaignId);
  const shownItems = tasks.reviewItems.filter(
    (i) => (itemEnv(i.campaignId) ?? environment) === environment,
  );
  const hiddenItems = tasks.reviewItems.length - shownItems.length;
  const shownSignOff = tasks.proposalsAwaitingMySignOff.filter(
    (p) => p.environment === environment,
  );
  const hiddenSignOff = tasks.proposalsAwaitingMySignOff.length - shownSignOff.length;
  const hiddenWaiting = hiddenItems + hiddenSignOff;
  const signOffIds = new Set(tasks.proposalsAwaitingMySignOff.map((p) => p.id));
  const changes = tasks.changesToHandle.filter((c) => !signOffIds.has(c.id));
  const waitingCount = shownItems.length + shownSignOff.length;

  return (
    <>
      {outcome.error && (
        <p className="error" role="alert">
          {outcome.error}
        </p>
      )}
      <section className="review-section">
        <h2>Waiting for you</h2>
        {waitingCount === 0 ? (
          <p className="muted">Nothing is waiting for you.</p>
        ) : (
          <ul className="row-list proposal-rows">
            {shownItems.map((item) => (
              <li key={`item-${item.id}`}>
                <RowLink
                  to={`${base}/reviews/items/${item.id}`}
                  title={item.targetName}
                  meta={`${KIND_LABELS[item.targetKind]} · ${checkSummary(item.findings)}`}
                />
              </li>
            ))}
            {shownSignOff.map((p) => (
              <li key={`sign-${p.id}`}>
                <RowLink
                  to={`${base}/proposals/${p.id}`}
                  title={proposalTitle(p)}
                  meta={`${PROPOSAL_KIND_LABELS[p.kind]} · needs your sign-off`}
                />
              </li>
            ))}
          </ul>
        )}
        {hiddenWaiting > 0 && (
          <p>
            <button type="button" onClick={() => onShowEnvironment(other)}>
              {hiddenWaiting} more in {ENVIRONMENT_LABELS[other]}
            </button>
          </p>
        )}
      </section>

      {roleAtLeast(role, 'approver') && (
        <section className="review-section">
          <h2>Changes to handle</h2>
          {changes.length === 0 ? (
            <p className="muted">No suggested changes are waiting.</p>
          ) : (
            <ul className="row-list proposal-rows">
              {changes.map((change) => (
                <li key={change.id}>
                  <RowLink
                    to={`${base}/proposals/${change.id}`}
                    title={proposalTitle(change)}
                    meta={[
                      PROPOSAL_KIND_LABELS[change.kind],
                      READINESS_LABELS[change.readiness],
                      change.reviewers.length > 0 &&
                        change.reviewers.map((r) => `${r.userName}: ${r.decision}`).join(', '),
                      change.reviewItemId && 'from a review',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </>
  );
}
