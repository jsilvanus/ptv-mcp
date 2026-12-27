import { useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch, ApiError } from '../api/client';
import type { AuditEntry, ServiceDiffEntry } from '../api/types';
import { DiffView } from './DiffView';
import { formatDateTime } from './formatDate';

function hasDiff(
  entry: AuditEntry,
): entry is AuditEntry & { afterState: { diff: ServiceDiffEntry[] } } {
  return (
    entry.action === 'ProposeServiceChange' &&
    typeof entry.afterState === 'object' &&
    entry.afterState !== null &&
    Array.isArray((entry.afterState as { diff?: unknown }).diff)
  );
}

/** The result as the server writes it: Success and Failed have a colour, the rest are neutral. */
function resultChipClass(result: string): string {
  const value = result.toLowerCase();
  if (value === 'success') return 'ok';
  if (value === 'failed') return 'error';
  return 'neutral';
}

/** "Service #id · v11 / production"; parts the entry does not have are left out. */
function subjectLine(entry: AuditEntry): string {
  const resource = entry.resourceId
    ? `${entry.resourceType} #${entry.resourceId}`
    : entry.resourceType;
  const adapter = [entry.apiVersion, entry.environment].filter(Boolean).join(' / ');
  return [resource, adapter].filter(Boolean).join(' · ');
}

type AuditResult = {
  key: string;
  entries: AuditEntry[];
  error: string | null;
  forbidden: boolean;
};

const WIDE_QUERY = '(min-width: 900px)';

/** True on computers, where the filter is always open. */
function useIsWide(): boolean {
  const [wide, setWide] = useState(() => window.matchMedia?.(WIDE_QUERY).matches ?? false);
  useEffect(() => {
    const media = window.matchMedia?.(WIDE_QUERY);
    if (!media) return;
    const onChange = (): void => setWide(media.matches);
    media.addEventListener('change', onChange);
    return () => media.removeEventListener('change', onChange);
  }, []);
  return wide;
}

/** Keyed by tenant, so the previous tenant's entries are never shown. */
export function AuditLogPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  return <AuditLogView key={tenantId} tenantId={tenantId} />;
}

function AuditLogView({ tenantId }: { tenantId: string | undefined }) {
  const [resourceType, setResourceType] = useState('');
  const [correlationId, setCorrelationId] = useState('');
  // The inputs above are drafts; the log is fetched for these, set on submit.
  const [filters, setFilters] = useState({ resourceType: '', correlationId: '' });
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const isWide = useIsWide();

  const params = new URLSearchParams();
  if (filters.resourceType) params.set('resourceType', filters.resourceType);
  if (filters.correlationId) params.set('correlationId', filters.correlationId);
  const query = params.toString();
  const requestKey = `${tenantId ?? ''}|${query}`;

  // A result counts only for the tenant and filter it was asked for.
  const [result, setResult] = useState<AuditResult | null>(null);
  const current = result?.key === requestKey ? result : null;
  const loading = current === null;

  useEffect(() => {
    if (!tenantId) return;
    let stale = false;
    apiFetch<AuditEntry[]>(`/tenants/${tenantId}/audit-entries${query ? `?${query}` : ''}`)
      .then((entries) => {
        if (!stale) setResult({ key: requestKey, entries, error: null, forbidden: false });
      })
      .catch((err: unknown) => {
        if (stale) return;
        const forbidden = err instanceof ApiError && err.status === 403;
        setResult({
          key: requestKey,
          entries: [],
          error: forbidden ? null : 'Could not load the audit log.',
          forbidden,
        });
      });
    return () => {
      stale = true;
    };
  }, [tenantId, query, requestKey]);

  function handleFilter(event: FormEvent): void {
    event.preventDefault();
    setExpandedId(null);
    setFilters({ resourceType, correlationId });
  }

  const entries = current?.entries ?? [];
  const error = current?.error ?? null;
  const forbidden = current?.forbidden ?? false;

  const backLink = (
    <Link className="back-link" to="/more">
      ← More
    </Link>
  );

  if (forbidden) {
    return (
      <div>
        {backLink}
        <h1>Audit log</h1>
        <p className="error" role="alert">
          You don't have permission to view this tenant's audit log.
        </p>
      </div>
    );
  }

  return (
    <div>
      {backLink}
      <h1>Audit log</h1>

      <details className="details-card filter-details" open={isWide}>
        <summary>Filter</summary>
        <form className="filter-form" onSubmit={handleFilter}>
          <div className="field">
            <label htmlFor="audit-resource-type">Resource type (e.g. Service)</label>
            <input
              id="audit-resource-type"
              value={resourceType}
              onChange={(e) => setResourceType(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="audit-correlation-id">Correlation id</label>
            <input
              id="audit-correlation-id"
              value={correlationId}
              onChange={(e) => setCorrelationId(e.target.value)}
            />
          </div>
          <button type="submit">Filter</button>
        </form>
      </details>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {loading ? (
        <p className="muted">Loading…</p>
      ) : entries.length === 0 ? (
        <p className="muted">No audit entries match this filter.</p>
      ) : (
        <ul className="record-list record-list--audit wrap-anywhere">
          {entries.map((entry) => {
            const diff = hasDiff(entry) ? entry.afterState.diff : null;
            const expanded = expandedId === entry.id;
            return (
              <li key={entry.id}>
                <div className="record-head">
                  <strong className="record-title">{entry.action}</strong>
                  <span className={`chip ${resultChipClass(entry.result)}`}>{entry.result}</span>
                </div>
                <p className="record-subject">{subjectLine(entry)}</p>
                <time className="muted" dateTime={entry.createdAt}>
                  {formatDateTime(entry.createdAt)}
                </time>
                {diff && (
                  <button
                    type="button"
                    aria-expanded={expanded}
                    aria-label={`${expanded ? 'Hide' : 'View'} diff for ${entry.action}, ${formatDateTime(entry.createdAt)}`}
                    onClick={() => setExpandedId(expanded ? null : entry.id)}
                  >
                    {expanded ? 'Hide diff' : 'View diff'}
                  </button>
                )}
                {diff && expanded && (
                  <div className="record-diff">
                    <DiffView diff={diff} />
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
