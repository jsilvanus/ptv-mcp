import { useEffect, type ReactNode } from 'react';
import { Link, NavLink, Outlet, useLocation, useMatch, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { useTenants } from '../tenants/TenantContext';
import { useTaskCounts, type TaskCounts } from '../hooks/useTaskCounts';
import { Icon } from './icons';
import { ICONS, type IconName } from './iconPaths';
import { TenantChooser } from './TenantChooser';
import { findSection, sectionPath, sectionVisible, type Section } from './navItems';

/** Pages that the More tab stands for, besides /more itself. */
function isMorePage(pathname: string): boolean {
  return (
    /^\/(more|tenants)$/.test(pathname) ||
    /^\/tenants\/[^/]+\/(members|audit-log)(\/|$)/.test(pathname)
  );
}

function CountBadge({ count, label }: { count: number | null; label: string }) {
  if (count === null || count <= 0) {
    return null;
  }
  return (
    <>
      <span className="nav-count" aria-hidden="true">
        {count}
      </span>
      <span className="visually-hidden">
        {count} {label}
      </span>
    </>
  );
}

/** One entry of the main navigation; `extra` entries show only in the side menu. */
function NavItem({
  to,
  icon,
  label,
  shortLabel,
  count,
  extra = false,
  end = false,
}: {
  to: string;
  icon: IconName;
  label: string;
  shortLabel?: string;
  count?: number | null;
  extra?: boolean;
  /** Active only on exactly this path, not on the sub-pages below it. */
  end?: boolean;
}) {
  return (
    <li className={extra ? 'nav-extra' : undefined}>
      <NavLink to={to} end={end} className="nav-link">
        <span className="nav-icon">
          <Icon>{ICONS[icon]}</Icon>
        </span>
        {/* Only one of the two labels is shown at a time, so only one is read out. */}
        <span className="nav-label nav-label-short">{shortLabel ?? label}</span>
        <span className="nav-label nav-label-long">{label}</span>
        {count !== undefined && <CountBadge count={count} label="waiting" />}
      </NavLink>
    </li>
  );
}

/**
 * The frame of every signed-in page: a top bar with the tenant chooser, one
 * navigation (a bottom bar on phones, a side menu from 900px) and the page.
 * Which tenant the page shows comes from the URL, so the role and the data
 * always agree.
 */
export function Layout() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const {
    tenants,
    loaded,
    loading,
    error,
    refresh,
    currentTenantId,
    currentTenant,
    setCurrentTenantId,
  } = useTenants();
  const match = useMatch('/tenants/:tenantId/*');
  const urlTenantId = match?.params.tenantId ?? null;
  const urlTenantKnown = urlTenantId !== null && tenants.some((t) => t.tenantId === urlTenantId);
  const role = currentTenant?.role;
  const counts: TaskCounts = useTaskCounts(currentTenantId, role, pathname);

  // The URL names the tenant of a tenant page; the chooser follows it. This runs
  // only when the URL's tenant changes: a chooser switch sets the tenant and
  // navigates in one update, and a render that still shows the old URL must not
  // flip the choice back.
  useEffect(() => {
    if (loaded && urlTenantId !== null && urlTenantKnown) {
      setCurrentTenantId(urlTenantId);
    }
  }, [loaded, urlTenantId, urlTenantKnown, setCurrentTenantId]);

  async function handleLogout(): Promise<void> {
    await logout();
    navigate('/login');
  }

  /** A section's entry, or null when the user may not see it or no tenant is current. */
  function visible(id: Section['id']): Section | null {
    const section = findSection(id);
    if (!section || (section.tenantScoped && !currentTenantId)) {
      return null;
    }
    return sectionVisible(section, role) ? section : null;
  }

  function hrefFor(section: Section): string {
    return sectionPath(section, currentTenantId ?? '');
  }

  const reviews = visible('reviews');
  const proposals = visible('proposals');
  const ptv = visible('ptv-connections');
  const members = visible('members');
  const audit = visible('audit-log');
  const tenantsSection = visible('tenants');

  let content: ReactNode;
  if (!loaded) {
    content = error ? (
      <div className="card">
        <p className="error">{error}</p>
        <button type="button" onClick={() => void refresh()} disabled={loading}>
          {loading ? 'Retrying…' : 'Retry'}
        </button>
      </div>
    ) : (
      <p className="muted">Loading…</p>
    );
  } else if (urlTenantId !== null && !urlTenantKnown) {
    content = (
      <div className="card">
        <p className="error">You don't have access to this tenant.</p>
        <Link to="/tenants">Go to your tenants</Link>
      </div>
    );
  } else if (urlTenantId !== null && urlTenantId !== currentTenantId) {
    // The URL effect has not yet made this tenant current; rendering now would show the wrong role.
    content = <p className="muted">Loading…</p>;
  } else {
    // Keyed by tenant so a switch never shows the previous tenant's data.
    content = (
      <div key={urlTenantId ?? 'global'}>
        <Outlet />
      </div>
    );
  }

  return (
    <div className="app-frame">
      <header className="topbar">
        <strong className="topbar-name">PTV MCP</strong>
        <TenantChooser />
        <button type="button" className="topbar-logout" onClick={() => void handleLogout()}>
          Log out
        </button>
      </header>

      <div className="app-body">
        <nav className="main-nav" aria-label="Main">
          <ul className="nav-list">
            {reviews && (
              <NavItem
                to={hrefFor(reviews)}
                icon="review"
                label={reviews.label}
                shortLabel={reviews.shortLabel}
                count={counts.reviews}
              />
            )}
            {proposals && (
              <NavItem
                to={hrefFor(proposals)}
                icon="proposals"
                label={proposals.label}
                shortLabel={proposals.shortLabel}
                count={counts.proposals}
              />
            )}
            {ptv && (
              <NavItem
                to={sectionPath(ptv, '')}
                icon="ptv"
                label={ptv.label}
                shortLabel={ptv.shortLabel}
              />
            )}
            {members && (
              <NavItem to={hrefFor(members)} icon="members" label={members.label} extra />
            )}
            {audit && <NavItem to={hrefFor(audit)} icon="audit" label={audit.label} extra />}
            {tenantsSection && (
              <NavItem
                to={sectionPath(tenantsSection, '')}
                icon="org"
                label={tenantsSection.label}
                extra
                end
              />
            )}
            <li className={pathname === '/more' ? 'nav-more nav-more-own' : 'nav-more'}>
              <Link
                to="/more"
                className="nav-link"
                aria-current={isMorePage(pathname) ? 'page' : undefined}
              >
                <span className="nav-icon">
                  <Icon>{ICONS.more}</Icon>
                </span>
                <span className="nav-label">More</span>
              </Link>
            </li>
          </ul>
        </nav>

        <main className="app-main">{content}</main>
      </div>
    </div>
  );
}
