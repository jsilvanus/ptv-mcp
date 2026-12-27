import { useEffect, useRef, useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { ApiError, apiFetch, errorMessage } from '../api/client';
import type {
  ProposalDetails,
  ProposalResolveAction,
  ProposalStatus,
  ProposalSummary,
} from '../api/types';
import { useTenants } from '../tenants/TenantContext';
import { AssistantReferences } from './AssistantReferences';
import { DiffView } from './DiffView';
import { ProposalComments } from './ProposalComments';
import { ProposalReviewers } from './ProposalReviewers';
import { ProposalPreview } from './ProposalPreview';
import { ManualPublishPanel } from './ManualPublishPanel';
import { QualityFindings } from './QualityFindings';
import { PROPOSAL_KIND_LABELS } from './ptvLabels';
import { proposalTitle } from './proposalTitle';
import { roleAtLeast } from '../auth/roles';

const STATUSES: ProposalStatus[] = [
  'pending',
  'applying',
  'approved',
  'rejected',
  'applied',
  'failed',
];
/** Filter value for pending proposals waiting for the user's own sign-off. */
const WAITING_FOR_ME = 'waiting';
type StatusFilter = ProposalStatus | typeof WAITING_FOR_ME;

/** Unknown or missing filter values fall back to pending. */
function parseFilter(value: string | null): StatusFilter {
  if (value === WAITING_FOR_ME || (value !== null && (STATUSES as string[]).includes(value))) {
    return value as StatusFilter;
  }
  return 'pending';
}

/** What people see for each status; the API still gets the lowercase value. */
const STATUS_LABELS: Record<ProposalStatus, string> = {
  pending: 'Pending',
  applying: 'Applying',
  approved: 'Approved',
  rejected: 'Rejected',
  applied: 'Applied',
  failed: 'Failed',
};
const WAITING_LABEL = 'Waiting for my review';

const STATUS_CHIP: Record<ProposalStatus, string> = {
  pending: 'warn',
  applying: 'neutral',
  approved: 'ok',
  applied: 'ok',
  rejected: 'error',
  failed: 'error',
};

type ListResult = { items: ProposalSummary[] } | { error: string } | { forbidden: true };
/** One fetch of a proposal: its data, or why it could not be read. */
interface DetailResult {
  data?: ProposalDetails;
  error?: string;
  notFound?: boolean;
  forbidden?: boolean;
}
type DetailState = DetailResult & { id: string };

async function fetchList(tenantId: string, status: StatusFilter): Promise<ListResult> {
  try {
    const items = await apiFetch<ProposalSummary[]>(
      status === WAITING_FOR_ME
        ? `/tenants/${tenantId}/proposals?waitingForMe=true`
        : `/tenants/${tenantId}/proposals?status=${status}`,
    );
    return { items };
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) return { forbidden: true };
    return { error: errorMessage(err, 'Could not load proposal queue.') };
  }
}

async function fetchDetail(tenantId: string, proposalId: string): Promise<DetailResult> {
  try {
    const data = await apiFetch<ProposalDetails>(`/tenants/${tenantId}/proposals/${proposalId}`);
    return { data };
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) return { forbidden: true };
    if (err instanceof ApiError && err.status === 404) {
      return {
        error: 'This proposal was not found. The link may be wrong, or it was removed.',
        notFound: true,
      };
    }
    return { error: errorMessage(err, 'Could not load proposal details.') };
  }
}

/**
 * The queue. The list and the open proposal are separate: the list comes
 * from `?status=`, the open proposal from the URL's `:proposalId`. Opening
 * a proposal never refetches the list. Responses for a proposal that is no
 * longer in the URL are dropped, so details and decision buttons always
 * belong to the id in the address bar.
 */
