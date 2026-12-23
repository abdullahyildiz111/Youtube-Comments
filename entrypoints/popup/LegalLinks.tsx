import { getSiteUrl } from '@/lib/backend';
import type { UiCopy } from '@/lib/ui-text';

export function LegalLinks({ copy }: { copy: UiCopy }) {
  const privacy = getSiteUrl('/privacy');
  const terms = getSiteUrl('/terms');
  if (!privacy || !terms) return null;
  return (
    <p className="legal-links">
      <a href={privacy} target="_blank" rel="noreferrer">
        {copy.privacyPolicy}
      </a>
      <a href={terms} target="_blank" rel="noreferrer">
        {copy.terms}
      </a>
    </p>
  );
}
