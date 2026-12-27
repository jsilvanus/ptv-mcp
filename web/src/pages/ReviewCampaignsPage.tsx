import { useCallback, useMemo } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import type { MyTasks, PtvEnvironment, ReviewCampaignSummary } from '../api/types';
import { roleAtLeast } from '../auth/roles';
import { useApiResource } from '../hooks/useApiResource';
import { useTenants } from '../tenants/TenantContext';
import { AssistantReferences } from './AssistantReferences';
import { ContentExportPanel } from './ContentExportPanel';
import { MyTasksPanel } from './MyTasksPanel';
import { CampaignList } from './reviews/CampaignList';
import { ENVIRONMENT_LABELS } from './reviews/labels';
import { StartCampaignForm } from './reviews/StartCampaignForm';

/** `?environment=` as the page uses it; anything but "test" is production. */
function parseEnvironment(value: string | null): PtvEnvironment {
  return value === 'test' ? 'test' : 'production';
}

const ENVIRONMENTS: PtvEnvironment[] = ['production', 'test'];
const NO_CAMPAIGNS: ReviewCampaignSummary[] = [];

/**
 * The content review overview (docs/review-campaigns-plan.md): what is
 * waiting for the user, the changes to handle, and the campaigns, for one
 * environment. Campaigns and the task inbox load separately, so one failing
 * never hides the other.
 */
export function ReviewCampaignsPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { currentTenant } = useTenants();
  const role = currentTenant?.role;
  const canView = roleAtLeast(role, 'contributor');
  const canManage = roleAtLeast(role, 'publisher');
  const environment = parseEnvironment(searchParams.get('environment'));
  const tid = canView && tenantId ? tenantId : null;

  const tasks = useApiResource<MyTasks>(
    tid ? `/tenants/${tid}/my-tasks?environment=${environment}` : null,
    'Could not load your tasks.',
  );
  const campaigns = useApiResource<ReviewCampaignSummary[]>(
    tid ? `/tenants/${tid}/review-campaigns` : null,
    'Could not load the campaigns.',
  );

  const campaignList = campaigns.result?.ok ? campaigns.result.data : NO_CAMPAIGNS;
  const campaignEnvironment = useMemo(
    () => new Map(campaignList.map((c) => [c.id, c.environment])),
    [campaignList],
  );

  const reload = useCallback(async () => {
    await Promise.all([tasks.reload(), campaigns.reload()]);
  }, [tasks, campaigns]);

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
  if (!tid) {
    return null;
  }

  function showEnvironment(next: PtvEnvironment): void {
    setSearchParams({ environment: next });
  }

  return (
    <div className="review-page">
      <h1>Content review</h1>

      <div className="review-toolbar">
        <div className="segmented" role="group" aria-label="Environment">
          {ENVIRONMENTS.map((env) => (
            <button
              key={env}
              type="button"
              aria-pressed={env === environment}
              onClick={() => showEnvironment(env)}
            >
              {ENVIRONMENT_LABELS[env]}
            </button>
          ))}
        </div>
        <button type="button" onClick={() => void reload()}>
          Refresh
        </button>
      </div>

      <MyTasksPanel
        tenantId={tid}
        role={role}
        environment={environment}
        outcome={
          tasks.result === null
            ? null
            : tasks.result.ok
              ? {
                  ok: true,
                  tasks: tasks.result.data,
                  error: tasks.result.reloadError,
                }
              : { ok: false, error: tasks.result.error }
        }
        campaignEnvironment={campaignEnvironment}
        onShowEnvironment={showEnvironment}
      />

      <section className="review-section">
        <h2>Campaigns</h2>
        {campaigns.result === null ? (
          <p className="muted">Loading campaigns…</p>
        ) : campaigns.result.ok ? (
          <>
            {campaigns.result.reloadError && (
              <p className="error" role="alert">
                {campaigns.result.reloadError}
              </p>
            )}
            <CampaignList
              tenantId={tid}
              campaigns={campaignList}
              environment={environment}
              onShowEnvironment={showEnvironment}
            />
          </>
        ) : (
          <p className="error" role="alert">
            {campaigns.result.error}
          </p>
        )}
      </section>

      {canManage && (
        <details className="review-disclosure">
          <summary>Start a campaign</summary>
          <StartCampaignForm
            tenantId={tid}
            onStarted={async (campaignId) => {
              navigate(`/tenants/${tid}/reviews/campaigns/${campaignId}`);
            }}
          />
        </details>
      )}

      <details className="review-disclosure">
        <summary>Content report (Excel)</summary>
        <ContentExportPanel tenantId={tid} />
      </details>

      <AssistantReferences key={tid} tenantId={tid} />
    </div>
  );
}
