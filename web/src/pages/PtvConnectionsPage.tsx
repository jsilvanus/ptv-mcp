import { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiFetch, ApiError, errorMessage } from '../api/client';
import type {
  ConnectionStatus,
  PtvEnvironment,
  PtvV11ApiUserStatus,
  PtvV12ConnectionStatus,
  TenantMembership,
} from '../api/types';
import { useTenants } from '../tenants/TenantContext';
import { testOrganisationLabel } from '../ptv/testOrganisations';
import { V11ApiUserForm } from './ptvConnections/V11ApiUserForm';
import { V12ApiKeyForm } from './ptvConnections/V12ApiKeyForm';

export const PTV_CONNECT_ENVIRONMENT_KEY = 'ptv_connect_environment';

const ENVIRONMENTS: PtvEnvironment[] = ['test', 'production'];

interface TenantPtvConfig {
  v12: PtvV12ConnectionStatus[];
  v11ApiUsers: PtvV11ApiUserStatus[];
}

const NO_TENANT_PTV_CONFIG: TenantPtvConfig = { v12: [], v11ApiUsers: [] };

/**
 * The tenant's own PTV credentials (v12 API keys, v11 API users). That
 * configuration is tenant-admin only; a 403 reads as none, so it does not
 * hide the user's own v11 connections when they are not an admin.
 */
async function fetchTenantPtvConfig(tenantId: string): Promise<TenantPtvConfig> {
  try {
    const [v12, v11ApiUsers] = await Promise.all([
      apiFetch<PtvV12ConnectionStatus[]>(`/tenants/${tenantId}/ptv/v12`),
      apiFetch<PtvV11ApiUserStatus[]>(`/tenants/${tenantId}/ptv/v11/api-user`),
    ]);
    return { v12, v11ApiUsers };
  } catch (err) {
    if (err instanceof ApiError && err.status === 403) return NO_TENANT_PTV_CONFIG;
    throw err;
  }
}

/** Keyed by tenant, so nothing from the previous tenant is shown or kept in the forms. */
export function PtvConnectionsPage() {
  const { currentTenant } = useTenants();
  return <PtvConnectionsView key={currentTenant?.tenantId ?? ''} tenant={currentTenant} />;
}

