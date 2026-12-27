import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { apiFetch } from '../api/client';
import type { ReviewCampaignSummary } from '../api/types';
import { roleAtLeast } from '../auth/roles';
import { useApiResource } from '../hooks/useApiResource';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useTenants } from '../tenants/TenantContext';
import { AttachProposalForm } from './reviews/AttachProposalForm';
import { RowLink } from './reviews/RowLink';
import {
  ITEM_STATUS_CHIP,
  KIND_LABELS,
  STATUS_LABELS,
  type ReviewItemDetails,
} from './reviews/labels';
import { PROPOSAL_KIND_LABELS, PROPOSAL_STATUS_LABELS } from './ptvLabels';
import { ProposalPreview } from './ProposalPreview';
import { QualityFindings } from './QualityFindings';

/** One review item: its content in PTV, the automated checks, the linked proposals, and the reviewer's actions. */
export function ReviewItemPage() {
  const { tenantId, itemId } = useParams<{ tenantId: string; itemId: string }>();
  const [searchParams] = useSearchParams();
  const fromCampaign = searchParams.get('from') === 'campaign';
  const { currentTenant } = useTenants();
  const role = currentTenant?.role;
  const canView = roleAtLeast(role, 'contributor');
  const canManage = roleAtLeast(role, 'publisher');
  const tid = canView && tenantId ? tenantId : null;

  const item = useApiResource<ReviewItemDetails>(
    tid && itemId ? `/tenants/${tid}/review-items/${itemId}` : null,
    'Could not load the review item.',
  );
  const data = item.result?.ok ? item.result.data : null;
  // The campaign's name for the back link; only read when the page was opened from a campaign.
  const campaigns = useApiResource<ReviewCampaignSummary[]>(
    tid && fromCampaign ? `/tenants/${tid}/review-campaigns` : null,
    'Could not load the campaign.',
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

  const campaignName =
    fromCampaign && data && campaigns.result?.ok
      ? campaigns.result.data.find((c) => c.id === data.campaignId)?.name
      : undefined;
  const back =
    fromCampaign && data ? (
      <Link
        className="back-link back-link-visible"
        to={`/tenants/${tid}/reviews/campaigns/${data.campaignId}`}
      >
        ← {campaignName ?? 'Campaign'}
      </Link>
    ) : (
      <Link className="back-link back-link-visible" to={`/tenants/${tid}/reviews`}>
        ← Content review
      </Link>
    );

  if (item.result === null) {
    return (
      <div className="review-page">
        {back}
        <p className="muted">Loading…</p>
      </div>
    );
  }
  if (!item.result.ok) {
    const { status, error } = item.result;
    const message =
      status === 404
        ? 'This review item was not found. The link may be wrong, or it was removed.'
        : status === 403
          ? "You don't have permission to view this review item."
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

  const d = item.result.data;
  return (
    <div className="review-page">
      {back}
      {item.result.reloadError && (
        <p className="error" role="alert">
          {item.result.reloadError}
        </p>
      )}
      <h1>{d.targetName}</h1>
      <p className="chips">
        <span className="chip neutral">
          {KIND_LABELS[d.targetKind]}
          {d.channelType ? ` (${d.channelType})` : ''}
        </span>
        <span className={`chip ${ITEM_STATUS_CHIP[d.status]}`}>{STATUS_LABELS[d.status]}</span>
      </p>
      <p>
        Reviewer: {d.assigneeName ?? <span className="muted">unassigned</span>}
        {d.reviewedByName && ` · reviewed by ${d.reviewedByName}`}
      </p>

      <section className="review-section">
        {d.current ? (
          <ProposalPreview key={d.id} entity={d.current} title="Current content in PTV" />
        ) : (
          <>
            <h2>Current content in PTV</h2>
            <p className="muted">The content can no longer be read from PTV.</p>
          </>
        )}
      </section>

      {d.quality && (
        <section className="review-section">
          <h2>Automated checks</h2>
          <QualityFindings findings={d.quality.findings} />
        </section>
      )}

      <section className="review-section">
        <h2>Proposals</h2>
        {d.proposals.length === 0 ? (
          <>
            <p className="muted">None yet. Ask your AI assistant to draft changes for this item.</p>
            <CopyItemId id={d.id} />
          </>
        ) : (
          <ul className="row-list proposal-rows">
            {d.proposals.map((p) => (
              <li key={p.id}>
                <RowLink
                  to={`/tenants/${tid}/proposals/${p.id}`}
                  title={PROPOSAL_KIND_LABELS[p.kind]}
                  meta={PROPOSAL_STATUS_LABELS[p.status]}
                />
              </li>
            ))}
          </ul>
        )}
      </section>

      <details className="tech-details review-section">
        <summary>Technical details</summary>
        <dl className="kv wrap-anywhere">
          <dt>PTV id</dt>
          <dd>{d.targetId}</dd>
          <dt>Item id</dt>
          <dd>{d.id}</dd>
        </dl>
      </details>

      <ItemActions
        key={`${d.id}-${d.status}`}
        tenantId={tid ?? ''}
        item={d}
        canManage={canManage}
        onChanged={item.reload}
      />
    </div>
  );
}

/** "Copy the item id for the assistant"; if the clipboard refuses, the id is shown as text. */
function CopyItemId({ id }: { id: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');

  async function copy(): Promise<void> {
    try {
      await navigator.clipboard.writeText(id);
      setState('copied');
    } catch {
      setState('failed');
    }
  }

  return (
    <div className="stack-form">
      <button type="button" onClick={() => void copy()}>
        Copy the item id for the assistant
      </button>
      {state === 'copied' && <p role="status">Copied.</p>}
      {state === 'failed' && (
        <p role="alert">
          Copying failed. The item id is: <code>{id}</code>
        </p>
      )}
    </div>
  );
}

/**
 * Attach, note and the decision buttons, last on the page. Keyed by the item's
 * id and status by the parent, so the note starts from the saved text again
 * after every change.
 */
function ItemActions({
  tenantId,
  item,
  canManage,
  onChanged,
}: {
  tenantId: string;
  item: ReviewItemDetails;
  canManage: boolean;
  /** Reloads the item after an action; the page stays where it is. */
  onChanged(): Promise<void>;
}) {
  const [note, setNote] = useState(item.note ?? '');
  const { busy, error, run } = useAsyncAction();
  const post = (path: string, body: object, fallback: string): Promise<boolean> =>
    run(async () => {
      await apiFetch(`/tenants/${tenantId}/review-items/${item.id}/${path}`, {
        method: 'POST',
        body: JSON.stringify(body),
      });
      await onChanged();
    }, fallback);
  const pending = item.proposals.filter((p) => p.status === 'pending').length;
  const hasProposals = item.proposals.length > 0;

  return (
    <div className="decision">
      {canManage && (
        <AttachProposalForm
          busy={busy}
          onAttach={(proposalId) =>
            post('attach', { proposalId }, 'Could not attach the proposal.')
          }
        />
      )}

      <div className="stack-form">
        <label htmlFor="review-note">Note</label>
        <textarea
          id="review-note"
          className="field-full"
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>

      <div className="action-row">
        {item.status === 'open' && (
          <>
            <button
              className="primary"
              disabled={busy || pending > 0}
              onClick={() =>
                void post(
                  'complete',
                  { decision: 'confirmed', note },
                  'Could not confirm the item.',
                )
              }
            >
              Confirm: up to date
            </button>
            {pending > 0 && (
              <span className="muted">
                Not possible yet: {pending} linked {pending === 1 ? 'proposal is' : 'proposals are'}{' '}
                still pending.
              </span>
            )}
            <button
              className="primary"
              disabled={busy || !hasProposals}
              onClick={() =>
                void post(
                  'complete',
                  { decision: 'changes_proposed', note },
                  'Could not send the item.',
                )
              }
            >
              Send changes for publishing
            </button>
            {!hasProposals && (
              <span className="muted">
                Not possible yet: no proposal is linked. Attach one above or ask your AI assistant
                to draft it.
              </span>
            )}
          </>
        )}
        {item.status !== 'open' && canManage && (
          <button
            disabled={busy}
            onClick={() => void post('reopen', { note }, 'Could not send the item back.')}
          >
            Send back to reviewer
          </button>
        )}
      </div>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
