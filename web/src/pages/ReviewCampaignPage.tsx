import { useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch } from '../api/client';
import type {
  ReviewCampaignDetails,
  ReviewCandidate,
  ReviewItemStatus,
  ReviewTargetKind,
} from '../api/types';
import { roleAtLeast } from '../auth/roles';
import { useApiResource, type ResourceOutcome } from '../hooks/useApiResource';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useTenants } from '../tenants/TenantContext';
import { ItemTable } from './reviews/ItemTable';
import { ENVIRONMENT_LABELS, KIND_LABELS, STATUS_LABELS, finnishDate } from './reviews/labels';

/**
 * One campaign: its progress and items, and for Publishers of an open
 * campaign, assigning reviewers and closing it.
 */
export function ReviewCampaignPage() {
  const { tenantId, campaignId } = useParams<{ tenantId: string; campaignId: string }>();
  const { currentTenant } = useTenants();
  const role = currentTenant?.role;
  const canView = roleAtLeast(role, 'contributor');
  const canManage = roleAtLeast(role, 'publisher');
  const tid = canView && tenantId ? tenantId : null;

  const campaign = useApiResource<ReviewCampaignDetails>(
    tid && campaignId ? `/tenants/${tid}/review-campaigns/${campaignId}` : null,
    'Could not load the campaign.',
  );
  // The reviewer candidates only change with the tenant's members.
  const candidates = useApiResource<ReviewCandidate[]>(
    tid ? `/tenants/${tid}/review-candidates` : null,
    'Could not load the reviewers.',
  );

  if (!canView) {
    return (
      <div className="review-page">
        <h1>Content review</h1>
        <p className="error" role="alert">
          You need at least the Ehdottaja (Contributor) role.
        </p>
      </div>
    );
  }

  const back = (
    <Link className="back-link back-link-visible" to={`/tenants/${tid}/reviews`}>
      ← Content review
    </Link>
  );

  if (campaign.result === null) {
    return (
      <div className="review-page">
        {back}
        <p className="muted">Loading…</p>
      </div>
    );
  }
  if (!campaign.result.ok) {
    const { status, error } = campaign.result;
    const message =
      status === 404
        ? 'This campaign was not found. The link may be wrong, or it was removed.'
        : status === 403
          ? "You don't have permission to view this campaign."
          : error;
    return (
      <div className="review-page">
        {back}
        <p className="error" role="alert">
          {message}
        </p>
      </div>
    );
  }

  const data = campaign.result.data;
  return (
    <div className="review-page">
      {back}
      {campaign.result.reloadError && (
        <p className="error" role="alert">
          {campaign.result.reloadError}
        </p>
      )}
      <h1>{data.name}</h1>
      <p className="chips">
        <span className="chip neutral">{ENVIRONMENT_LABELS[data.environment]}</span>
        <span className={`chip ${data.status === 'open' ? 'ok' : 'neutral'}`}>
          {data.status === 'open' ? 'Open' : 'Closed'}
        </span>
      </p>
      <p>
        {data.progress.total} items: {data.progress.open} to check, {data.progress.confirmed}{' '}
        confirmed, {data.progress.changesProposed} with changes proposed, {data.progress.unassigned}{' '}
        unassigned
        <br />
        {data.dueDate && `Due ${finnishDate(data.dueDate)} · `}started by{' '}
        {data.createdByName ?? data.createdByUserId}
      </p>

      <CampaignBody
        key={`${tid}|${data.id}`}
        tenantId={tid ?? ''}
        campaign={data}
        candidates={candidates.result}
        canManage={canManage}
        onChanged={campaign.reload}
      />
    </div>
  );
}

