import { createRemoteJWKSet, jwtVerify, type JWTVerifyGetKey, type JWTPayload } from 'jose';

/**
 * Tunnus access tokens on `/mcp`, for the Toolhub gateway and other clients
 * that hold a Tunnus token made for this app's own MCP address. The token is
 * accepted only when it was issued by our configured OIDC issuer, names this
 * server as its audience, uses an asymmetric signature and has not expired.
 *
 * Tokens from elsewhere, and any token that carries an agent claim, are refused.
 */

/** Tools that approve, apply or publish. Through the gateway they are refused. */
export const TUNNUS_REFUSED_TOOLS: ReadonlySet<string> = new Set([
  'ptv_resolve_proposal',
  'ptv_apply_changes',
  'ptv_confirm_manual_publish',
  'ptv_sign_off_proposal',
  'ptv_export_for_manual_publish',
]);

export const TUNNUS_REFUSED_MESSAGE =
  "This tool approves, applies or publishes PTV content. Through the Toolhub gateway that is not allowed: a person does the whole change in PTV's own web pages, where the full diff is visible.";

export class TunnusTokenError extends Error {
  constructor(
    readonly reason:
      | 'wrong_issuer'
      | 'wrong_audience'
      | 'bad_token'
      | 'agent_token'
      | 'unknown_person'
      | 'disabled_person'
      | 'no_membership'
      | 'several_memberships',
    message: string,
  ) {
    super(message);
    this.name = 'TunnusTokenError';
  }
}

export class TunnusRefusedToolError extends Error {
  constructor() {
    super(TUNNUS_REFUSED_MESSAGE);
    this.name = 'TunnusRefusedToolError';
  }
}

export interface TunnusVerifierOptions {
  /** Tunnus issuer URL, exactly as in OIDC_ISSUER. */
  issuer: string;
  /** This server's own MCP address (PUBLIC_URL of /mcp). The only accepted audience. */
  audience: string;
  /** Overridable for tests; defaults to the issuer's published keys. */
  getKey?: JWTVerifyGetKey;
  /** Override for the JWKS URI (defaults to `<issuer>/.well-known/jwks.json`). */
  jwksUri?: string;
}

export interface VerifiedTunnusToken {
  sub: string;
  issuer: string;
  clientId: string | undefined;
  scope: string;
}

const ALLOWED_ALGORITHMS = ['RS256', 'RS384', 'RS512', 'ES256', 'ES384', 'ES512', 'PS256'];

/** Builds a verifier bound to one issuer and one audience. */
export function createTunnusVerifier(options: TunnusVerifierOptions) {
  const issuer = options.issuer.replace(/\/+$/, '');
  const getKey: JWTVerifyGetKey =
    options.getKey ??
    createRemoteJWKSet(new URL(options.jwksUri ?? `${issuer}/.well-known/jwks.json`));

  return async function verifyTunnusAccessToken(token: string): Promise<VerifiedTunnusToken> {
    // Decode the unverified issuer first, so a token from another issuer is
    // reported as such rather than as a bad signature.
    const unverified = peekPayload(token);
    if (unverified?.iss !== issuer && unverified?.iss !== `${issuer}/`) {
      throw new TunnusTokenError(
        'wrong_issuer',
        'Token issuer is not the configured Tunnus issuer.',
      );
    }
    let payload: JWTPayload;
    try {
      ({ payload } = await jwtVerify(token, getKey, {
        issuer: unverified.iss as string,
        audience: options.audience,
        algorithms: ALLOWED_ALGORITHMS,
      }));
    } catch (err) {
      // jose names the failing claim on its validation errors.
      const claim = (err as { claim?: unknown } | null)?.claim;
      if (claim === 'aud') {
        throw new TunnusTokenError('wrong_audience', 'Token audience is not this MCP server.');
      }
      throw new TunnusTokenError('bad_token', 'Token is invalid or expired.');
    }
    if (typeof payload.sub !== 'string' || payload.sub === '') {
      throw new TunnusTokenError('bad_token', 'Token has no subject.');
    }
    // Tunnus sends account_type "agent" on agent tokens and nothing on people's
    // tokens. Refuse any value other than absent or "person", as its docs ask.
    if (payload.account_type !== undefined && payload.account_type !== 'person') {
      throw new TunnusTokenError(
        'agent_token',
        'Agent accounts cannot use PTV through this endpoint.',
      );
    }
    return {
      sub: payload.sub,
      issuer,
      clientId: typeof payload.client_id === 'string' ? payload.client_id : undefined,
      scope: typeof payload.scope === 'string' ? payload.scope : '',
    };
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

/** Refuses approve/apply/publish tools for a gateway (Tunnus) session. */
export function assertToolAllowedForSource(
  toolName: string,
  via: 'local' | 'tunnus' | undefined,
): void {
  if (via === 'tunnus' && TUNNUS_REFUSED_TOOLS.has(toolName)) throw new TunnusRefusedToolError();
}
