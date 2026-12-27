import { useState, type FormEvent } from 'react';
import { apiFetch, errorMessage } from '../../api/client';
import type { PtvEnvironment, PtvV12ConnectionStatus, TenantMembership } from '../../api/types';
import { EnvironmentSelect } from '../../components/EnvironmentSelect';
import { FormStatus, type FormStatusValue } from './FormStatus';

/** Saves and tests the tenant's PTV v12 API key (read access). */
export function V12ApiKeyForm({
  tenant,
  onSaved,
}: {
  tenant: TenantMembership | null;
  /** Receives the tenant's v12 connections after a successful save. */
  onSaved(connections: PtvV12ConnectionStatus[]): void;
}) {
  const [environment, setEnvironment] = useState<PtvEnvironment>('production');
  const [apiKey, setApiKey] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<FormStatusValue | null>(null);

  async function saveAndTest(): Promise<void> {
    if (!tenant || !apiKey.trim()) return;
    setBusy(true);
    setStatus(null);
    try {
      await apiFetch<void>(`/tenants/${tenant.tenantId}/ptv/v12`, {
        method: 'PUT',
        body: JSON.stringify({ environment, apiKey }),
      });
      await apiFetch<{ ok: boolean; environment: string; apiVersion: string }>(
        `/tenants/${tenant.tenantId}/ptv/v12/${environment}/test`,
        { method: 'POST' },
      );
      onSaved(await apiFetch<PtvV12ConnectionStatus[]>(`/tenants/${tenant.tenantId}/ptv/v12`));
      setApiKey('');
      setStatus({ ok: true, message: `Connected to PTV v12 (${environment}).` });
    } catch (err) {
      setStatus({ ok: false, message: errorMessage(err, 'PTV v12 connection test failed.') });
    } finally {
      setBusy(false);
    }
  }

  function handleSubmit(event: FormEvent): void {
    event.preventDefault();
    void saveAndTest();
  }

  if (!tenant) {
    return <p className="muted">Select a tenant first.</p>;
  }

  return (
    <>
      <form className="field-stack" onSubmit={handleSubmit}>
        <div className="field">
          <label htmlFor="v12-environment">Environment</label>
          <EnvironmentSelect id="v12-environment" value={environment} onChange={setEnvironment} />
        </div>
        <div className="field">
          <label htmlFor="v12-api-key">API key</label>
          <input
            id="v12-api-key"
            type="password"
            value={apiKey}
            onChange={(e) => setApiKey(e.target.value)}
            placeholder="Paste the key"
            autoComplete="off"
          />
        </div>
        <button type="submit" className="primary" disabled={busy || !apiKey.trim()}>
          {busy ? 'Testing…' : 'Save & test'}
        </button>
      </form>
      <FormStatus status={status} />
    </>
  );
}
