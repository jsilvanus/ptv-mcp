import { Navigate, Route, BrowserRouter, Routes } from 'react-router-dom';
import { routerBasename } from './api/basePath';
import { AuthProvider, useAuth } from './auth/AuthContext';
import { TenantProvider, useTenants } from './tenants/TenantContext';
import { Layout } from './components/Layout';
import { LoginPage } from './pages/LoginPage';
import { RegisterPage } from './pages/RegisterPage';
import { TenantsPage } from './pages/TenantsPage';
import { MembersPage } from './pages/MembersPage';
import { PtvConnectionsPage } from './pages/PtvConnectionsPage';
import { PtvCallbackPage } from './pages/PtvCallbackPage';
import { AuditLogPage } from './pages/AuditLogPage';
import { ReviewCampaignsPage } from './pages/ReviewCampaignsPage';
import { ReviewItemPage } from './pages/ReviewItemPage';
import { ReviewCampaignPage } from './pages/ReviewCampaignPage';
import { ProposalQueuePage } from './pages/ProposalQueuePage';
import { MorePage } from './pages/MorePage';
import { HomeRedirect } from './components/HomeRedirect';

function ProtectedRoutes() {
  const { isAuthenticated } = useAuth();
  if (!isAuthenticated) {
    return <Navigate to="/login" replace />;
  }
  return (
    <TenantProvider>
      <Layout />
    </TenantProvider>
  );
}

/** `/tenants/:tenantId/members` etc. redirect here first so the URL always names the current tenant explicitly. */
function CurrentTenantRedirect({ suffix }: { suffix: string }) {
  const { currentTenantId } = useTenants();
  if (!currentTenantId) {
    return <Navigate to="/tenants" replace />;
  }
  return <Navigate to={`/tenants/${currentTenantId}${suffix}`} replace />;
}

export default function App() {
  return (
    <BrowserRouter basename={routerBasename()}>
      <AuthProvider>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/ptv-connections/v11/callback" element={<PtvCallbackPage />} />

          <Route element={<ProtectedRoutes />}>
            <Route path="/" element={<HomeRedirect />} />
            <Route path="/more" element={<MorePage />} />
            <Route path="/tenants" element={<TenantsPage />} />
            <Route path="/tenants/:tenantId/members" element={<MembersPage />} />
            <Route path="/tenants/:tenantId/audit-log" element={<AuditLogPage />} />
            <Route
              path="/tenants/:tenantId/proposals/:proposalId?"
              element={<ProposalQueuePage />}
            />
            <Route path="/tenants/:tenantId/reviews" element={<ReviewCampaignsPage />} />
            <Route path="/tenants/:tenantId/reviews/items/:itemId" element={<ReviewItemPage />} />
            <Route
              path="/tenants/:tenantId/reviews/campaigns/:campaignId"
              element={<ReviewCampaignPage />}
            />
            <Route path="/members" element={<CurrentTenantRedirect suffix="/members" />} />
            <Route path="/audit-log" element={<CurrentTenantRedirect suffix="/audit-log" />} />
            <Route path="/proposals" element={<CurrentTenantRedirect suffix="/proposals" />} />
            <Route path="/reviews" element={<CurrentTenantRedirect suffix="/reviews" />} />
            <Route path="/ptv-connections" element={<PtvConnectionsPage />} />
          </Route>

          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AuthProvider>
    </BrowserRouter>
  );
}
