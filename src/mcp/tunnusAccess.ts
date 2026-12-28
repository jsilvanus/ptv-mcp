import {
  createRemoteJWKSet,
  decodeProtectedHeader,
  jwtVerify,
  type JWTVerifyGetKey,
  type JWTPayload,
} from 'jose';

/**
 * Tunnus access tokens on `/mcp`, for the Toolhub gateway. A token is accepted
 * only when all of these hold:
 *  - `iss` is exactly the configured OIDC issuer (compared as sent, no trimming);
 *  - `aud` is exactly one value: this server's own MCP address;
 *  - `client_id` is on the gateway allowlist (`MCP_GATEWAY_CLIENT_IDS`); an empty
 *    list turns the gateway off;
 *  - `scope` contains `mcp`;
 *  - the signature is asymmetric and checks against the keys in the issuer's
 *    discovery document, and `exp` and `sub` are present and valid;
 *  - there is no `account_type` other than "person" (Tunnus marks agents "agent").
 */

/**
 * Tools a gateway (Tunnus) session may call: reading, and drafting proposals.
 * Every other tool is refused. The test in tunnusAccess.test.ts checks that each
 * registered tool sits on exactly one of the two lists.
 */
export const TUNNUS_ALLOWED_TOOLS: ReadonlySet<string> = new Set([
  'ptv_check_quality',
  'ptv_comment_proposal',
  'ptv_find_organisation_and_children',
  'ptv_get_channel',
  'ptv_get_organisation',
  'ptv_get_organisation_hierarchy',
  'ptv_get_proposal',
  'ptv_get_service',
  'ptv_list_codes',
  'ptv_list_proposals',
  'ptv_my_tasks',
  'ptv_propose_changes',
  'ptv_propose_channel_changes',
  'ptv_propose_connection_changes',
  'ptv_propose_new_channel',
  'ptv_propose_new_organisation',
  'ptv_propose_new_service',
  'ptv_propose_organisation_changes',
  'ptv_request_review',
  'ptv_review_assign',
  'ptv_review_attach_proposal',
  'ptv_review_close_campaign',
  'ptv_review_complete_item',
  'ptv_review_get_campaign',
  'ptv_review_get_item',
  'ptv_review_list_campaigns',
  'ptv_review_my_items',
  'ptv_review_reopen_item',
  'ptv_review_start_campaign',
  'ptv_search_channels',
  'ptv_search_connections',
  'ptv_search_general_descriptions',
  'ptv_search_ontology_terms',
  'ptv_search_organisations',
  'ptv_search_service_collections',
  'ptv_search_services',
  'ptv_validate_changes',
]);

/** Tools that approve, apply or publish. Refused through the gateway, in every case. */
export const TUNNUS_REFUSED_TOOLS: ReadonlySet<string> = new Set([
  'ptv_apply_changes',
  'ptv_confirm_manual_publish',
  'ptv_export_for_manual_publish',
  'ptv_resolve_proposal',
  'ptv_sign_off_proposal',
]);

export const TUNNUS_REFUSED_MESSAGE =
  "This tool approves, applies or publishes PTV content. Through the Toolhub gateway that is not allowed: a person does the whole change in PTV's own web pages, where the full diff is visible.";

/** Reasons that are safe and useful to show the caller. Others are logged only. */
export type TunnusRefusalReason =
  | 'wrong_issuer'
  | 'wrong_audience'
  | 'wrong_client'
  | 'missing_scope'
  | 'bad_token'
  | 'agent_token'
  | 'unknown_person'
  | 'disabled_person'
  | 'no_membership'
  | 'several_memberships'
  | 'several_connections'
  | 'discovery_failed';

export class TunnusTokenError extends Error {
  constructor(
    readonly reason: TunnusRefusalReason,
    message: string,
  ) {
    super(message);
    this.name = 'TunnusTokenError';
  }
}

export class TunnusRefusedToolError extends Error {
  constructor(readonly toolName: string) {
    super(TUNNUS_REFUSED_MESSAGE);
    this.name = 'TunnusRefusedToolError';
  }
}

export interface TunnusVerifierOptions {
  /** Tunnus issuer, exactly as in OIDC_ISSUER. */
  issuer: string;
  /**
   * The single audience this server accepts: the MCP address clients call,
   * `<MCP_PUBLIC_URL>/mcp`. MCP_PUBLIC_URL alone is refused. A token naming
   * any other value, or several values, is refused.
   */
  audiences: readonly string[];
  /** Client ids allowed to use the gateway (MCP_GATEWAY_CLIENT_IDS). */
  clientIds: readonly string[];
  /** Overrides the key source in tests; otherwise keys come from discovery. */
  getKey?: JWTVerifyGetKey;
  /** Test hook for the discovery fetch. */
  fetchImpl?: typeof fetch;
}

export interface VerifiedTunnusToken {
  sub: string;
  issuer: string;
  clientId: string;
  scope: string;
}

