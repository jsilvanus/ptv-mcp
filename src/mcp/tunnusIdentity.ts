import { and, eq, isNull } from 'drizzle-orm';
import type { Database } from '../db/client.js';
import { withContext } from '../db/context.js';
import { oidcIdentities, userPtvConnections, users } from '../db/schema/index.js';
import type { TenantService } from '../tenants/tenantService.js';
import { TunnusTokenError, type VerifiedTunnusToken } from './tunnusAccess.js';

/** What a verified Tunnus token maps to inside ptv-mcp. Same fields a local MCP token carries. */
export interface TunnusPrincipal {
  userId: string;
  tenantId: string;
  environment: 'test' | 'production';
  readApiVersion: string;
  /** Undefined when there is no saved connection: the session can read but not write. */
  writeApiVersion?: string;
}

/**
 * Finds the person by the token's issuer and subject (never by email), then
 * takes the tenant and environment from their memberships and their one saved
 * PTV connection. Anything ambiguous is refused with a clear message.
 */
export async function resolveTunnusPrincipal(
  db: Database,
  tenants: TenantService,
  verified: VerifiedTunnusToken,
  now: Date = new Date(),
): Promise<TunnusPrincipal> {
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
  if (!user || (user.lockedUntil && user.lockedUntil > now)) {
    throw new TunnusTokenError('disabled_person', 'This person cannot sign in to PTV right now.');
  }

  const memberships = await tenants.listTenantsForUser(user.id);
  if (memberships.length === 0) {
    throw new TunnusTokenError('no_membership', 'This person has no PTV organisation to work in.');
  }
  if (memberships.length > 1) {
    throw new TunnusTokenError(
      'several_memberships',
      'This person belongs to several organisations. Connect through the PTV web app, which lets you choose one.',
    );
  }

  const connections = await withContext(db, { userId: user.id }, async (tx) =>
    tx
      .select({
        apiVersion: userPtvConnections.apiVersion,
        environment: userPtvConnections.environment,
      })
      .from(userPtvConnections)
      .where(and(eq(userPtvConnections.userId, user.id), isNull(userPtvConnections.revokedAt))),
  );
  // No saved connection: same as PTV's own sign-in, which reads on the test
  // environment with v11 and cannot write until a key is added.
  if (connections.length === 0) {
    return {
      userId: user.id,
      tenantId: memberships[0]!.tenantId,
      environment: 'test',
      readApiVersion: 'v11',
    };
  }
  if (connections.length > 1) {
    throw new TunnusTokenError(
      'several_memberships',
      'More than one saved PTV connection. Keep one in the PTV web app, or choose there.',
    );
  }
  const connection = connections[0]!;
  return {
    userId: user.id,
    tenantId: memberships[0]!.tenantId,
    environment: connection.environment,
    readApiVersion: connection.apiVersion,
    writeApiVersion: connection.apiVersion,
  };
}
