# Tunnus sign-in on /mcp (Toolhub gateway)

ptv-mcp accepts a Tunnus access token on `POST /mcp` so that the Toolhub gateway can call it.

## Settings

| Setting | Value |
|---|---|
| `OIDC_ISSUER` | The Tunnus issuer, exactly as Tunnus lists it. Must match the token's `iss`. |
| `MCP_PUBLIC_URL` | This server's public base address, without `/mcp`. It stays as it is: PTV's own tokens and the OIDC callback use it. |
| `MCP_GATEWAY_CLIENT_IDS` | Comma-separated Tunnus client ids allowed to use the gateway, e.g. `toolhub-gateway`. Empty (the default) turns the gateway off. |

Keys come from the issuer's discovery document (`jwks_uri`), read on first use.

## Gateway provider entry (in the Toolhub gateway)

- `clientId`: the clientId of the Toolhub gateway's PTV provider entry. It goes in `MCP_GATEWAY_CLIENT_IDS`. It is not the browser sign-in client of this app.
- `resource`: `<MCP_PUBLIC_URL>/mcp`, exactly. Tunnus's allowed list must hold this address.
- `scope`: `openid offline_access mcp`.

## What a Tunnus token must carry

- `aud` exactly one value: `<MCP_PUBLIC_URL>/mcp`, the address clients call. A token for `MCP_PUBLIC_URL` without `/mcp`, or for several addresses, is refused.
- `typ` `at+jwt` (an access token, RFC 9068).
- `client_id` on `MCP_GATEWAY_CLIENT_IDS`.
- `scope` containing `mcp`.
- `exp` and `sub`, and a valid signature from the issuer's keys.
- No `account_type` other than `person`. Agents are refused.

## Who it works for

- The person is found by the token's exact issuer and subject. Email is never used.
- The person must be linked to exactly one organisation (membership), and pass the same sign-in checks as PTV's own sign-in.
- The environment and API versions come from the organisation's PTV settings. With no write key, the session reads only (test environment, v11 when no setting exists).
- Several organisations, or several write settings, are refused with a message to use the PTV web app.

## What a gateway session may call

- Reads and drafting proposals: see `TUNNUS_ALLOWED_TOOLS` in `src/mcp/tunnusAccess.ts`.
- Never: approve, apply, confirm a manual publish, export for manual publish, sign off. A person does these in PTV's web pages.
- Writes are also blocked in the write path itself (`resolveWriteAdapter`, `auditedApply`).

## Known and unchanged

- A role that came from a Tunnus group stays until the person's next PTV sign-in. A gateway-only user never triggers that refresh.
- Member references are derived from `JWT_SECRET`, the organisation and the signed-in user. They do not depend on the MCP session, so they stay the same across calls.
