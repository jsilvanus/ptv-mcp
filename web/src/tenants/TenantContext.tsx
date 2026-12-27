import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { apiFetch, errorMessage } from '../api/client';
import type { TenantMembership } from '../api/types';
import { useAuth } from '../auth/AuthContext';

const CURRENT_TENANT_KEY = 'ptv_mcp_current_tenant_id';

interface TenantContextValue {
  tenants: TenantMembership[];
  currentTenantId: string | null;
  currentTenant: TenantMembership | null;
  /** A load is running. */
  loading: boolean;
  /** The first load has succeeded; until then the role is unknown, not "none". */
  loaded: boolean;
  /** Set when loading the tenant list failed. */
  error: string | null;
  /**
   * Whether the server allows tenant creation (ALLOW_TENANT_CREATION). False while
   * unknown or when the check fails, so the create form stays hidden.
   */
  canCreateTenants: boolean;
  setCurrentTenantId(tenantId: string): void;
  refresh(): Promise<void>;
}

const TenantContext = createContext<TenantContextValue | null>(null);

/** Every page that needs "which tenant, with what role" reads it from here instead of re-fetching. */
export function TenantProvider({ children }: { children: ReactNode }) {
  const { isAuthenticated } = useAuth();
  const [tenants, setTenants] = useState<TenantMembership[]>([]);
  const [currentTenantId, setCurrentTenantIdState] = useState<string | null>(() =>
    localStorage.getItem(CURRENT_TENANT_KEY),
  );
  const [loading, setLoading] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [canCreateTenants, setCanCreateTenants] = useState(false);

  const refresh = useCallback(async () => {
    if (!isAuthenticated) {
      setTenants([]);
      setLoaded(false);
      setCanCreateTenants(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const [list, allowed] = await Promise.all([
        apiFetch<TenantMembership[]>('/tenants'),
        apiFetch<{ allowed: boolean }>('/tenants/creation')
          .then((body) => body.allowed === true)
          .catch(() => false),
      ]);
      setCanCreateTenants(allowed);
      setTenants(list);
      setLoaded(true);
      setCurrentTenantIdState((current) => {
        if (current && list.some((t) => t.tenantId === current)) {
          return current;
        }
        return list[0]?.tenantId ?? null;
      });
    } catch (err) {
      setError(errorMessage(err, 'Could not load your tenants.'));
    } finally {
      setLoading(false);
    }
  }, [isAuthenticated]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const setCurrentTenantId = useCallback((tenantId: string): void => {
    localStorage.setItem(CURRENT_TENANT_KEY, tenantId);
    setCurrentTenantIdState(tenantId);
  }, []);

  const currentTenant = tenants.find((t) => t.tenantId === currentTenantId) ?? null;

  return (
    <TenantContext.Provider
      value={{
        tenants,
        currentTenantId,
        currentTenant,
        loading,
        loaded,
        error,
        canCreateTenants,
        setCurrentTenantId,
        refresh,
      }}
    >
      {children}
    </TenantContext.Provider>
  );
}

export function useTenants(): TenantContextValue {
  const ctx = useContext(TenantContext);
  if (!ctx) {
    throw new Error('useTenants must be used within a TenantProvider');
  }
  return ctx;
}
