import { useState } from 'react';
import { apiFetch, errorMessage } from '../api/client';
import type { ReviewCandidate } from '../api/types';

/**
 * The names behind the references the signed-in user's AI assistant uses
 * (docs/mcp-personal-data.md). Loaded only when first opened.
 */
export function AssistantReferences({ tenantId }: { tenantId: string }) {
  const [candidates, setCandidates] = useState<ReviewCandidate[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  function onToggle(event: React.SyntheticEvent<HTMLDetailsElement>) {
    if (!event.currentTarget.open || candidates !== null) return;
    // A later re-open after a failed load tries again and drops the old error.
    setError(null);
    apiFetch<ReviewCandidate[]>(`/tenants/${tenantId}/review-candidates`)
      .then(setCandidates)
      .catch((err: unknown) => setError(errorMessage(err, 'Could not load the names.')));
  }

  return (
    <details className="card assistant-references" onToggle={onToggle}>
      <summary>Names in the AI assistant</summary>
      <p className="muted">
        The AI assistant sees these references instead of names. Give it a reference when you want
        to name a reviewer. Your references are your own: a colleague's assistant uses other ones.
      </p>
      {error && <p className="error">{error}</p>}
      {candidates && (
        <ul className="assistant-list">
          {candidates.map((candidate) => (
            <li key={candidate.userId} className="assistant-item">
              <span className="assistant-name">{candidate.name}</span>
              <code className="assistant-reference">
                {candidate.reference === 'self' ? 'self (you)' : candidate.reference}
              </code>
            </li>
          ))}
        </ul>
      )}
    </details>
  );
}