/** The filters, the assign box and the items. Keyed by campaign, so a new campaign starts with no selection. */
function CampaignBody({
  tenantId,
  campaign,
  candidates,
  canManage,
  onChanged,
}: {
  tenantId: string;
  campaign: ReviewCampaignDetails;
  candidates: ResourceOutcome<ReviewCandidate[]> | null;
  canManage: boolean;
  /** Reloads the campaign after an action; the page stays where it is. */
  onChanged(): Promise<void>;
}) {
  const [status, setStatus] = useState<ReviewItemStatus | ''>('');
  const [kind, setKind] = useState<ReviewTargetKind | ''>('');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [reviewer, setReviewer] = useState('');
  const { busy, error, run } = useAsyncAction();
  const open = campaign.status === 'open';

  const items = useMemo(
    () =>
      campaign.items.filter(
        (item) => (!status || item.status === status) && (!kind || item.targetKind === kind),
      ),
    [campaign.items, status, kind],
  );

  function toggle(id: string): void {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function assign(body: object): void {
    void run(async () => {
      await apiFetch(`/tenants/${tenantId}/review-campaigns/${campaign.id}/assign`, {
        method: 'POST',
        body: JSON.stringify({ reviewer, ...body }),
      });
      setSelected(new Set());
      await onChanged();
    }, 'Could not assign the items.');
  }

  function close(): void {
    if (!window.confirm(`Close "${campaign.name}"? Its items stay as the record.`)) return;
    void run(async () => {
      await apiFetch(`/tenants/${tenantId}/review-campaigns/${campaign.id}/close`, {
        method: 'POST',
        body: JSON.stringify({}),
      });
      await onChanged();
    }, 'Could not close the campaign.');
  }

  return (
    <>
      {canManage && open && (
        <section className="review-section stack-form review-assign">
          <h2>Assign reviewers</h2>
          <label htmlFor="assign-reviewer">Reviewer</label>
          <select
            id="assign-reviewer"
            value={reviewer}
            onChange={(e) => setReviewer(e.target.value)}
          >
            <option value="">Choose a reviewer…</option>
            {(candidates?.ok ? candidates.data : []).map((c) => (
              <option key={c.userId} value={c.userId}>
                {c.name} &lt;{c.email}&gt;
              </option>
            ))}
          </select>
          {candidates && !candidates.ok && (
            <p className="error" role="alert">
              {candidates.error}
            </p>
          )}
          <button
            className="primary"
            disabled={busy || !reviewer || selected.size === 0}
            onClick={() => assign({ itemIds: [...selected] })}
          >
            Assign selected ({selected.size})
          </button>
          {(['service', 'channel', 'organisation'] as ReviewTargetKind[]).map((k) => (
            <button key={k} disabled={busy || !reviewer} onClick={() => assign({ targetKind: k })}>
              Assign unassigned {KIND_LABELS[k].toLowerCase()}s
            </button>
          ))}
        </section>
      )}

      <section className="review-section">
        <h2>Items</h2>
        <div className="review-filters">
          <div className="stack-form">
            <label htmlFor="item-status">Status</label>
            <select
              id="item-status"
              value={status}
              onChange={(e) => setStatus(e.target.value as ReviewItemStatus | '')}
            >
              <option value="">All</option>
              {(Object.keys(STATUS_LABELS) as ReviewItemStatus[]).map((s) => (
                <option key={s} value={s}>
                  {STATUS_LABELS[s]}
                </option>
              ))}
            </select>
          </div>
          <div className="stack-form">
            <label htmlFor="item-kind">Kind</label>
            <select
              id="item-kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as ReviewTargetKind | '')}
            >
              <option value="">All</option>
              {(Object.keys(KIND_LABELS) as ReviewTargetKind[]).map((k) => (
                <option key={k} value={k}>
                  {KIND_LABELS[k]}
                </option>
              ))}
            </select>
          </div>
        </div>

        {items.length === 0 ? (
          <p className="muted">No items match these filters.</p>
        ) : (
          <ItemTable
            tenantId={tenantId}
            items={items}
            {...(canManage && open ? { selectable: { selected, toggle } } : {})}
          />
        )}
      </section>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {canManage && open && (
        <div className="action-row review-danger">
          <button className="danger" disabled={busy} onClick={close}>
            Close campaign
          </button>
        </div>
      )}
    </>
  );
}
