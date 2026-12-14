export const DEFAULT_GOOGLE_WEB_CLIENT_ID =
  '257780019984-du1dml4dhbkdib9cbren2lqvo4c7m1vd.apps.googleusercontent.com';

const OAUTH_STATE_KEY = 'mp_mobile_oauth_state';

export interface MobileTokenResult {
  accessToken: string;
  expiresAt: number;
  email: string;
}

export function startGoogleWebSignIn(webClientId = DEFAULT_GOOGLE_WEB_CLIENT_ID): void {
  const clientId = (webClientId || DEFAULT_GOOGLE_WEB_CLIENT_ID).trim();
  if (!clientId) {
    throw new Error('Enter a Google Web OAuth Client ID first.');
  }

  const stateBytes = new Uint8Array(16);
  crypto.getRandomValues(stateBytes);
  const state = Array.from(stateBytes, (b) => b.toString(16).padStart(2, '0')).join('');
  sessionStorage.setItem(OAUTH_STATE_KEY, state);

  const redirectUri = `${window.location.origin}${window.location.pathname}`;
  const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
  authUrl.searchParams.set('client_id', clientId);
  authUrl.searchParams.set('redirect_uri', redirectUri);
  authUrl.searchParams.set('response_type', 'token');
  authUrl.searchParams.set(
    'scope',
    'https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/userinfo.email'
  );
  authUrl.searchParams.set('prompt', 'select_account consent');
  authUrl.searchParams.set('state', state);

  window.location.assign(authUrl.toString());
}

export async function consumeGoogleWebRedirect(): Promise<MobileTokenResult | null> {
  const hash = window.location.hash;
  if (!hash || !hash.includes('access_token=')) {
    return null;
  }

  const params = new URLSearchParams(hash.replace(/^#/, ''));
  const accessToken = params.get('access_token');
  const expiresIn = Number(params.get('expires_in') || '3600');
  const returnedState = params.get('state');
  const expectedState = sessionStorage.getItem(OAUTH_STATE_KEY);

  // Clean URL fragment right away
  window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`);
  sessionStorage.removeItem(OAUTH_STATE_KEY);

  if (!accessToken || (expectedState && returnedState !== expectedState)) {
    throw new Error('Google sign-in state mismatch or missing access token.');
  }

  const userResp = await fetch('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  let email = '';
  if (userResp.ok) {
    const json = (await userResp.json()) as { email?: string };
    email = (json.email || '').trim().toLowerCase();
  }
  if (!email) {
    throw new Error('Could not read Google account email.');
  }

  return {
    accessToken,
    expiresAt: Date.now() + expiresIn * 1000,
    email
  };
}
