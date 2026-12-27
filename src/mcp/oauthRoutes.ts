import type { FastifyInstance } from 'fastify';
import { isAllowedWithoutTenant, parseClientMetadata, type OAuthService } from './oauthService.js';
import type { AuthService } from '../auth/authService.js';
import { FixedWindowRateLimiter } from '../oidc/rateLimit.js';
import { rateLimitHook } from '../routes/rateLimitHook.js';
import type { TenantService } from '../tenants/tenantService.js';
import type { PtvAdapterConfigService } from '../credentials/ptvAdapterConfigService.js';

const LEGACY_RESOURCE_SUFFIX = '/mcp';

function isSupportedResource(resource: string | undefined, publicUrl: string): boolean {
  return (
    resource === undefined ||
    resource === publicUrl ||
    resource === publicUrl + LEGACY_RESOURCE_SUFFIX
  );
}

export interface McpOAuthRouteOptions {
  oauthService: OAuthService;
  authService: AuthService;
  publicUrl: string;
  tenantService: TenantService;
  adapterConfigService: PtvAdapterConfigService;
  /** Set when OIDC sign-in is configured: the sign-in page then shows an SSO button with this label. */
  oidcButtonLabel?: string;
  /** `AUTH_MODE=oidc`: the password form is shown only as a collapsed break-glass sign-in. */
  ssoOnly?: boolean;
  /**
   * With `ssoOnly`: whether `OIDC_BREAK_GLASS_EMAILS` is not empty. Without it, no password
   * can ever work, so no password form is rendered.
   */
  breakGlass?: boolean;
  /** POST /oauth/authorize attempts per client IP per minute. Default 30. */
  authorizeRateLimitPerMinute?: number;
}

export function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

/**
 * What the sign-in and connection pages show about the requesting client:
 * its registered name (or, for a CIMD client, the hostname of its client id),
 * and where the user will be sent back to.
 */
export function clientNotice(name: string | null, clientId: string, redirectUri: string): string {
  let appName = 'an unnamed application';
  if (name) {
    appName = name;
  } else {
    try {
      const url = new URL(clientId);
      if (url.protocol === 'https:') appName = url.hostname;
    } catch {
      // Not a URL: keep the generic label.
    }
  }

  let destination: string;
  try {
    const url = new URL(redirectUri);
    destination = url.host ? url.host : `${url.protocol} (an app on this device)`;
  } catch {
    destination = redirectUri;
  }

  return `<p>Application: <strong>${escapeHtml(appName)}</strong></p><p>After you continue, you are sent back to <strong>${escapeHtml(destination)}</strong>.</p>`;
}

/**
 * Validates a pending authorization request's parameters, as the consent
 * form carries them (`encodeAuthorizationRequest`): the same checks
 * `GET /oauth/authorize` makes, apart from `response_type`. Returns an error
 * message, or null when the request is valid. Also used by `/oidc/login`
 * to re-validate the request it is handed.
 */
export async function authorizationRequestError(
  q: Record<string, string | undefined>,
  oauthService: OAuthService,
  publicUrl: string,
): Promise<string | null> {
  if (!q.client_id || !q.redirect_uri || !q.code_challenge) {
    return 'response_type=code, client_id, redirect_uri and code_challenge are required';
  }
  if (!isSupportedResource(q.resource, publicUrl)) return 'Unsupported resource';
  if (!(await oauthService.validateClient(q.client_id, q.redirect_uri))) {
    return 'Unknown client or redirect_uri';
  }
  if (q.code_challenge_method !== 'S256') return 'Only S256 PKCE is supported';
  return null;
}

/** The consent form's hidden `oauth` field: the pending request's parameters, base64url-encoded. */
export function encodeAuthorizationRequest(q: Record<string, string | undefined>): string {
  const params = new URLSearchParams({
    client_id: q.client_id ?? '',
    redirect_uri: q.redirect_uri ?? '',
    code_challenge: q.code_challenge ?? '',
    code_challenge_method: 'S256',
    scope: q.scope ?? 'mcp',
    ...(q.resource ? { resource: q.resource } : {}),
    ...(q.state ? { state: q.state } : {}),
  });
  return Buffer.from(params.toString()).toString('base64url');
}

