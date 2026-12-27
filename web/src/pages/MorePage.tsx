import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { Icon } from '../components/icons';
import { ICONS, type IconName } from '../components/iconPaths';
import { findSection, sectionPath, sectionVisible, type Section } from '../components/navItems';
import { useTenants } from '../tenants/TenantContext';

/** The sections that do not fit the phone's bottom bar, as a list of rows. */
const MORE_SECTIONS: { id: Section['id']; icon: IconName }[] = [
  { id: 'members', icon: 'members' },
  { id: 'audit-log', icon: 'audit' },
  { id: 'tenants', icon: 'org' },
];

export function MorePage() {
  const { logout } = useAuth();
  const navigate = useNavigate();
  const { currentTenantId, currentTenant } = useTenants();
  const role = currentTenant?.role;

  async function handleLogout(): Promise<void> {
    await logout();
    navigate('/login');
  }

  const rows = MORE_SECTIONS.flatMap(({ id, icon }) => {
    const section = findSection(id);
    if (!section || (section.tenantScoped && !currentTenantId)) return [];
    if (!sectionVisible(section, role)) return [];
    return [{ section, icon, to: sectionPath(section, currentTenantId ?? '') }];
  });

  return (
    <div className="more-page">
      <h1>More</h1>
      <ul className="row-list">
        {rows.map(({ section, icon, to }) => (
          <li key={section.id}>
            <Link to={to} className="row-link">
              <span className="row-icon">
                <Icon>{ICONS[icon]}</Icon>
              </span>
              <span className="row-text">
                <strong>{section.label}</strong>
                <span className="muted">{section.description}</span>
              </span>
              <span className="muted row-chevron">
                <Icon size={18}>{ICONS.chevronRight}</Icon>
              </span>
            </Link>
          </li>
        ))}
      </ul>
      <button type="button" className="logout-button" onClick={() => void handleLogout()}>
        <Icon size={20}>{ICONS.logout}</Icon>
        Log out
      </button>
    </div>
  );
}
