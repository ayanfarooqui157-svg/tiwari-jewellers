/**
 * Tiwari Jewellers - API Endpoint and Base URL Manager
 * 
 * In local development:
 *   If VITE_API_URL is unset, relative paths like '/api/products' are routed
 *   through Vite's proxy configured in vite.config.js to http://localhost:5000.
 * 
 * In production (e.g., deployed to Vercel with backend on Render):
 *   VITE_API_URL contains the live Render backend URL (e.g. 'https://tiwari-jewellers-api.onrender.com').
 *   All requests are automatically prefixed with VITE_API_URL.
 */

export const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '');

export const DEFAULT_PRODUCT_IMAGE =
  'https://images.unsplash.com/photo-1605100804763-247f67b3557e?auto=format&fit=crop&w=900&q=80';

const EXTERNAL_OR_DATA_URL_PATTERN = /^(https?:\/\/|data:|blob:|\/\/)/i;

/**
 * Resolves a full endpoint URL for any API request or asset.
 * @param {string} endpoint - Path like '/api/products' or '/uploads/item.jpg'
 * @returns {string} Fully qualified or relative URL
 */
export function getApiUrl(endpoint = '') {
  if (!endpoint) return API_BASE_URL;
  const trimmed = String(endpoint).trim();
  if (!trimmed) return API_BASE_URL;
  if (EXTERNAL_OR_DATA_URL_PATTERN.test(trimmed)) {
    return trimmed;
  }
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

/**
 * Resolves an image source (including '/uploads/...' paths) against API_BASE_URL.
 * @param {string} src - Image path or URL
 * @param {string} [fallback] - Fallback image URL when src is empty
 * @returns {string}
 */
export function getImageUrl(src, fallback = DEFAULT_PRODUCT_IMAGE) {
  if (typeof src !== 'string') return fallback;
  const trimmed = src.trim();
  if (!trimmed) return fallback;
  if (EXTERNAL_OR_DATA_URL_PATTERN.test(trimmed)) {
    return trimmed;
  }
  const normalized = trimmed.startsWith('/') ? trimmed : `/${trimmed}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

/**
 * Returns the resolved list of non-empty product image URLs, with a safe fallback.
 * @param {object} product
 * @param {string} [fallback]
 * @returns {string[]}
 */
export function getProductImages(product, fallback = DEFAULT_PRODUCT_IMAGE) {
  const candidates = [];
  if (Array.isArray(product?.images)) {
    candidates.push(...product.images);
  } else if (typeof product?.images === 'string') {
    candidates.push(product.images);
  }
  if (typeof product?.image === 'string') {
    candidates.push(product.image);
  }

  const resolved = candidates
    .map((img) => (typeof img === 'string' ? img.trim() : ''))
    .filter(Boolean)
    .map((img) => getImageUrl(img, ''));

  const unique = [...new Set(resolved.filter(Boolean))];
  return unique.length > 0 ? unique : [fallback];
}

/**
 * Returns the primary resolved image URL for a product.
 * @param {object} product
 * @param {string} [fallback]
 * @returns {string}
 */
export function getProductPrimaryImage(product, fallback = DEFAULT_PRODUCT_IMAGE) {
  return getProductImages(product, fallback)[0];
}

const GMAIL_REGEX = /^[a-z0-9](?:[a-z0-9.]*[a-z0-9])?(?:\+[a-z0-9._-]+)?@gmail\.com$/i;

/**
 * Checks whether an email is a syntactically valid Gmail address.
 * @param {string} email
 * @returns {boolean}
 */
export function isValidGmail(email = '') {
  const clean = String(email).trim().toLowerCase();
  if (!clean || clean.length > 100) return false;
  const [localPart] = clean.split('@');
  if (!localPart || localPart.split('+')[0].includes('..')) return false;
  return GMAIL_REGEX.test(clean);
}

/**
 * Enhanced fetch helper that automatically prepends API_BASE_URL when defined.
 * @param {string|Request} input
 * @param {RequestInit} [init]
 * @returns {Promise<Response>}
 */
export function apiFetch(input, init) {
  if (typeof input === 'string') {
    return fetch(getApiUrl(input), init);
  }
  return fetch(input, init);
}

export default getApiUrl;

