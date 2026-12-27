import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { apiFetch, ApiError, errorMessage } from '../api/client';
import type { Member, MembershipRole } from '../api/types';
import { ROLE_LABELS, ROLES } from '../auth/roles';
import { useAsyncAction } from '../hooks/useAsyncAction';
import { TenantSettingsPanel } from './TenantSettingsPanel';

/** Keyed by tenant on the way in, so nothing from the previous tenant is shown. */
export function MembersPage() {
  const { tenantId } = useParams<{ tenantId: string }>();
  return <MembersView key={tenantId} tenantId={tenantId} />;
}

function MembersView({ tenantId }: { tenantId: string | undefined }) {
  const [members, setMembers] = useState<Member[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [forbidden, setForbidden] = useState(false);

  const [email, setEmail] = useState('');
  const [role, setRole] = useState<MembershipRole>('viewer');
  const { busy: adding, error: addError, run: runAdd } = useAsyncAction();
  // The server answers the same whether or not the account exists, so the
  // success text it sends is shown as-is.
  const [addNotice, setAddNotice] = useState<string | null>(null);

  // One row action at a time; `pendingUserId` marks the row it is for.
  const { error: rowError, run: runRowAction } = useAsyncAction();
  const [pendingUserId, setPendingUserId] = useState<string | null>(null);

  const loadMembers = useCallback(async () => {
    if (!tenantId) return;
    setLoading(true);
    setLoadError(null);
    setForbidden(false);
    try {
      const list = await apiFetch<Member[]>(`/tenants/${tenantId}/members`);
      setMembers(list);
    } catch (err) {
      if (err instanceof ApiError && err.status === 403) {
        setForbidden(true);
      } else {
        setLoadError(errorMessage(err, 'Could not load members.'));
      }
    } finally {
      setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void loadMembers();
  }, [loadMembers]);

  async function handleAdd(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!tenantId) return;
    setAddNotice(null);
    await runAdd(
      async () => {
        const result = await apiFetch<{ message: string }>(`/tenants/${tenantId}/members`, {
          method: 'POST',
          body: JSON.stringify({ email, role }),
        });
        setAddNotice(result.message);
        setEmail('');
        setRole('viewer');
        await loadMembers();
      },
      (err) => errorMessage(err, 'Could not add member.'),
    );
  }

  async function runForMember(
    member: Member,
    action: () => Promise<unknown>,
    fallback: string,
  ): Promise<void> {
    setPendingUserId(member.userId);
    await runRowAction(async () => {
      await action();
      await loadMembers();
    }, fallback);
    setPendingUserId(null);
  }

  async function handleRoleChange(member: Member, newRole: MembershipRole): Promise<void> {
    if (!tenantId || newRole === member.role) return;
    if (
      !window.confirm(
        `Change ${member.name}'s role from ${ROLE_LABELS[member.role]} to ${ROLE_LABELS[newRole]}?`,
      )
    ) {
      return;
    }
    await runForMember(
      member,
      () =>
        apiFetch<void>(`/tenants/${tenantId}/members/${member.userId}`, {
          method: 'PATCH',
          body: JSON.stringify({ role: newRole }),
        }),
      'Could not change role.',
    );
  }

  async function handleRemove(member: Member): Promise<void> {
    if (!tenantId) return;
    if (!window.confirm(`Remove ${member.name} (${member.email}) from this tenant?`)) {
      return;
    }
    await runForMember(
      member,
      () => apiFetch<void>(`/tenants/${tenantId}/members/${member.userId}`, { method: 'DELETE' }),
      'Could not remove member.',
    );
  }

  if (forbidden) {
    return (
      <div>
        <Link className="back-link" to="/more">
          ← More
        </Link>
        <h1>Members</h1>
        <p className="error" role="alert">
          You don't have permission to manage members for this tenant.
        </p>
      </div>
    );
  }

  return (
    <div>
      <Link className="back-link" to="/more">
        ← More
      </Link>
      <h1>Members</h1>

      {loading ? (
        <p className="muted">Loading…</p>
      ) : loadError ? (
        <p className="error" role="alert">
          {loadError}
        </p>
      ) : (
        <ul className="record-list record-list--members wrap-anywhere">
          {members.map((m) => (
            <li key={m.userId}>
              <strong className="record-title">{m.name}</strong>
              <span className="record-subject">{m.email}</span>
              <select
                aria-label={`Role of ${m.name}`}
                value={m.role}
                disabled={pendingUserId === m.userId}
                onChange={(e) => void handleRoleChange(m, e.target.value as MembershipRole)}
              >
                {ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="danger"
                aria-label={`Remove ${m.name}`}
                disabled={pendingUserId === m.userId}
                onClick={() => void handleRemove(m)}
              >
                Remove
              </button>
            </li>
          ))}
          {members.length === 0 && <li className="muted">No members yet.</li>}
        </ul>
      )}
      {rowError && (
        <p className="error" role="alert">
          {rowError}
        </p>
      )}

      <section className="form-section">
        <h2>Add a member</h2>
        <p className="muted">The user must already have an account before they can be added.</p>
        <form className="field-stack" onSubmit={handleAdd}>
          <div className="field">
            <label htmlFor="members-email">Email</label>
            <input
              id="members-email"
              type="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="field">
            <label htmlFor="members-role">Role</label>
            <select
              id="members-role"
              value={role}
              onChange={(e) => setRole(e.target.value as MembershipRole)}
            >
              {ROLES.map((r) => (
                <option key={r} value={r}>
                  {ROLE_LABELS[r]}
                </option>
              ))}
            </select>
          </div>
          <button type="submit" className="primary" disabled={adding}>
            {adding ? 'Adding…' : 'Add'}
          </button>
        </form>
      </section>
      {addError && (
        <p className="error" role="alert">
          {addError}
        </p>
      )}
      {addNotice && <p role="status">{addNotice}</p>}

      {tenantId && <TenantSettingsPanel tenantId={tenantId} />}
    </div>
  );
}