export function ProposalQueuePage() {
  const { tenantId, proposalId } = useParams<{ tenantId: string; proposalId?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const status = parseFilter(searchParams.get('status'));
  const { currentTenant } = useTenants();
  // Contributors view proposals; resolving needs Approver, applying Publisher.
  const canReview = roleAtLeast(currentTenant?.role, 'contributor');
  const canResolve = roleAtLeast(currentTenant?.role, 'approver');
  const canApply = roleAtLeast(currentTenant?.role, 'publisher');

  const [list, setList] = useState<{ key: string; result: ListResult } | null>(null);
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [resolving, setResolving] = useState<ProposalResolveAction | null>(null);
  const [resolveError, setResolveError] = useState<{ id: string; message: string } | null>(null);
  const activeIdRef = useRef(proposalId);

  useEffect(() => {
    activeIdRef.current = proposalId;
  }, [proposalId]);

  const listKey = `${tenantId ?? ''}|${status}`;
  const listResult = list?.key === listKey ? list.result : null;

  useEffect(() => {
    if (!tenantId || !canReview) return;
    let stale = false;
    void fetchList(tenantId, status).then((result) => {
      if (!stale) setList({ key: `${tenantId}|${status}`, result });
    });
    return () => {
      stale = true;
    };
  }, [tenantId, status, canReview]);

  useEffect(() => {
    if (!tenantId || !proposalId || !canReview) return;
    let stale = false;
    void fetchDetail(tenantId, proposalId).then((result) => {
      if (!stale) setDetail({ id: proposalId, ...result });
    });
    return () => {
      stale = true;
    };
  }, [tenantId, proposalId, canReview]);

  const shown = detail && detail.id === proposalId ? detail : null;

  async function refreshList(): Promise<void> {
    if (!tenantId) return;
    const result = await fetchList(tenantId, status);
    setList({ key: `${tenantId}|${status}`, result });
  }

  async function reloadDetail(): Promise<void> {
    const id = proposalId;
    if (!tenantId || !id) return;
    const result = await fetchDetail(tenantId, id);
    if (activeIdRef.current !== id) return;
    // A failed reload keeps the data on screen and shows the error above it.
    setDetail((prev) => ({
      ...result,
      id,
      data: result.data ?? (prev?.id === id ? prev.data : undefined),
    }));
  }

  async function resolve(action: ProposalResolveAction): Promise<void> {
    const id = proposalId;
    if (!tenantId || !id) return;
    setResolving(action);
    setResolveError(null);
    try {
      const updated = await apiFetch<ProposalDetails>(
        `/tenants/${tenantId}/proposals/${id}/resolve`,
        {
          method: 'POST',
          body: JSON.stringify({ action }),
        },
      );
      if (activeIdRef.current === id) setDetail({ id, data: updated });
    } catch (err) {
      if (activeIdRef.current === id) {
        setResolveError({ id, message: errorMessage(err, 'Could not resolve proposal.') });
      }
    } finally {
      setResolving(null);
    }
    await refreshList();
  }

  if (!canReview) {
    return (
      <div>
        <h1>Proposal queue</h1>
        <p className="error">
          You need at least the Ehdottaja (Contributor) role to review proposals.
        </p>
      </div>
    );
  }

  const listForbidden = listResult !== null && 'forbidden' in listResult;
  const detailForbidden = shown?.forbidden === true;

  return (
    <div className={`proposal-page ${proposalId ? 'is-detail' : 'is-list'}`}>
      <h1 className="queue-heading">Proposal queue</h1>

      {listForbidden || detailForbidden ? (
        <p className="error">You don't have permission to review this tenant's proposals.</p>
      ) : (
        <div className="split-view">
          <section className="card proposal-list">
            <label htmlFor="proposal-status">Status filter</label>
            <br />
            <select
              id="proposal-status"
              value={status}
              onChange={(e) => setSearchParams({ status: e.target.value })}
            >
              <option value={WAITING_FOR_ME}>{WAITING_LABEL}</option>
              {STATUSES.map((value) => (
                <option key={value} value={value}>
                  {STATUS_LABELS[value]}
                </option>
              ))}
            </select>

            <h2>Proposals</h2>
            {listResult === null ? (
              <p className="muted">Loading…</p>
            ) : 'error' in listResult ? (
              <p className="error">{listResult.error}</p>
            ) : listResult.items.length === 0 ? (
              <p className="muted">
                {status === WAITING_FOR_ME
                  ? 'Nothing is waiting for your review.'
                  : `No proposals with status "${STATUS_LABELS[status as ProposalStatus]}".`}
              </p>
            ) : (
              <ul className="row-list proposal-rows">
                {listResult.items.map((proposal) => (
                  <li key={proposal.id}>
                    <Link
                      className="proposal-row"
                      to={{
                        pathname: `/tenants/${tenantId}/proposals/${proposal.id}`,
                        search: `?status=${status}`,
                      }}
                      aria-current={proposal.id === proposalId ? 'page' : undefined}
                    >
                      <span className="proposal-row-text">
                        <span className="proposal-row-title">{proposalTitle(proposal)}</span>
                        <span className="muted">
                          {PROPOSAL_KIND_LABELS[proposal.kind]} · proposed{' '}
                          {new Date(proposal.createdAt).toLocaleDateString('fi-FI')}
                          {proposal.environment === 'test' ? ' · Test' : ''}
                        </span>
                      </span>
                      <svg
                        className="row-chevron"
                        aria-hidden="true"
                        width="16"
                        height="16"
                        viewBox="0 0 24 24"
                      >
                        <path
                          d="M9 6l6 6-6 6"
                          fill="none"
                          stroke="currentColor"
                          strokeWidth="2"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="card proposal-detail">
            {!proposalId ? (
              <p className="muted">Select a proposal to review.</p>
            ) : (
              <ProposalDetailPane
                tenantId={tenantId ?? ''}
                proposalId={proposalId}
                status={status}
                shown={shown}
                canResolve={canResolve}
                canApply={canApply}
                resolving={resolving}
                resolveError={resolveError?.id === proposalId ? resolveError.message : null}
                onResolve={(action) => void resolve(action)}
                onReload={() => reloadDetail()}
                onManualConfirmed={(updated) => {
                  if (activeIdRef.current === proposalId) {
                    setDetail({ id: proposalId, data: updated });
                  }
                  void refreshList();
                }}
              />
            )}
          </section>
        </div>
      )}
      {tenantId && !listForbidden && !detailForbidden && (
        <div className="queue-assistant">
          <AssistantReferences key={tenantId} tenantId={tenantId} />
        </div>
      )}
    </div>
  );
}

function ProposalDetailPane({
  tenantId,
  proposalId,
  status,
  shown,
  canResolve,
  canApply,
  resolving,
  resolveError,
  onResolve,
  onReload,
  onManualConfirmed,
}: {
  tenantId: string;
  proposalId: string;
  status: StatusFilter;
  shown: DetailState | null;
  canResolve: boolean;
  canApply: boolean;
  resolving: ProposalResolveAction | null;
  resolveError: string | null;
  onResolve: (action: ProposalResolveAction) => void;
  onReload: () => Promise<void>;
  onManualConfirmed: (updated: ProposalDetails) => void;
}) {
  const back = (
    <Link className="back-link" to={`/tenants/${tenantId}/proposals?status=${status}`}>
      ← Proposals
    </Link>
  );

  // Error states always show the way back, also on desktop.
  const backAlways = (
    <Link
      className="back-link back-link-visible"
      to={`/tenants/${tenantId}/proposals?status=${status}`}
    >
      ← Proposals
    </Link>
  );

  if (!shown) {
    return (
      <>
        {back}
        <p className="muted">Loading details…</p>
      </>
    );
  }
  if (shown.forbidden) {
    return (
      <>
        {backAlways}
        <p className="error">You don't have permission to view this proposal.</p>
      </>
    );
  }
  const d = shown.data;
  if (!d) {
    return (
      <>
        {backAlways}
        <p className="error" role="alert">
          {shown.error ?? 'Could not load proposal details.'}
        </p>
      </>
    );
  }
  const canDecide = d.status === 'pending' && canResolve;
  const busy = resolving !== null;

  return (
    <>
      {back}
      <h2 className="proposal-title">{proposalTitle(d)}</h2>
      <p className="chips">
        <span className="chip neutral">{PROPOSAL_KIND_LABELS[d.kind]}</span>
        <span className={`chip ${STATUS_CHIP[d.status]}`}>{STATUS_LABELS[d.status]}</span>
        <span className="chip neutral">{d.environment === 'test' ? 'Test' : 'Production'}</span>
      </p>
      {shown.error && (
        <p className="error" role="alert">
          {shown.error}
        </p>
      )}

      <details className="tech-details">
        <summary>Technical details</summary>
        <dl className="kv wrap-anywhere">
          <dt>PTV id</dt>
          <dd>{d.serviceId || '(not created yet)'}</dd>
          <dt>Correlation id</dt>
          <dd>{d.correlationId}</dd>
          {d.reviewItemId && (
            <>
              <dt>Review item id</dt>
              <dd>{d.reviewItemId}</dd>
            </>
          )}
        </dl>
      </details>

      {d.status === 'approved' && d.manualPublish && (
        <ManualPublishPanel
          key={d.id}
          tenantId={tenantId}
          proposalId={d.id}
          sheet={d.manualPublish}
          publishedInPtv={d.publishedInPtv}
          canConfirm={canResolve}
          onConfirmed={onManualConfirmed}
        />
      )}

      <h3>{d.diff.length === 1 ? '1 change' : `${d.diff.length} changes`}</h3>
      <DiffView diff={d.diff} />

      {d.proposed && d.kind !== 'connection_update' && (
        <ProposalPreview key={d.id} entity={d.proposed} />
      )}

      {d.quality && (
        <section>
          <h3>Automated checks</h3>
          <QualityFindings findings={d.quality.findings} />
        </section>
      )}

      <ProposalReviewers
        key={d.id}
        tenantId={tenantId}
        proposal={d}
        canResolve={canResolve}
        onChanged={onReload}
      />

      <ProposalComments
        key={d.id}
        tenantId={tenantId}
        proposalId={d.id}
        comments={d.comments ?? []}
        onAdded={onReload}
      />

      {canDecide && (
        <section className="decision" aria-labelledby={`decision-${proposalId}`}>
          <h3 id={`decision-${proposalId}`}>Your decision</h3>
          <div className="action-row">
            {canApply && (
              <button
                className="primary"
                disabled={busy}
                onClick={() => onResolve('approve_and_apply')}
              >
                {resolving === 'approve_and_apply' ? 'Resolving…' : 'Approve + apply'}
              </button>
            )}
            <button
              className={canApply ? undefined : 'primary'}
              disabled={busy}
              onClick={() => onResolve('approve_and_export')}
            >
              {resolving === 'approve_and_export' ? 'Resolving…' : 'Approve + export'}
            </button>
            <button className="danger" disabled={busy} onClick={() => onResolve('reject')}>
              {resolving === 'reject' ? 'Resolving…' : 'Reject'}
            </button>
          </div>
          {resolveError && (
            <p className="error" role="alert">
              {resolveError}
            </p>
          )}
        </section>
      )}
    </>
  );
}
