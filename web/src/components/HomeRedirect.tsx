import { Navigate } from 'react-router-dom';
import { useTenants } from '../tenants/TenantContext';
import { firstPagePath } from './navItems';

/** "/" sends the user to the page their role starts on. */
export function HomeRedirect() {
  const { currentTenantId, currentTenant } = useTenants();
  return <Navigate to={firstPagePath(currentTenant?.role, currentTenantId)} replace />;
}
