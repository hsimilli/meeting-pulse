import * as crypto from 'crypto';
import * as http from 'http';
import { OAuthTokens } from '../shared/types';

export {
  extractMeetingLink,
  fetchGoogleEvents,
  listGoogleCalendars,
  mergeMultiAccountEvents,
  parseGoogleEvent
} from '../shared/calendarApi';
export type { GoogleRawAttendee, GoogleRawEvent } from '../shared/calendarApi';

export function parseGoogleClientCredentialsJson(jsonText: string): {
  clientId: string;
  clientSecret: string;
} {
  const parsed = JSON.parse(jsonText) as {
    installed?: { client_id?: string; client_secret?: string };
    web?: { client_id?: string; client_secret?: string };
  };
  const block = parsed.installed ?? parsed.web;
  if (!block?.client_id) {
    throw new Error('JSON file does not contain installed.client_id or web.client_id.');
  }
  return {
    clientId: block.client_id.trim(),
    clientSecret: (block.client_secret ?? '').trim()
  };
}

function base64Url(buf: Buffer): string {
  return buf
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit,
  timeoutMs = 15_000
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

export async function authenticateWithGoogleOAuth(
  clientId: string,
  clientSecret: string,
  openExternalUrl: (url: string) => Promise<void> | void,
  signal?: AbortSignal,
  loginHint?: string
): Promise<{ tokens: OAuthTokens; email: string }> {
  if (!clientId.trim()) {
    throw new Error('Google OAuth Client ID is not configured.');
  }
  if (signal?.aborted) {
    throw new Error('Sign-in was cancelled.');
  }

  const codeVerifier = base64Url(crypto.randomBytes(32));
  const codeChallenge = base64Url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = base64Url(crypto.randomBytes(16));

  const { code, redirectUri } = await new Promise<{ code: string; redirectUri: string }>(
    (resolve, reject) => {
      let settled = false;
      let boundRedirectUri = '';

      const cleanup = () => {
        clearTimeout(timeout);
        signal?.removeEventListener('abort', onAbort);
        server.close();
      };

      const onAbort = () => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Sign-in was cancelled.'));
        }
      };

      signal?.addEventListener('abort', onAbort, { once: true });

      const server = http.createServer((req, res) => {
        if (!req.url) return;
        const url = new URL(req.url, 'http://127.0.0.1');
        if (url.pathname !== '/oauth2callback') {
          res.writeHead(404);
          res.end('Not found');
          return;
        }

        const errorParam = url.searchParams.get('error');
        const returnedState = url.searchParams.get('state');
        const authCode = url.searchParams.get('code');

        if (errorParam || !authCode || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(
            '<html><body style="font-family:Segoe UI,sans-serif;background:#0f172a;color:#f8fafc;padding:40px;"><h2>Sign-in could not be completed</h2><p>You can close this tab and retry in MeetingPulse.</p></body></html>'
          );
          if (!settled) {
            settled = true;
            cleanup();
            if (errorParam === 'access_denied') {
              reject(new Error('Sign-in was cancelled in your browser.'));
            } else {
              reject(new Error(errorParam || 'OAuth state mismatch or missing code.'));
            }
          }
          return;
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          '<html><body style="font-family:Segoe UI,sans-serif;background:#0b101b;color:#f8fafc;padding:40px;text-align:center;"><h2>Connected to MeetingPulse</h2><p style="color:#94a3b8;">Google Workspace Calendar access is active. You can close this tab.</p></body></html>'
        );

        if (!settled) {
          settled = true;
          cleanup();
          resolve({ code: authCode, redirectUri: boundRedirectUri });
        }
      });

      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(new Error('Google sign-in timed out after 3 minutes.'));
        }
      }, 180_000);

      server.listen(0, '127.0.0.1', () => {
        const address = server.address();
        if (!address || typeof address === 'string') {
          if (!settled) {
            settled = true;
            cleanup();
            reject(new Error('Failed to start local OAuth callback listener.'));
          }
          return;
        }
        boundRedirectUri = `http://127.0.0.1:${address.port}/oauth2callback`;

        const authUrl = new URL('https://accounts.google.com/o/oauth2/v2/auth');
        authUrl.searchParams.set('client_id', clientId.trim());
        authUrl.searchParams.set('redirect_uri', boundRedirectUri);
        authUrl.searchParams.set('response_type', 'code');
        authUrl.searchParams.set(
          'scope',
          'openid https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/calendar.calendarlist.readonly https://www.googleapis.com/auth/userinfo.email'
        );
        authUrl.searchParams.set('code_challenge', codeChallenge);
        authUrl.searchParams.set('code_challenge_method', 'S256');
        authUrl.searchParams.set('access_type', 'offline');
        if (loginHint?.trim()) {
          authUrl.searchParams.set('login_hint', loginHint.trim());
          authUrl.searchParams.set('prompt', 'consent');
        } else {
          authUrl.searchParams.set('prompt', 'select_account consent');
        }
        authUrl.searchParams.set('state', state);

        Promise.resolve(openExternalUrl(authUrl.toString())).catch((err) => {
          if (!settled) {
            settled = true;
            cleanup();
            reject(err);
          }
        });
      });

      server.on('error', (err) => {
        if (!settled) {
          settled = true;
          cleanup();
          reject(err);
        }
      });
    }
  );

  const body = new URLSearchParams({
    client_id: clientId.trim(),
    code,
    code_verifier: codeVerifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri
  });
  if (clientSecret.trim()) {
    body.set('client_secret', clientSecret.trim());
  }

  const tokenResp = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!tokenResp.ok) {
    const errText = await tokenResp.text();
    if (errText.includes('invalid_client')) {
      throw new Error('Google OAuth Client ID/Secret is invalid or misconfigured.');
    }
    throw new Error(`Token exchange failed (${tokenResp.status}): ${errText}`);
  }

  const tokenJson = (await tokenResp.json()) as {
    access_token: string;
    refresh_token?: string;
    id_token?: string;
    expires_in: number;
    scope?: string;
  };

  const tokens: OAuthTokens = {
    accessToken: tokenJson.access_token,
    refreshToken: tokenJson.refresh_token,
    idToken: tokenJson.id_token,
    expiresAt: Date.now() + tokenJson.expires_in * 1000,
    scope: tokenJson.scope
  };

  const userResp = await fetchWithTimeout('https://www.googleapis.com/oauth2/v2/userinfo', {
    headers: { Authorization: `Bearer ${tokens.accessToken}` }
  });
  let email = '';
  if (userResp.ok) {
    const userJson = (await userResp.json()) as { email?: string };
    email = userJson.email ?? '';
  }

  return { tokens, email };
}

export async function refreshGoogleAccessToken(
  tokens: OAuthTokens,
  clientId: string,
  clientSecret: string
): Promise<OAuthTokens> {
  if (!tokens.refreshToken) {
    throw new Error('No refresh token available. Please sign in again.');
  }

  const body = new URLSearchParams({
    client_id: clientId.trim(),
    refresh_token: tokens.refreshToken,
    grant_type: 'refresh_token'
  });
  if (clientSecret.trim()) {
    body.set('client_secret', clientSecret.trim());
  }

  const resp = await fetchWithTimeout('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString()
  });

  if (!resp.ok) {
    const text = await resp.text();
    throw new Error(`Failed to refresh Google token (${resp.status}): ${text}`);
  }

  const json = (await resp.json()) as {
    access_token: string;
    id_token?: string;
    expires_in: number;
    scope?: string;
  };

  return {
    accessToken: json.access_token,
    refreshToken: tokens.refreshToken,
    idToken: json.id_token ?? tokens.idToken,
    expiresAt: Date.now() + json.expires_in * 1000,
    scope: json.scope ?? tokens.scope
  };
}
