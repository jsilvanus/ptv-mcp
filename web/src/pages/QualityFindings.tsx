import type { QualityFinding } from '../api/types';

/**
 * Automated content check results (src/quality/contentChecks.ts): errors
 * break a DVV rule, warnings are heuristics for a person to judge. Check
 * ids refer to guides/content-quality.md.
 */
export function QualityFindings({ findings }: { findings: QualityFinding[] }) {
  if (findings.length === 0) {
    return <p className="muted">Automated checks found nothing.</p>;
  }
  const sorted = [...findings].sort((a, b) =>
    a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1,
  );
  return (
    <ul className="finding-list">
      {sorted.map((finding, index) => (
        <li
          key={`${finding.checkId}-${finding.field}-${finding.language ?? ''}-${index}`}
          className="finding"
        >
          <p className="finding-head">
            <span className={`chip ${finding.severity === 'error' ? 'error' : 'warn'}`}>
              {finding.severity === 'error' ? 'Error' : 'Warning'}
            </span>
            <code>{finding.checkId}</code>
          </p>
          <p className="muted">
            {finding.field}
            {finding.language ? ` (${finding.language})` : ''}
          </p>
          <p>{finding.message}</p>
          {finding.excerpt && <p className="muted">“{finding.excerpt}”</p>}
        </li>
      ))}
    </ul>
  );
}
