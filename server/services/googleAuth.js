import { config } from '../config/index.js';
import { isValidGmail } from '../utils/validation.js';

const GOOGLE_ISSUERS = new Set(['accounts.google.com', 'https://accounts.google.com']);

export async function verifyGoogleIdToken(credential, options = {}) {
  const clientId = options.clientId ?? config.google?.clientId;
  const fetchImpl = options.fetchImpl || globalThis.fetch;

  if (!clientId) {
    const err = new Error('Google Sign-In is not configured on the server (missing GOOGLE_CLIENT_ID).');
    err.status = 503;
    throw err;
  }

  if (!credential || typeof credential !== 'string') {
    const err = new Error('Google credential token is required.');
    err.status = 400;
    throw err;
  }

  const res = await fetchImpl(
    `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(credential)}`,
    { signal: AbortSignal.timeout(5000) }
  );

  const payload = await res.json().catch(() => ({}));
  if (!res.ok || payload.error) {
    const err = new Error(payload.error_description || 'Invalid Google authentication token.');
    err.status = 401;
    throw err;
  }

  if (payload.aud !== clientId) {
    const err = new Error('Google token audience mismatch.');
    err.status = 401;
    throw err;
  }

  if (!GOOGLE_ISSUERS.has(payload.iss)) {
    const err = new Error('Invalid Google token issuer.');
    err.status = 401;
    throw err;
  }

  if (Number(payload.exp || 0) * 1000 <= Date.now()) {
    const err = new Error('Google sign-in token has expired. Please try again.');
    err.status = 401;
    throw err;
  }

  const emailVerified = payload.email_verified === true || payload.email_verified === 'true';
  const email = String(payload.email || '').trim().toLowerCase();

  if (!emailVerified || !email) {
    const err = new Error('Your Google account email must be verified.');
    err.status = 400;
    throw err;
  }

  const adminEmail = (config.admin?.email || 'tiwarijewellersdholpur@gmail.com').toLowerCase().trim();
  if (email !== adminEmail && !isValidGmail(email)) {
    const err = new Error('Please sign in with a valid @gmail.com Google account.');
    err.status = 400;
    throw err;
  }

  return {
    email,
    name: payload.name || email.split('@')[0],
    googleSub: payload.sub || '',
    picture: payload.picture || ''
  };
}
