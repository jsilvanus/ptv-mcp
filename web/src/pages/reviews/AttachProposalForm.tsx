import { useState, type FormEvent } from 'react';

/**
 * A Publisher attaches a draft proposal (made in the MCP) to the item: the
 * item reopens and its reviewer becomes a required reviewer of the draft.
 */
export function AttachProposalForm({
  busy,
  onAttach,
}: {
  busy: boolean;
  onAttach(proposalId: string): Promise<boolean>;
}) {
  const [proposalId, setProposalId] = useState('');

  async function submit(e: FormEvent): Promise<void> {
    e.preventDefault();
    if (!proposalId.trim()) return;
    const ok = await onAttach(proposalId.trim());
    if (ok) setProposalId('');
  }

  return (
    <form className="stack-form" onSubmit={(e) => void submit(e)}>
      <label htmlFor="attach-proposal">Attach a draft proposal for the reviewer</label>
      <input
        id="attach-proposal"
        placeholder="Proposal id"
        value={proposalId}
        onChange={(e) => setProposalId(e.target.value)}
      />
      <button type="submit" disabled={busy || !proposalId.trim()}>
        Attach
      </button>
    </form>
  );
}