const ALLOWED_ALGORITHMS = ['RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'ES512', 'PS256'];

/**
 * Keys from the issuer's OpenID discovery document: `jwks_uri` is read from it,
 * and the document's `issuer` must equal the configured one. A failed lookup is
 * not cached, so the next call tries again.
 */
export function discoveredKeySource(
  issuer: string,
  fetchImpl: typeof fetch = fetch,
): JWTVerifyGetKey {
  let keys: Promise<JWTVerifyGetKey> | undefined;
  const load = async (): Promise<JWTVerifyGetKey> => {
    const response = await fetchImpl(`${issuer}/.well-known/openid-configuration`, {
      signal: AbortSignal.timeout(5000),
      redirect: 'error',
    });
    if (!response.ok) {
      throw new TunnusTokenError('discovery_failed', 'Tunnus discovery document is not available.');
    }
    const doc = (await response.json()) as { issuer?: unknown; jwks_uri?: unknown };
    if (doc.issuer !== issuer || typeof doc.jwks_uri !== 'string') {
      throw new TunnusTokenError('discovery_failed', 'Tunnus discovery document does not match.');
    }
    return createRemoteJWKSet(new URL(doc.jwks_uri));
  };
  return async (header, token) => {
    if (!keys) {
      keys = load().catch((err: unknown) => {
        keys = undefined;
        throw err;
      });
    }
    return (await keys)(header, token);
  };
}

/** Builds a verifier bound to one issuer, one audience and an allowlist of clients. */
export function createTunnusVerifier(options: TunnusVerifierOptions) {
  const getKey = options.getKey ?? discoveredKeySource(options.issuer, options.fetchImpl ?? fetch);
  const allowedClients = new Set(options.clientIds);

  return async function verifyTunnusAccessToken(token: string): Promise<VerifiedTunnusToken> {
    // Check the unverified issuer first, so another issuer is reported as such.
    const unverified = peekPayload(token);
    if (unverified?.iss !== options.issuer) {
      throw new TunnusTokenError(
        'wrong_issuer',
        'Token issuer is not the configured Tunnus issuer.',
      );
    }
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, getKey, {
        issuer: options.issuer,
        audience: [...options.audiences],
        algorithms: ALLOWED_ALGORITHMS,
        requiredClaims: ['exp', 'sub'],
      }));
    } catch (err) {
      if (err instanceof TunnusTokenError) throw err;
      // jose names the failing claim on its validation errors.
      const claim = (err as { claim?: unknown } | null)?.claim;
      if (claim === 'aud') {
        throw new TunnusTokenError('wrong_audience', 'Token audience is not this MCP server.');
      }
      throw new TunnusTokenError('bad_token', 'Token is invalid or expired.');
    }
    // Exactly one audience: a token that also names other apps is not for us.
    const audiences = Array.isArray(payload.aud) ? payload.aud : [payload.aud];
    if (audiences.length !== 1 || !options.audiences.includes(audiences[0] as string)) {
      throw new TunnusTokenError(
        'wrong_audience',
        'Token must be issued for this MCP server only.',
      );
    }
    // Tunnus marks access tokens as at+jwt (RFC 9068); anything else is not one.
    let typ: unknown;
    try {
      typ = decodeProtectedHeader(token).typ;
    } catch {
      typ = undefined;
    }
    if (typ !== 'at+jwt') {
      throw new TunnusTokenError('bad_token', 'Token is not an access token.');
    }
    if (typeof payload.sub !== 'string' || payload.sub === '') {
      throw new TunnusTokenError('bad_token', 'Token has no subject.');
    }
    const clientId = typeof payload.client_id === 'string' ? payload.client_id : '';
    if (!allowedClients.has(clientId)) {
      throw new TunnusTokenError('wrong_client', 'This client may not use the PTV gateway.');
    }
    const scope = typeof payload.scope === 'string' ? payload.scope : '';
    if (!scope.split(' ').includes('mcp')) {
      throw new TunnusTokenError('missing_scope', 'Token lacks the mcp scope.');
    }
    if (payload.account_type !== undefined && payload.account_type !== 'person') {
      throw new TunnusTokenError(
        'agent_token',
        'Agent accounts cannot use PTV through this endpoint.',
      );
    }
    return { sub: payload.sub, issuer: options.issuer, clientId, scope };
  };
}

/** Reads a JWT payload without verifying it; undefined when it is not a JWT. */
function peekPayload(token: string): { iss?: string } | undefined {
  const part = token.split('.')[1];
  if (!part) return undefined;
  try {
    return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as { iss?: string };
  } catch {
    return undefined;
  }
}

/**
 * Refuses a tool for a gateway session unless it is on the allowlist. Local
 * sessions are not limited here.
 */
export function assertToolAllowedForSource(
  toolName: string,
  via: 'local' | 'tunnus' | undefined,
): void {
  if (via !== 'tunnus') return;
  if (TUNNUS_ALLOWED_TOOLS.has(toolName) && !TUNNUS_REFUSED_TOOLS.has(toolName)) return;
  throw new TunnusRefusedToolError(toolName);
}
