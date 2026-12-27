import { useEffect, useId, useRef, type MouseEvent } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import type { TenantMembership } from '../api/types';
import { ROLE_LABELS } from '../auth/roles';
import { useTenants } from '../tenants/TenantContext';
import { Icon } from './icons';
import { ICONS } from './iconPaths';
import { findSection, firstPagePath, sectionVisible } from './navItems';

/** Older browsers lack closedby; they get the outside-click fallback below. */
const supportsClosedBy =
  typeof HTMLDialogElement !== 'undefined' && 'closedBy' in HTMLDialogElement.prototype;

/**
 * Where a tenant switch sends the user. Tenant pages keep their section when
 * the new tenant's role may see it, otherwise they go to the tenant's first
 * page. Other pages stay where they are (null).
 */
function pathAfterSwitch(pathname: string, tenant: TenantMembership): string | null {
  const match = /^\/tenants\/[^/]+\/([^/]+)/.exec(pathname);
  if (!match) {
    return null;
  }
  const section = findSection(match[1] ?? '');
  if (section?.tenantScoped && sectionVisible(section, tenant.role)) {
    return `/tenants/${tenant.tenantId}/${section.id}`;
  }
  return firstPagePath(tenant.role, tenant.tenantId);
}

/**
 * The tenant button in the top bar and the dialog behind it. The dialog is a
 * native modal, so Escape, focus trapping and the backdrop come from the browser.
 */
export function TenantChooser() {
  const { tenants, currentTenant, setCurrentTenantId, canCreateTenants } = useTenants();
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const dialogRef = useRef<HTMLDialogElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();

  // React does not know the closedby attribute yet, so it is set on the element.
  useEffect(() => {
    dialogRef.current?.setAttribute('closedby', 'any');
  }, []);

  function open(): void {
    dialogRef.current?.showModal();
  }

  function close(): void {
    dialogRef.current?.close();
    buttonRef.current?.focus();
  }

  function choose(tenant: TenantMembership): void {
    // The URL effect in Layout sets the tenant for tenant pages too; setting it here
    // as well means the new tenant is current at once, with no flip back to the old one.
    setCurrentTenantId(tenant.tenantId);
    const target = pathAfterSwitch(pathname, tenant);
    if (target) {
      navigate(target);
    }
    close();
  }

  function onDialogClick(event: MouseEvent<HTMLDialogElement>): void {
    // A click on the backdrop reaches the dialog itself, outside its box.
    if (supportsClosedBy || event.target !== event.currentTarget) {
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const outside =
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom;
    if (outside) {
      close();
    }
  }

  const label = currentTenant
    ? `Change tenant, now ${currentTenant.tenantName}`
    : 'Change tenant, no tenants yet';

  return (
    <>
      <button
        ref={buttonRef}
        type="button"
        className="tenant-chooser"
        aria-haspopup="dialog"
        aria-label={label}
        onClick={open}
      >
        <span className="tenant-icon">
          <Icon>{ICONS.org}</Icon>
        </span>
        <span className="tenant-chooser-text">
          <strong>{currentTenant?.tenantName ?? 'No tenants yet'}</strong>
          {currentTenant && <span className="tenant-role">{ROLE_LABELS[currentTenant.role]}</span>}
        </span>
        <Icon size={20}>{ICONS.chevronDown}</Icon>
      </button>

      <dialog
        ref={dialogRef}
        className="tenant-dialog"
        aria-labelledby={titleId}
        onClick={onDialogClick}
      >
        <div className="tenant-dialog-head">
          <h2 id={titleId}>Choose tenant</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={close}>
            <Icon>{ICONS.close}</Icon>
          </button>
        </div>

        {tenants.length === 0 ? (
          <p className="muted">You don't belong to any tenant yet.</p>
        ) : (
          <ul className="tenant-list">
            {tenants.map((tenant) => {
              const current = tenant.tenantId === currentTenant?.tenantId;
              return (
                <li key={tenant.tenantId}>
                  <button
                    type="button"
                    className="tenant-option"
                    aria-current={current ? 'true' : undefined}
                    onClick={() => choose(tenant)}
                  >
                    <span className="tenant-icon">
                      <Icon>{ICONS.org}</Icon>
                    </span>
                    <span className="tenant-option-text">
                      <strong>{tenant.tenantName}</strong>
                      <span className="tenant-role">{ROLE_LABELS[tenant.role]}</span>
                    </span>
                    {current && (
                      <span className="tenant-check">
                        <Icon>{ICONS.check}</Icon>
                      </span>
                    )}
                  </button>
                </li>
              );
            })}
          </ul>
        )}

        {canCreateTenants && (
          <Link to="/tenants" className="tenant-create" onClick={close}>
            <Icon>{ICONS.plus}</Icon>
            Create a tenant
          </Link>
        )}
      </dialog>
    </>
  );
}