/** Inverse of `encodeAuthorizationRequest`; null when the value is not decodable. */
export function decodeAuthorizationRequest(encoded: string): Record<string, string> | null {
  try {
    return Object.fromEntries(
      new URLSearchParams(Buffer.from(encoded, 'base64url').toString('utf8')),
    );
  } catch {
    return null;
  }
}

/** Join an application-local path to the public URL, preserving a deployment prefix. */
export function publicPath(publicUrl: string, path: string): string {
  const basePath = new URL(publicUrl).pathname.replace(/\/+$/, '');
  return `${basePath}${path.startsWith('/') ? path : `/${path}`}` || '/';
}

export interface ConnectionSelectionDeps {
  oauthService: OAuthService;
  tenantService: TenantService;
}

/**
 * Where an authorization continues once the human is signed in (password
 * form or OIDC): the page that asks which organisation, environment and API
 * versions this OAuth connection represents. `q` is the decoded pending
 * request, already validated.
 */
export async function connectionSelectionPage(
  deps: ConnectionSelectionDeps,
  userId: string,
  q: Record<string, string>,
  publicUrl = 'http://localhost',
): Promise<string> {
  const clientId = q.client_id;
  const redirectUri = q.redirect_uri;
  const codeChallenge = q.code_challenge;
  if (!clientId || !redirectUri || !codeChallenge) {
    throw new Error('Invalid authorization request');
  }
  // Users without a membership can still read public PTV data.
  const memberships = await deps.tenantService.listTenantsForUser(userId);

  const client = await deps.oauthService.describeClient(clientId);

  const selectionToken = await deps.oauthService.createTenantSelectionToken(userId, {
    clientId,
    redirectUri,
    codeChallenge,
    ...(q.state ? { state: q.state } : {}),
    scope: q.scope ?? 'mcp',
  });

  const tenantOptions =
    memberships
      .map(
        (membership) =>
          `<option value="${escapeHtml(membership.tenantId)}">${escapeHtml(membership.tenantName)} (${escapeHtml(membership.tenantSlug)}) — ${escapeHtml(membership.role)}</option>`,
      )
      .join('') +
    // Value '' = no organisation: public, published data via v11, read-only.
    '<option value="">No organisation: public PTV data only (v11, read-only)</option>';

  return html(`
        <h1>Choose PTV connection</h1>
        ${clientNotice(client.name, clientId, redirectUri)}
        <p>Select the organisation, environment, and independently which API version handles reads and writes. You can select NONE for writes.</p>
        <form method="post" action="${escapeHtml(publicPath(publicUrl, '/oauth/authorize'))}">
          <input type="hidden" name="selection_token" value="${escapeHtml(selectionToken)}">
          <label>Organisation</label>
          <select name="tenant_id" id="tenant_id">${tenantOptions}</select>
          <label>Environment</label>
          <select name="environment" required>
            <option value="test">Test</option>
            <option value="production" selected>Production</option>
          </select>
          <label>Read API version</label>
          <select name="read_api_version" required>
            <option value="v11">v11</option>
            <option value="v12">v12</option>
          </select>
          <label>Write API version</label>
          <select name="write_api_version">
            <option value="">NONE — read-only</option>
            <option value="v11">v11</option>
            <option value="v12">v12</option>
          </select>
          <button type="submit">Continue</button>
        </form>
      `);
}

/** Headers that forbid framing a page. */
export function setFrameProtection(reply: { header: (name: string, value: string) => unknown }) {
  reply.header('content-security-policy', "frame-ancestors 'none'");
  reply.header('x-frame-options', 'DENY');
}

/**
 * The sign-in, connection and error pages. Inline CSS only (no scripts, no
 * external files). Phones get full-width controls of at least 44px and 16px
 * text (no zoom on focus); both colour schemes keep text, borders and buttons
 * at 4.5:1 or more.
 */
