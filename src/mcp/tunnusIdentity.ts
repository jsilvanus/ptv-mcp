import { and, eq } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { oidcIdentities, users } from '../db/schema/index.js';
import {
  AccountLockedError,
  EmailNotVerifiedError,
  InvalidCredentialsError,
  type AuthService,
} from '../auth/authService.js';
import type {
  PtvAdapterConfigService,
  PtvAdapterConfigRecord,
  PtvEnvironment,
} from '../credentials/ptvAdapterConfigService.js';
import type { TenantEnvironmentService } from '../credentials/tenantEnvironmentService.js';
import type { TenantService } from '../tenants/tenantService.js';
import { TunnusTokenError, type VerifiedTunnusToken } from './tunnusAccess.js';

/** What a verified Tunnus token maps to inside ptv-mcp. Same fields a local MCP token carries. */
export interface TunnusPrincipal {
  userId: string;
  tenantId: string;
  environment: PtvEnvironment;
  readApiVersion: string;
  /** Undefined when the organisation has no write key for any environment: read only. */
  writeApiVersion?: string;
}

export interface TunnusIdentityDeps {
  db: Database;
  tenantService: TenantService;
  authService: AuthService;
  adapterConfigService: PtvAdapterConfigService;
  tenantEnvironmentService: TenantEnvironmentService;
}

/**
 * Finds the person by the token's exact issuer and subject (never by email),
 * applies the same sign-in checks as PTV's own sign-in, then takes the
 * environment and API versions from the organisation's PTV configuration
 * (the write key and read settings the PTV connections page saves). Anything
 * ambiguous is refused with a clear reason.
 */
export async function resolveTunnusPrincipal(
  deps: TunnusIdentityDeps,
  verified: VerifiedTunnusToken,
): Promise<TunnusPrincipal> {
  const { db, tenantService, authService, adapterConfigService, tenantEnvironmentService } = deps;
  const identity = await db.query.oidcIdentities.findFirst({
    where: and(
      eq(oidcIdentities.issuer, verified.issuer),
      eq(oidcIdentities.subject, verified.sub),
    ),
  });
  if (!identity) {
    throw new TunnusTokenError(
      'unknown_person',
      'This Tunnus account is not linked to a PTV user.',
    );
  }
  const user = await db.query.users.findFirst({ where: eq(users.id, identity.userId) });
  if (!user) {
    throw new TunnusTokenError(
      'unknown_person',
      'This Tunnus account is not linked to a PTV user.',
    );
  }
  try {
    await authService.assertCanSignIn(user.id);
  } catch (err) {
    // Only the sign-in refusals mean "disabled"; a database error must surface as a 500.
    if (
      err instanceof AccountLockedError ||
      err instanceof EmailNotVerifiedError ||
      err instanceof InvalidCredentialsError
    ) {
      throw new TunnusTokenError('disabled_person', 'This person cannot sign in to PTV right now.');
    }
    throw err;
  }

  const memberships = await tenantService.listTenantsForUser(user.id);
  if (memberships.length === 0) {
    throw new TunnusTokenError('no_membership', 'This person has no PTV organisation to work in.');
  }
  if (memberships.length > 1) {
    throw new TunnusTokenError(
      'several_memberships',
      'This person belongs to several organisations. Use the PTV web app for now.',
    );
  }
  const tenantId = memberships[0]!.tenantId;

  // The public read default (test, v11) is created once, as PTV's own sign-in does.
  let configs = await adapterConfigService.list(tenantId);
  if (!configs.some((config) => config.environment === 'test' && config.apiVersion === 'v11')) {
    await adapterConfigService.ensureV11ReadDefaults(tenantId);
    configs = await adapterConfigService.list(tenantId);
  }

  const writable: PtvAdapterConfigRecord[] = [];
  for (const config of configs) {
    if (
      config.supportsWrite &&
      (await tenantEnvironmentService.hasCredentials(
        tenantId,
        config.environment,
        config.apiVersion,
      ))
    ) {
      writable.push(config);
    }
  }
  if (distinctSettings(writable) > 1) {
    throw new TunnusTokenError(
      'several_connections',
      'This organisation has more than one PTV write key. Use the PTV web app for now.',
    );
  }
  if (writable.length === 1) {
    const only = writable[0]!;
    return {
      userId: user.id,
      tenantId,
      environment: only.environment,
      readApiVersion: only.apiVersion,
      writeApiVersion: only.apiVersion,
    };
  }

  // No write key: read only on test with v11, the public read default.
  return { userId: user.id, tenantId, environment: 'test', readApiVersion: 'v11' };
}

function distinctSettings(configs: readonly PtvAdapterConfigRecord[]): number {
  return new Set(configs.map((config) => `${config.environment}/${config.apiVersion}`)).size;
}
