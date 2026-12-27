import type { PtvEnvironment, ReviewCampaignSummary } from '../../api/types';
import { RowLink } from './RowLink';
import { ENVIRONMENT_LABELS, finnishDate } from './labels';

/**
 * The campaigns of one environment with their progress. Campaigns of the other
 * environment are counted in one line with a button that switches to it.
 */
export function CampaignList({
  tenantId,
  campaigns,
  environment,
  onShowEnvironment,
}: {
  tenantId: string;
  campaigns: ReviewCampaignSummary[];
  environment: PtvEnvironment;
  onShowEnvironment(environment: PtvEnvironment): void;
}) {
  const other: PtvEnvironment = environment === 'test' ? 'production' : 'test';
  const shown = campaigns.filter((c) => c.environment === environment);
  const hidden = campaigns.length - shown.length;

  if (campaigns.length === 0) {
    return <p className="muted">No review campaigns yet.</p>;
  }
  return (
    <>
      {shown.length === 0 ? (
        <p className="muted">No campaigns in {ENVIRONMENT_LABELS[environment]}.</p>
      ) : (
        <ul className="row-list proposal-rows">
          {shown.map((c) => {
            const checked = c.progress.confirmed + c.progress.changesProposed;
            const meta = [
              `${checked} of ${c.progress.total} checked`,
              c.dueDate && `due ${finnishDate(c.dueDate)}`,
              c.progress.unassigned > 0 && `${c.progress.unassigned} unassigned`,
            ]
              .filter(Boolean)
              .join(' · ');
            return (
              <li key={c.id}>
                <RowLink
                  to={`/tenants/${tenantId}/reviews/campaigns/${c.id}`}
                  title={
                    <>
                      {c.name}{' '}
                      <span className={`chip ${c.status === 'open' ? 'ok' : 'neutral'}`}>
                        {c.status === 'open' ? 'Open' : 'Closed'}
                      </span>
                    </>
                  }
                  meta={meta}
                />
              </li>
            );
          })}
        </ul>
      )}
      {hidden > 0 && (
        <p>
          <button type="button" onClick={() => onShowEnvironment(other)}>
            {hidden} more in {ENVIRONMENT_LABELS[other]}
          </button>
        </p>
      )}
    </>
  );
}
