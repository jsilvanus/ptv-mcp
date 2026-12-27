import type { MembershipRole } from '../api/types';
import { roleAtLeast } from '../auth/roles';

/**
 * Every section of the app and who may see it. Both menus, the More page and
 * the tenant chooser read this, so a permission change is made in one place.
 */
export interface Section {
  id: 'reviews' | 'proposals' | 'ptv-connections' | 'members' | 'audit-log' | 'tenants';
  label: string;
  /** The label on phones' bottom bar. */
  shortLabel?: string;
  description: string;
  /** Lives under /tenants/:tenantId/<id> when true, otherwise at /<id>. */
  tenantScoped: boolean;
  /** Minimum role; undefined means everyone signed in. */
  minRole?: MembershipRole;
}

export const SECTIONS: Section[] = [
  {
    id: 'reviews',
    label: 'Content review',
    shortLabel: 'Review',
    description: 'Campaigns and items to check',
    tenantScoped: true,
    minRole: 'contributor',
  },
  {
    id: 'proposals',
    label: 'Proposal queue',
    shortLabel: 'Proposals',
    description: 'Suggested changes to review',
    tenantScoped: true,
    minRole: 'contributor',
  },
  {
    id: 'ptv-connections',
    label: 'PTV connection',
    shortLabel: 'PTV',
    description: 'Connect to Suomi.fi PTV',
    tenantScoped: false,
  },
  {
    id: 'members',
    label: 'Members',
    description: 'Roles and tenant settings',
    tenantScoped: true,
    minRole: 'tenant_admin',
  },
  {
    id: 'audit-log',
    label: 'Audit log',
    description: 'Who changed what, and when',
    tenantScoped: true,
    minRole: 'tenant_admin',
  },
  {
    id: 'tenants',
    label: 'Tenants',
    description: 'Your tenants, create a new one',
    tenantScoped: false,
  },
];

export function findSection(id: string): Section | undefined {
  return SECTIONS.find((s) => s.id === id);
}

export function sectionVisible(section: Section, role: MembershipRole | undefined): boolean {
  return section.minRole === undefined || roleAtLeast(role, section.minRole);
}

export function sectionPath(section: Section, tenantId: string): string {
  return section.tenantScoped ? `/tenants/${tenantId}/${section.id}` : `/${section.id}`;
}

/**
 * The page a user lands on: reviews for contributors and above, the PTV
 * connection for viewers, the tenant list when they belong to no tenant.
 */
export function firstPagePath(role: MembershipRole | undefined, tenantId: string | null): string {
  if (!tenantId || !role) {
    return '/tenants';
  }
  if (roleAtLeast(role, 'contributor')) {
    return `/tenants/${tenantId}/reviews`;
  }
  return '/ptv-connections';
}
