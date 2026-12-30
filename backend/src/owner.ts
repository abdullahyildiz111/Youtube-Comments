import { createHash } from 'node:crypto';

/** SHA-256 of the exact address of the owner's Google account. */
export const OWNER_EMAIL_HASH = '8d52d197f390a79370168ca6e772f37709af96c2cb7c872c500d80d661803a24';

export function isOwnerEmail(email: unknown, expected = OWNER_EMAIL_HASH): boolean {
  return (
    typeof email === 'string' &&
    email.length > 0 &&
    createHash('sha256').update(email, 'utf8').digest('hex') === expected
  );
}
