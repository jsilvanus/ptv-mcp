import { useEffect, useState } from 'react';
import { apiFetch, errorMessage } from '../api/client';
import { useAsyncAction } from '../hooks/useAsyncAction';
import type { TenantSettings } from '../api/types';

/** Tenant-admin settings shown on the members page; currently just four-eyes. */
export function TenantSettingsPanel({ tenantId }: { tenantId: string }) {
  const [settings, setSettings] = useState<TenantSettings | null>(null);
  // Load and save errors share one message, as there is only one control.
  const { busy: saving, error, setError, run } = useAsyncAction();

  useEffect(() => {
    // The parent remounts this panel per tenant; a response for an earlier one is ignored.
    let stale = false;
    apiFetch<TenantSettings>(`/tenants/${tenantId}/settings`)
      .then((loaded) => {
        if (!stale) setSettings(loaded);
      })
      .catch((err: unknown) => {
        if (!stale) setError(errorMessage(err, 'Could not load settings.'));
      });
    return () => {
      stale = true;
    };
  }, [tenantId, setError]);

  async function toggleFourEyes(requireFourEyes: boolean): Promise<void> {
    if (
      !requireFourEyes &&
      !window.confirm(
        'Switch four-eyes off? Members can then approve their own proposals and use the direct export/apply tools.',
      )
    ) {
      return;
    }
    await run(async () => {
      setSettings(
        await apiFetch<TenantSettings>(`/tenants/${tenantId}/settings`, {
          method: 'PUT',
          body: JSON.stringify({ requireFourEyes }),
        }),
      );
    }, 'Could not save settings.');
  }

  return (
    <section className="form-section">
      <h2>Settings</h2>
      {settings && (
        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={settings.requireFourEyes}
            disabled={saving}
            onChange={(e) => void toggleFourEyes(e.target.checked)}
          />
          Four-eyes review (neljän silmän periaate)
        </label>
      )}
      <p className="muted">
        When on, nobody can approve a proposal they created, and changes can only reach PTV through
        a proposal resolved by another member. Switch off only if one person handles PTV alone.
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
