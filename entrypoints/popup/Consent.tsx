import { useEffect, useState, type ReactNode } from 'react';
import { giveConsent, hasConsent } from '@/lib/consent';
import { DEFAULT_REPLY_LANGUAGE, getReplyLanguage } from '@/lib/settings';
import { uiText } from '@/lib/ui-text';
import { LegalLinks } from './LegalLinks';

/** Shows the extension only to people who agreed to what it reads and sends. */
export function ConsentGate({ children }: { children: ReactNode }) {
  const [agreed, setAgreed] = useState<boolean>();
  const [language, setLanguage] = useState(DEFAULT_REPLY_LANGUAGE);
  const copy = uiText(language);

  useEffect(() => {
    void Promise.all([hasConsent(), getReplyLanguage()]).then(([agreedBefore, stored]) => {
      setLanguage(stored);
      setAgreed(agreedBefore);
    });
  }, []);

  if (agreed === undefined) return null;
  if (agreed) return children;

  return (
    <main className="consent" lang={language} dir="auto">
      <h1>{copy.consentTitle}</h1>
      <p>{copy.consentRead}</p>
      <p>{copy.consentSend}</p>
      <p>{copy.consentAccount}</p>
      <p>
        <strong>{copy.consentPromise}</strong>
      </p>
      <LegalLinks copy={copy} />
      <div className="consent-actions">
        <button
          type="button"
          className="primary-button"
          onClick={() => void giveConsent().then(() => setAgreed(true))}
        >
          {copy.consentAgree}
        </button>
        <button type="button" className="text-button" onClick={() => window.close()}>
          {copy.consentDecline}
        </button>
      </div>
    </main>
  );
}
