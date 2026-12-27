import { useState, type FormEvent } from 'react';
import { apiFetch } from '../api/client';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { useTenants } from '../tenants/TenantContext';
import { ROLE_LABELS } from '../auth/roles';

function slugify(name: string): string {
  return name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function TenantsPage() {
  const { tenants, loading, refresh, setCurrentTenantId, canCreateTenants } = useTenants();
  const [name, setName] = useState('');
  const { busy: submitting, error, run } = useAsyncAction();

  async function handleCreate(event: FormEvent): Promise<void> {
    event.preventDefault();
    await run(async () => {
      const created = await apiFetch<{ tenantId: string }>('/tenants', {
        method: 'POST',
        body: JSON.stringify({ name, slug: `${slugify(name)}-${Date.now().toString(36)}` }),
      });
      setName('');
      await refresh();
      setCurrentTenantId(created.tenantId);
    }, 'Could not create tenant.');
  }

  return (
    <div>
      <h1>Tenants</h1>

      {loading ? (
        <p className="muted">Loading…</p>
      ) : tenants.length === 0 ? (
        <p className="muted">
          {canCreateTenants
            ? "You don't belong to any tenant yet — create one below."
            : "You don't belong to any tenant yet. Ask an administrator to add you."}
        </p>
      ) : (
        <ul className="record-list record-list--tenants wrap-anywhere">
          {tenants.map((t) => (
            <li key={t.tenantId}>
              <strong className="record-title">{t.tenantName}</strong>
              <span className="record-slug muted">{t.tenantSlug}</span>
              <span>Your role: {ROLE_LABELS[t.role]}</span>
            </li>
          ))}
        </ul>
      )}

      {canCreateTenants && (
        <section className="form-section">
          <h2>Create a tenant</h2>
          <p className="muted">Creating a tenant makes you its Tenant Admin.</p>
          <form className="field-stack" onSubmit={handleCreate}>
            <div className="field">
              <label htmlFor="tenant-name">Tenant name</label>
              <input
                id="tenant-name"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>
            <button type="submit" className="primary" disabled={submitting}>
              {submitting ? 'Creating…' : 'Create'}
            </button>
          </form>
        </section>
      )}
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}