export function html(body: string) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>ptv-mcp login</title>
<style>
:root{color-scheme:light dark;--text:#1d1d22;--bg:#ffffff;--border:#767380;--accent:#5b21b6;--accent-text:#ffffff;--danger:#a4001d}
@media (prefers-color-scheme:dark){:root{--text:#e6e6ea;--bg:#16171d;--border:#8c8a96;--accent:#c084fc;--accent-text:#16171d;--danger:#fca5a5}}
*{box-sizing:border-box}
body{font:16px/1.5 system-ui,'Segoe UI',Roboto,sans-serif;color:var(--text);background:var(--bg);margin:0 auto;padding:1.5rem 1rem;max-width:420px;overflow-wrap:anywhere}
h1{font-size:1.5rem;line-height:1.2;margin:.25rem 0 1rem}
p{margin:.5rem 0}
code{overflow-wrap:anywhere}
label{display:block;font-weight:600;margin-top:1rem}
input,select{display:block;width:100%;max-width:100%;min-height:44px;font:inherit;font-size:16px;color:var(--text);background:var(--bg);margin:.35rem 0 0;padding:.5rem .75rem;border:1px solid var(--border);border-radius:6px}
button,a.sso{display:flex;align-items:center;justify-content:center;width:100%;min-height:44px;margin-top:1.25rem;padding:.6rem 1.2rem;font:inherit;font-weight:600;color:var(--accent-text);background:var(--accent);border:1px solid var(--accent);border-radius:6px;text-decoration:none;cursor:pointer}
a.sso{margin-top:.5rem}
a{color:var(--accent)}
details{margin-top:1.5rem}
summary{display:list-item;min-height:44px;padding:.5rem 0;cursor:pointer}
p.error{color:var(--danger);font-weight:600}
:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
@media (min-width:600px){body{padding:3rem 1.5rem}button,a.sso{width:auto;display:inline-flex}}
</style>
</head><body>${body}</body></html>`;
}

export async function mcpOAuthRoutes(
  app: FastifyInstance,
  options: McpOAuthRouteOptions,
): Promise<void> {
  // The sign-in and consent pages must not be framed (clickjacking).
  app.addHook('onSend', async (_request, reply, payload) => {
    if (String(reply.getHeader('content-type') ?? '').startsWith('text/html')) {
      setFrameProtection(reply);
    }
    return payload;
  });
  const authorizeLimit = rateLimitHook(
    new FixedWindowRateLimiter(options.authorizeRateLimitPerMinute ?? 30, 60_000),
    (reply) =>
      reply
        .code(429)
        .type('text/html')
        .send(html('<h1>Too many sign-in attempts</h1><p>Please wait a minute and try again.</p>')),
  );

  app.get('/.well-known/oauth-protected-resource', async (_req, reply) =>
    reply.send({
      resource: options.publicUrl,
      authorization_servers: [options.publicUrl],
      scopes_supported: ['mcp'],
      bearer_methods_supported: ['header'],
    }),
  );

  const authorizationServerMetadata = {
    issuer: options.publicUrl,
    authorization_endpoint: options.publicUrl + '/oauth/authorize',
    token_endpoint: options.publicUrl + '/oauth/token',
    registration_endpoint: options.publicUrl + '/oauth/register',
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: ['mcp'],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  };

  app.get('/.well-known/oauth-authorization-server', async (_req, reply) =>
    reply.send(authorizationServerMetadata),
  );

  // Some OAuth clients probe OIDC discovery even when the server implements
  // OAuth 2.0 rather than OpenID Connect. Expose the same authorization-server
  // metadata there for compatibility; this endpoint does not imply OIDC userinfo
  // or ID-token support.
  app.get('/.well-known/openid-configuration', async (_req, reply) =>
    reply.send(authorizationServerMetadata),
  );

  app.post<{ Body: Record<string, unknown> }>('/oauth/register', async (request, reply) => {
    try {
      const result = await options.oauthService.registerClient(parseClientMetadata(request.body));
      return reply.code(201).send(result);
    } catch (err) {
      return reply.badRequest(err instanceof Error ? err.message : 'Invalid client metadata');
    }
  });

  app.get<{ Querystring: Record<string, string | undefined> }>(
    '/oauth/authorize',
    async (request, reply) => {
      const q = request.query;
      if (q.response_type !== 'code') {
        return reply.badRequest(
          'response_type=code, client_id, redirect_uri and code_challenge are required',
        );
      }
      const error = await authorizationRequestError(q, options.oauthService, options.publicUrl);
      if (error) return reply.badRequest(error);

      const oauth = encodeAuthorizationRequest(q);
      const sso = options.oidcButtonLabel
        ? `<p><a class="sso" href="${escapeHtml(publicPath(options.publicUrl, '/oidc/login'))}?oauth=${oauth}">${escapeHtml(options.oidcButtonLabel)}</a></p>`
        : '';
      const passwordIntro =
        options.oidcButtonLabel && !options.ssoOnly
          ? '<p>or sign in with your ptv-mcp password:</p>'
          : '';
      const passwordForm = `
      <form method="post" action="${escapeHtml(publicPath(options.publicUrl, '/oauth/authorize'))}">
        <input type="hidden" name="oauth" value="${oauth}">
        <label>Email</label><input name="email" type="email" autocomplete="username" required>
        <label>Password</label><input name="password" type="password" autocomplete="current-password" required>
        <button type="submit">Sign in and authorize</button>
      </form>`;
      const passwordSection =
        options.ssoOnly && options.oidcButtonLabel
          ? options.breakGlass
            ? `<details><summary>Break-glass sign-in (administrators only)</summary>${passwordForm}</details>`
            : ''
          : `${passwordIntro}${passwordForm}`;
      const client = await options.oauthService.describeClient(q.client_id ?? '');

      return reply.type('text/html').send(
        html(`
      <h1>Sign in to ptv-mcp</h1>
      ${clientNotice(client.name, q.client_id ?? '', q.redirect_uri ?? '')}
      <p>This authorizes the MCP client to use your ptv-mcp account.</p>
      ${sso}
      ${passwordSection}
    `),
      );
    },
  );

  app.post<{
    Body: {
      oauth?: string;
      email?: string;
      password?: string;
      tenant_id?: string;
      environment?: string;
      read_api_version?: string;
      write_api_version?: string;
      selection_token?: string;
    };
  }>('/oauth/authorize', { preHandler: authorizeLimit }, async (request, reply) => {
    // Step 1: authenticate the human, then ask which tenant this OAuth
    // connection should represent. The tenant choice belongs to the OAuth
    // grant, not to the user's identity, so one user can authorize multiple
    // independent ChatGPT/Claude connections for different tenants.
    if (
      request.body.selection_token &&
      request.body.tenant_id !== undefined &&
      request.body.environment &&
      request.body.read_api_version
    ) {
      try {
        const selection = await options.oauthService.verifyTenantSelectionToken(
          request.body.selection_token,
        );
        const tenantId = request.body.tenant_id;
        const environment = request.body.environment;
        const readApiVersion = request.body.read_api_version;
        const writeApiVersion = request.body.write_api_version || null;
        if (environment !== 'test' && environment !== 'production')
          return reply.badRequest('Invalid PTV environment');

        if (tenantId === '') {
          // No organisation: public, published PTV data only.
          if (!isAllowedWithoutTenant(readApiVersion, writeApiVersion)) {
            return reply.badRequest(
              'Without an organisation only v11 reads are available (no writes)',
            );
          }
        } else {
          const memberships = await options.tenantService.listTenantsForUser(selection.userId);
          const membership = memberships.find((item) => item.tenantId === tenantId);
          if (!membership) return reply.badRequest('You are not a member of that organisation');

          // v11 published reads are a baseline capability. Ensure the default
          // config exists here as well as during account connection, so users who
          // connected v11 before the default was introduced are not blocked by a
          // stale tenant configuration.
          if (readApiVersion === 'v11') {
            await options.adapterConfigService.ensureV11ReadDefaults(membership.tenantId);
          }
          const configs = await options.adapterConfigService.list(membership.tenantId);
          const readConfig = configs.find(
            (item) =>
              item.environment === environment &&
              item.apiVersion === readApiVersion &&
              item.supportsRead,
          );
          const writeConfig = writeApiVersion
            ? configs.find(
                (item) =>
                  item.environment === environment &&
                  item.apiVersion === writeApiVersion &&
                  item.supportsWrite,
              )
            : undefined;
          if (!readConfig)
            return reply.badRequest(
              'That read PTV connection is not configured for this organisation',
            );
          if (writeApiVersion && !writeConfig)
            return reply.badRequest(
              'That write PTV connection is not configured for this organisation',
            );
        }

        const code = await options.oauthService.createAuthorizationCode(selection.userId, {
          clientId: selection.clientId,
          redirectUri: selection.redirectUri,
          codeChallenge: selection.codeChallenge,
          scope: selection.scope,
          ...(tenantId ? { tenantId } : {}),
          environment,
          readApiVersion,
          writeApiVersion,
        });
        const redirect = new URL(selection.redirectUri);
        redirect.searchParams.set('code', code);
        if (selection.state) redirect.searchParams.set('state', selection.state);
        redirect.searchParams.set('iss', options.publicUrl);
        return reply.redirect(redirect.toString());
      } catch (err) {
        request.log.error({ err }, 'OAuth PTV connection selection failed');
        return reply
          .type('text/html')
          .send(
            html(
              '<h1>Authorization failed</h1><p class="error">The PTV connection selection is no longer valid. Please restart the connection.</p>',
            ),
          );
      }
    }

    if (!request.body.oauth || !request.body.email || !request.body.password)
      return reply.badRequest('Login required');
    const q = decodeAuthorizationRequest(request.body.oauth);
    if (!q) return reply.badRequest('Invalid authorization request');

    try {
      if (!q.client_id || !q.redirect_uri || !q.code_challenge)
        return reply.badRequest('Invalid authorization request');
      if (!isSupportedResource(q.resource, options.publicUrl))
        return reply.badRequest('Unsupported resource');

      // Only identifies the user: this flow mints its own MCP OAuth tokens,
      // so it must not also open a web-UI session (see AuthService.login).
      const userId = await options.authService.verifyCredentials(
        request.body.email,
        request.body.password,
      );

      return reply
        .type('text/html')
        .send(await connectionSelectionPage(options, userId, q, options.publicUrl));
    } catch (err) {
      request.log.error({ err }, 'OAuth authorization failed');
      return reply
        .type('text/html')
        .send(
          html(
            '<h1>Sign-in failed</h1><p class="error">Invalid email or password.</p><p><a href="javascript:history.back()">Try again</a></p>',
          ),
        );
    }
  });

  app.post<{ Body: Record<string, string | undefined> }>('/oauth/token', async (request, reply) => {
    const b = request.body;
    if (
      b.grant_type === 'authorization_code' &&
      b.code &&
      b.client_id &&
      b.redirect_uri &&
      b.code_verifier
    ) {
      if (!isSupportedResource(b.resource, options.publicUrl)) {
        return reply.code(400).send({ error: 'invalid_target' });
      }
      try {
        return reply.send(
          await options.oauthService.exchangeCode(
            b.code,
            b.client_id,
            b.redirect_uri,
            b.code_verifier,
          ),
        );
      } catch {
        return reply.code(400).send({ error: 'invalid_grant' });
      }
    }
    if (b.grant_type === 'refresh_token' && b.refresh_token && b.client_id) {
      if (!isSupportedResource(b.resource, options.publicUrl)) {
        return reply.code(400).send({ error: 'invalid_target' });
      }
      try {
        return reply.send(await options.oauthService.refresh(b.refresh_token, b.client_id));
      } catch {
        return reply.code(400).send({ error: 'invalid_grant' });
      }
    }
    return reply.code(400).send({ error: 'invalid_request' });
  });
}
