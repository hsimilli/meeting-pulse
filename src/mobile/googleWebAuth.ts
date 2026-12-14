export const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  '257780019984-du1dml4dhbkdib9cbren2lqvo4c7m1vd.apps.googleusercontent.com';

const OAUTH_STATE_KEY = 'mp_mobile_oauth_state_v2';

export interface MobileTokenResult {
  accessToken: string;
  expiresAt: number;
  email: string;
}

export function getCanonicalRedirectUri(): string {
  const { origin, pathname } = window.location;
  if (pathname === '/' || pathname === '/index.html') {
    return `${origin}/`;
  }
  if (pathname === '/meeting-pulse' || pathname === '/meeting-pulse/index.html') {
    return `${origin}/meeting-pulse/`;
  }
  if (pathname.endsWith('/index.html')) {
    return `${origin}${pathname.slice(0, -'index.html'.length)}`;
  }
  return `${origin}${pathname.endsWith('/') ? pathname : `${pathname}/`}`;
}

function saveOAuthState(state: string): void {
  try {
    localStorage.setItem(
      OAUTH_STATE_KEY,
      JSON.stringify({ state, createdAt: Date.now() })
    );
  } catch {
    // Fallback if storage is restricted
  }
}

function readAndClearOAuthState(): string | null {
  try {
    const raw = localStorage.getItem(OAUTH_STATE_KEY);
    localStorage.removeItem(OAUTH_STATE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { state?: string; createdAt?: number };
    if (!parsed.state || !parsed.createdAt) return null;
    if (Date.now() - parsed.createdAt > 10 * 60_000) return null;
    return parsed.state;
  } catch {
    return null;
  }
}

export function startGoogleWebSignIn(
  webClientId = DEFAULT_GOOGLE_WEB_CLIENT_ID,
  options?: { loginHint?: string }
): void {
  const clientId = (webClientId || DEFAULT_GOOGLE_WEB_CLIENT_ID).trim();
  if (!clientId) {
    throw new Error('Enter a Google Web OAuth Client ID first.');
  }

  const stateBytes = new Uint8Array(16);
  crypto.getRandomValues(stateBytes);
  const state = Array.from(stateBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  saveOAuthState(state);

  const redirectUri = getCanonicalRedirectUri();
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set(
    'scope',
    'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/userinfo.email'
  );
  if (options?.loginHint) {
    authUrl.searchParams.set('login_hint', options.loginHint);
    authUrl.searchParams.set('prompt', 'consent');
  } else {
    authUrl.searchParams.set('prompt', 'select_account consent');
  }
  authUrl.searchParams.set('state', state);

  window.location.assign(authUrl.toString());
}

export async function attemptSilentGoogleRefresh(
  webClientId = DEFAULT_GOOGLE_WEB_CLIENT_ID,
  loginHint?: string
): Promise<MobileTokenResult | null> {
  if (typeof document === 'undefined' || typeof window === 'undefined') {
    return null;
  }
  const clientId = (webClientId || DEFAULT_GOOGLE_WEB_CLIENT_ID).trim();
  if (!clientId) return null;

  const stateBytes = new Uint8Array(16);
  crypto.getRandomValues(stateBytes);
  const expectedState = Array.from(stateBytes, (b) => b.toString(16).padStart(2, '0')).join('');

  const redirectUri = getCanonicalRedirectUri();
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set(
    'scope',
    'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/userinfo.email'
  );
  authUrl.searchParams.set('prompt', 'none');
  authUrl.searchParams.set('state', expectedState);
  if (loginHint) {
    authUrl.searchParams.set('login_hint', loginHint);
  }

  return new Promise<MobileTokenResult | null>((resolve) => {
    let settled = false;
    const iframe = document.createElement('iframe');
    iframe.style.display = 'none';
    iframe.setAttribute('aria-hidden', 'true');

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      clearTimeout(timeoutId);
      if (iframe.parentNode) {
        iframe.parentNode.removeChild(iframe);
      }
    };

    const finish = (result: MobileTokenResult | null) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      const data = event.data as { type?: string; hash?: string } | null;
      if (!data || data.type !== 'mp-silent-oauth') return;

      const rawHash = (data.hash || '').replace(/^#/, '');
      const hashParams = new URLSearchParams(rawHash);
      const accessToken = hashParams.get('access_token');
      const returnedState = hashParams.get('state');
      if (!accessToken || returnedState !== expectedState) {
        finish(null);
        return;
      }

      const expiresIn = Number(hashParams.get('expires_in') || '3600');
      void fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
        headers: { Authorization: `Bearer ${accessToken}` }
      })
        .then(async (resp) => {
          if (!resp.ok) {
            finish(null);
            return;
          }
          const json = (await resp.json()) as { email?: string };
          const email = (json.email || loginHint || '').trim().toLowerCase();
          if (!email) {
            finish(null);
            return;
          }
          finish({
            accessToken,
            expiresAt: Date.now() + expiresIn * 1000,
            email
          });
        })
        .catch(() => finish(null));
    };

    const timeoutId = window.setTimeout(() => finish(null), 5000);
    window.addEventListener('message', onMessage);
    iframe.src = authUrl.toString();
    document.body.appendChild(iframe);
  });
}

export async function consumeGoogleWebRedirect(): Promise<MobileTokenResult | null> {
  const rawHash = window.location.hash.replace(/^#/, '');
  const rawSearch = window.location.search.replace(/^\?/, '');

  const hashParams = new URLSearchParams(rawHash);
  const searchParams = new URLSearchParams(rawSearch);

  const oauthError = hashParams.get('error') || searchParams.get('error');
  const oauthErrorDesc =
    hashParams.get('error_description') || searchParams.get('error_description');

  if (oauthError) {
    window.history.replaceState(null, '', getCanonicalRedirectUri());
    readAndClearOAuthState();
    throw new Error(
      oauthError === 'access_denied'
        ? 'Google sign-in was cancelled or blocked.'
        : `Google sign-in error (${oauthError})${oauthErrorDesc ? `: ${oauthErrorDesc}` : ''}`
    );
  }

  const accessToken = hashParams.get('access_token');
  if (!accessToken) {
    return null;
  }

  const expiresIn = Number(hashParams.get('expires_in') || '3600');
  const returnedState = hashParams.get('state');
  const expectedState = readAndClearOAuthState();

  // Clean URL fragment right away
  window.history.replaceState(null, '', getCanonicalRedirectUri());

  if (expectedState && returnedState !== expectedState) {
    throw new Error('Google sign-in state mismatch. Please tap Sign in with Google again.');
  }

  const userResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  if (!userResp.ok) {
    const errBody = await userResp.text().catch(() => '');
    throw new Error(`Failed to fetch Google user info (${userResp.status}): ${errBody}`);
  }

  const json = (await userResp.json()) as { email?: string };
  const email = (json.email || '').trim().toLowerCase();
  if (!email) {
    throw new Error('Could not read Google account email.');
  }

  return {
    accessToken,
    expiresAt: Date.now() + expiresIn * 1000,
    email
  };
}
