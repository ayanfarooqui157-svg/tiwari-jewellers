const GMAIL_REGEX = /^[a-z0-9](?:[a-z0-9.]*[a-z0-9])?(?:\+[a-z0-9._-]+)?@gmail\.com$/i;

export function isValidGmail(email = '') {
  const clean = String(email).trim().toLowerCase();
  if (!clean || clean.length > 100) return false;
  const [localPart] = clean.split('@');
  if (!localPart || localPart.split('+')[0].includes('..')) return false;
  return GMAIL_REGEX.test(clean);
}
