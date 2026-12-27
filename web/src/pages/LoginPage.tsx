import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useNavigate, Link } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import { ApiError } from '../api/client';
import { appPath } from '../api/basePath';

interface OidcConfigState {
  /** The single sign-on button's label, or null when OIDC is off (`/oidc/config` is then a 404). */
  buttonLabel: string | null;
  /** `AUTH_MODE=oidc`: the password form is for break-glass accounts only. */
  ssoOnly: boolean;
  /** With `ssoOnly`: whether break-glass accounts exist. Only this boolean reaches the browser. */
  breakGlass: boolean;
}

function useOidcConfig(): OidcConfigState {
  const [config, setConfig] = useState<OidcConfigState>({
    buttonLabel: null,
    ssoOnly: false,
    breakGlass: false,
  });
  useEffect(() => {
    let cancelled = false;
    fetch(appPath('/oidc/config'))
      .then(async (res) =>
        res.ok
          ? ((await res.json()) as {
              buttonLabel?: unknown;
              ssoOnly?: unknown;
              breakGlass?: unknown;
            })
          : null,
      )
      .then((body) => {
        if (cancelled || typeof body?.buttonLabel !== 'string') return;
        setConfig({
          buttonLabel: body.buttonLabel,
          ssoOnly: body.ssoOnly === true,
          breakGlass: body.breakGlass === true,
        });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);
  return config;
}

function readOidcCode(): string | null {
  const match = /^#oidc=(.+)$/.exec(window.location.hash);
  if (!match?.[1]) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return null;
  }
}

export function LoginPage() {
  const { login, loginWithOidcCode } = useAuth();
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  // Password sign-in errors (shown inside the password form).
  const [error, setError] = useState<string | null>(null);
  // Single sign-on errors (shown once, outside the forms, so a collapsed form hides nothing).
  const [ssoError, setSsoError] = useState<string | null>(null);
  // The server's OIDC callback redirects here with a one-time code in the
  // fragment (never sent to a server); it is exchanged once for the session.
  const [oidcCode] = useState(readOidcCode);
  const oidcExchanged = useRef(false);
  const [submitting, setSubmitting] = useState(oidcCode !== null);
  const { buttonLabel: oidcButtonLabel, ssoOnly, breakGlass } = useOidcConfig();

  useEffect(() => {
    if (!oidcCode || oidcExchanged.current) return;
    oidcExchanged.current = true;
    window.history.replaceState(null, '', window.location.pathname);
    loginWithOidcCode(oidcCode)
      .then(() => navigate('/'))
      .catch((err: unknown) => {
        setSsoError(
          err instanceof ApiError && err.status === 423
            ? 'Account temporarily locked after too many failed attempts.'
            : 'Single sign-on failed. Please try again.',
        );
      })
      .finally(() => setSubmitting(false));
  }, [oidcCode, loginWithOidcCode, navigate]);

  async function handleSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await login(email, password);
      navigate('/');
    } catch (err) {
      if (err instanceof ApiError && err.status === 423) {
        setError('Account temporarily locked after too many failed attempts.');
      } else {
        setError('Invalid email or password.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  const passwordForm = (
    <form onSubmit={handleSubmit}>
      <p>
        <label htmlFor="email">Email</label>
        <br />
        <input
          id="email"
          type="email"
          required
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          style={{ width: '100%' }}
        />
      </p>
      <p>
        <label htmlFor="password">Password</label>
        <br />
        <input
          id="password"
          type="password"
          required
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          style={{ width: '100%' }}
        />
      </p>
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      <button type="submit" className="primary auth-submit" disabled={submitting}>
        {submitting ? 'Logging in…' : 'Log in'}
      </button>
    </form>
  );

  return (
    <div className="card auth-card">
      <h1>PTV MCP</h1>
      <p className="muted">
        Review and publish your parish's service descriptions in Suomi.fi Palvelutietovaranto.
      </p>
      {oidcButtonLabel && (
        <p>
          <a className="button primary sign-in-button" href={appPath('/oidc/login')}>
            {oidcButtonLabel}
          </a>
        </p>
      )}
      {ssoError && (
        <p className="error" role="alert">
          {ssoError}
        </p>
      )}
      {ssoOnly ? (
        <>
          {breakGlass && (
            <details>
              <summary className="muted">Break-glass sign-in (administrators only)</summary>
              {passwordForm}
            </details>
          )}
          <p className="muted">No access yet? Ask your organisation's administrator to add you.</p>
        </>
      ) : (
        <>
          <hr />
          {passwordForm}
          <p className="muted">
            No account? <Link to="/register">Register</Link>
          </p>
        </>
      )}
    </div>
  );
}
