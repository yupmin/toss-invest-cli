import { ENV_KEYS, loadEnvFile, readEnv } from './env.js';

export const DEFAULT_API_BASE_URL = 'https://openapi.tossinvest.com';

function normalizeBaseUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new Error(`${ENV_KEYS.apiBaseUrl} must be a valid URL, got '${raw}'.`);
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`${ENV_KEYS.apiBaseUrl} must use http or https, got '${url.protocol}'.`);
  }
  if (url.username !== '' || url.password !== '') {
    throw new Error(`${ENV_KEYS.apiBaseUrl} must not include credentials.`);
  }
  const path = url.pathname.replace(/\/$/, '');
  return `${url.origin}${path}`;
}

/**
 * Open API base URL for REST calls and OAuth token issue (`/oauth2/token`).
 * Defaults to production when `TOSS_INVEST_API_BASE_URL` is unset.
 */
export function loadApiBaseUrl(dir: string): string {
  loadEnvFile(dir);
  const value = readEnv(ENV_KEYS.apiBaseUrl);
  if (value === undefined) {
    return DEFAULT_API_BASE_URL;
  }
  return normalizeBaseUrl(value);
}