function PtvConnectionsView({ tenant }: { tenant: TenantMembership | null }) {
  const [connections, setConnections] = useState<ConnectionStatus[]>([]);
  const [v12Connections, setV12Connections] = useState<PtvV12ConnectionStatus[]>([]);
  const [v11ApiUsers, setV11ApiUsers] = useState<PtvV11ApiUserStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [connectingEnv, setConnectingEnv] = useState<PtvEnvironment | null>(null);
  const [disconnectingEnv, setDisconnectingEnv] = useState<PtvEnvironment | null>(null);
  const tenantId = tenant?.tenantId;
  // Only the newest load may write its result (an older response is dropped).
  const loadRef = useRef(0);

  const loadConnections = useCallback(async (): Promise<void> => {
    const request = ++loadRef.current;
    setLoading(true);
    setError(null);
    try {
      // Both requests run at once; the user's own connections are still
      // shown when only the tenant configuration fails.
      const [own, tenantConfig] = await Promise.allSettled([
        apiFetch<ConnectionStatus[]>('/ptv-connections'),
        tenantId ? fetchTenantPtvConfig(tenantId) : Promise.resolve(NO_TENANT_PTV_CONFIG),
      ]);
      if (request !== loadRef.current) return;
      if (own.status === 'rejected') throw own.reason;
      setConnections(own.value);
      if (tenantConfig.status === 'rejected') throw tenantConfig.reason;
      setV12Connections(tenantConfig.value.v12);
      setV11ApiUsers(tenantConfig.value.v11ApiUsers);
    } catch (err) {
      if (request === loadRef.current) {
        setError(errorMessage(err, 'Could not load PTV connections.'));
      }
    } finally {
      if (request === loadRef.current) setLoading(false);
    }
  }, [tenantId]);

  useEffect(() => {
    void loadConnections();
  }, [loadConnections]);

  async function handleConnect(environment: PtvEnvironment): Promise<void> {
    setError(null);
    setConnectingEnv(environment);
    try {
      const { url } = await apiFetch<{ url: string; state: string }>(
        `/ptv-connections/v11/authorize-url?environment=${environment}`,
      );
      sessionStorage.setItem(PTV_CONNECT_ENVIRONMENT_KEY, environment);
      window.location.href = url;
    } catch (err) {
      setError(errorMessage(err, 'Could not start the PTV connection.'));
      setConnectingEnv(null);
    }
  }

  async function handleDisconnect(environment: PtvEnvironment): Promise<void> {
    if (!window.confirm(`Disconnect your PTV ${environment} account? This revokes access.`)) {
      return;
    }
    setError(null);
    setDisconnectingEnv(environment);
    try {
      await apiFetch<void>(`/ptv-connections/v11/${environment}`, { method: 'DELETE' });
      await loadConnections();
    } catch (err) {
      setError(errorMessage(err, 'Could not disconnect the PTV account.'));
    } finally {
      setDisconnectingEnv(null);
    }
  }

  function activeConnectionFor(environment: PtvEnvironment): ConnectionStatus | undefined {
    return connections.find(
      (c) => c.apiVersion === 'v11' && c.environment === environment && !c.revokedAt,
    );
  }

  const noConnections =
    connections.length === 0 && v12Connections.length === 0 && v11ApiUsers.length === 0;

  return (
    <div>
      <Link className="back-link" to="/more">
        More
      </Link>
      <h1>PTV connections</h1>
      <p className="muted">
        Connect your PTV account to let this tool make changes on your behalf. Connections are
        per-user and work across every tenant you're a Publisher for.
      </p>

      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}

      {loading ? (
        <p className="muted">Loading…</p>
      ) : noConnections ? (
        <p className="muted">No PTV connections yet — connect one below.</p>
      ) : (
        <ul className="record-list record-list--connections wrap-anywhere">
          {connections.map((c) => (
            <li key={`${c.apiVersion}-${c.environment}`}>
              <div className="record-head">
                <strong className="record-title">
                  {c.apiVersion} · {c.environment}
                </strong>
                <span className={`chip ${c.revokedAt ? 'neutral' : 'ok'}`}>
                  {c.revokedAt ? 'Disconnected' : 'Active'}
                </span>
              </div>
              <dl className="kv">
                <div className="kv-row">
                  <dt>Connected</dt>
                  <dd>{new Date(c.connectedAt).toLocaleString()}</dd>
                </div>
                {c.tokenExpiresAt && (
                  <div className="kv-row">
                    <dt>Token expires</dt>
                    <dd>{new Date(c.tokenExpiresAt).toLocaleString()}</dd>
                  </div>
                )}
                {c.lastValidatedAt && (
                  <div className="kv-row">
                    <dt>Last validated</dt>
                    <dd>{new Date(c.lastValidatedAt).toLocaleString()}</dd>
                  </div>
                )}
              </dl>
              {!c.revokedAt && (
                <button
                  type="button"
                  className="danger"
                  onClick={() => void handleDisconnect(c.environment)}
                  disabled={disconnectingEnv === c.environment}
                >
                  {disconnectingEnv === c.environment ? 'Disconnecting…' : 'Disconnect'}
                </button>
              )}
            </li>
          ))}
          {v12Connections.map((c) => (
            <li key={`v12-${c.environment}`}>
              <div className="record-head">
                <strong className="record-title">
                  {c.apiVersion} · {c.environment}
                </strong>
                <span className="chip ok">Configured</span>
              </div>
              <dl className="kv">
                <div className="kv-row">
                  <dt>Access</dt>
                  <dd>Read</dd>
                </div>
              </dl>
            </li>
          ))}
          {v11ApiUsers.map((c) => {
            const organisation = c.organisationId
              ? (testOrganisationLabel(c.organisationId) ?? c.organisationId)
              : c.apiUserOrganisation;
            return (
              <li key={`v11-api-${c.environment}`}>
                <div className="record-head">
                  <strong className="record-title">v11 · {c.environment}</strong>
                  <span className="chip ok">Configured</span>
                </div>
                <dl className="kv">
                  {c.username && (
                    <div className="kv-row">
                      <dt>API user</dt>
                      <dd>{c.username}</dd>
                    </div>
                  )}
                  {organisation && (
                    <div className="kv-row">
                      <dt>Organisation</dt>
                      <dd>{organisation}</dd>
                    </div>
                  )}
                  <div className="kv-row">
                    <dt>Access</dt>
                    <dd>{c.supportsWrite ? 'Read & write' : 'Read'}</dd>
                  </div>
                </dl>
              </li>
            );
          })}
        </ul>
      )}

      <section className="form-section">
        <h2>Add or change a connection</h2>
        {tenant && (
          <p className="muted">
            Saved for <strong>{tenant.tenantName}</strong>.
          </p>
        )}
        <div className="details-stack">
          <details className="details-card" open={!loading && noConnections}>
            <summary>PTV v12 API key</summary>
            <div className="details-body">
              <p className="muted">
                The v12 API key is stored encrypted and belongs to the selected tenant. It is used
                for read access to PTV.
              </p>
              <V12ApiKeyForm key={tenantId} tenant={tenant} onSaved={setV12Connections} />
            </div>
          </details>

          <details className="details-card">
            <summary>PTV v11 API user</summary>
            <div className="details-body">
              <V11ApiUserForm key={tenantId} tenant={tenant} onSaved={setV11ApiUsers} />
            </div>
          </details>

          <details className="details-card">
            <summary>Your own PTV v11 account</summary>
            <div className="details-body">
              <div className="field-stack">
                {ENVIRONMENTS.map((environment) => {
                  const active = activeConnectionFor(environment);
                  return (
                    <button
                      key={environment}
                      type="button"
                      className="primary"
                      onClick={() => void handleConnect(environment)}
                      disabled={connectingEnv !== null || !!active}
                    >
                      {connectingEnv === environment
                        ? 'Redirecting…'
                        : active
                          ? `${environment} connected`
                          : `Connect ${environment}`}
                    </button>
                  );
                })}
              </div>
            </div>
          </details>
        </div>
      </section>
    </div>
  );
}
