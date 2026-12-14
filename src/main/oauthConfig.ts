import * as fs from 'fs';
import * as path from 'path';
import { AppSettings } from '../shared/types';

export interface BundledOAuthConfig {
  clientId: string;
  clientSecret: string;
}

export interface ResolvedOAuthCredentials {
  clientId: string;
  clientSecret: string;
  source: 'custom' | 'bundled' | 'none';
}

function parseOAuthConfigObject(raw: unknown): BundledOAuthConfig | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as {
    clientId?: string;
    clientSecret?: string;
    installed?: { client_id?: string; client_secret?: string };
    web?: { client_id?: string; client_secret?: string };
  };

  if (typeof obj.clientId === 'string' && obj.clientId.trim()) {
    return {
      clientId: obj.clientId.trim(),
      clientSecret: typeof obj.clientSecret === 'string' ? obj.clientSecret.trim() : ''
    };
  }

  const block = obj.installed ?? obj.web;
  if (block && typeof block.client_id === 'string' && block.client_id.trim()) {
    return {
      clientId: block.client_id.trim(),
      clientSecret: typeof block.client_secret === 'string' ? block.client_secret.trim() : ''
    };
  }

  return null;
}

export function loadBundledOAuthConfig(
  searchDirs?: string[],
  env: NodeJS.ProcessEnv = process.env
): BundledOAuthConfig {
  const envClientId = env.MEETINGPULSE_GOOGLE_CLIENT_ID?.trim();
  if (envClientId) {
    return {
      clientId: envClientId,
      clientSecret: env.MEETINGPULSE_GOOGLE_CLIENT_SECRET?.trim() ?? ''
    };
  }

  const dirs = searchDirs ?? [
    typeof process.resourcesPath === 'string' ? process.resourcesPath : '',
    path.resolve(__dirname, '..', '..', 'build'),
    path.resolve(__dirname, '..', '..')
  ];

  for (const dir of dirs) {
    if (!dir) continue;
    const candidate = path.join(dir, 'oauth.config.json');
    try {
      if (!fs.existsSync(candidate)) continue;
      const content = fs.readFileSync(candidate, 'utf8');
      const parsed = parseOAuthConfigObject(JSON.parse(content));
      if (parsed && parsed.clientId) {
        return parsed;
      }
    } catch {
      // Ignore malformed config and continue checking fallbacks
    }
  }

  return { clientId: '', clientSecret: '' };
}

export function resolveOAuthCredentials(
  settings: Pick<AppSettings, 'googleClientId' | 'googleClientSecret'>,
  bundled: BundledOAuthConfig
): ResolvedOAuthCredentials {
  if (settings.googleClientId.trim()) {
    return {
      clientId: settings.googleClientId.trim(),
      clientSecret: settings.googleClientSecret.trim(),
      source: 'custom'
    };
  }

  if (bundled.clientId.trim()) {
    return {
      clientId: bundled.clientId.trim(),
      clientSecret: bundled.clientSecret.trim(),
      source: 'bundled'
    };
  }

  return {
    clientId: '',
    clientSecret: '',
    source: 'none'
  };
}
