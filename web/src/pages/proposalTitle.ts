import type { ProposalSummary } from '../api/types';
import { PROPOSAL_KIND_LABELS } from './ptvLabels';

/**
 * The name shown for a proposal: its target's name, else the kind with the
 * first 8 characters of the PTV id, else the kind alone (a new item, not yet
 * created, with no name).
 */
export function proposalTitle(
  proposal: Pick<ProposalSummary, 'kind' | 'serviceId' | 'targetName'>,
): string {
  const kind = PROPOSAL_KIND_LABELS[proposal.kind];
  if (proposal.targetName) return proposal.targetName;
  if (proposal.serviceId) return `${kind} · ${proposal.serviceId.slice(0, 8)}`;
  return kind;
}
