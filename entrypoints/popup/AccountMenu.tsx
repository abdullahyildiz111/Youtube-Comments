import { useEffect, useRef, useState } from 'react';
import type { AccountMessage, AccountState, AccountStatus } from '@/lib/account';
import { fill, useUiText, type UiCopy } from '@/lib/ui-text';
import { LegalLinks } from './LegalLinks';

interface AccountMenuProps {
  account: Exclude<AccountState, { kind: 'off' }>;
  busy: boolean;
  error: string | null;
  onAction: (action: AccountMessage['action']) => void;
}

function AccountIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M12 3a5 5 0 1 0 0 10 5 5 0 0 0 0-10Zm0 2a3 3 0 1 1 0 6 3 3 0 0 1 0-6Zm0 10c-4.4 0-8 2.4-8 5.5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1C20 17.4 16.4 15 12 15Zm0 2c2.9 0 5.2 1.2 5.8 2.5H6.2C6.8 18.2 9.1 17 12 17Z" />
    </svg>
  );
}

function usageLines({ used, limits }: AccountStatus, copy: UiCopy): string[] {
  if (limits.total !== undefined) {
    return [
      fill(copy.usedActions, { used: used.summaries + used.questions, limit: limits.total }),
    ];
  }
  return [
    fill(copy.usedSummaries, { used: used.summaries, limit: limits.summaries ?? 0 }),
    fill(copy.usedQuestions, { used: used.questions, limit: limits.questions ?? 0 }),
  ];
}

export function AccountMenu({ account, busy, error, onAction }: AccountMenuProps) {
  const { language, copy } = useUiText();
  const [open, setOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setDeleting(false);
  }, [open, account.kind]);

  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div className="account-anchor" ref={rootRef}>
      <button
        type="button"
        className={`icon-button${account.kind === 'signed-in' ? ' is-signed-in' : ''}`}
        aria-label={copy.account}
        aria-expanded={open}
        title={account.kind === 'signed-in' ? account.status.email : copy.account}
        onClick={() => setOpen((current) => !current)}
      >
        <AccountIcon />
      </button>
      {open && (
        <div className="account-menu">
          {account.kind === 'signed-in' ? (
            <>
              <strong className="account-email">{account.status.email}</strong>
              <span className="account-plan">
                {account.status.plan === 'paid' ? copy.paidPlan : copy.freePlan}
              </span>
              <ul>
                {usageLines(account.status, copy).map((line) => (
                  <li key={line}>{line}</li>
                ))}
              </ul>
              <small>
                {fill(copy.resetsOn, {
                  date: new Date(account.status.resetsAt).toLocaleDateString(language, {
                    day: 'numeric',
                    month: 'long',
                    timeZone: 'UTC',
                  }),
                })}
              </small>
              {account.status.billing === 'buy' && (
                <>
                  <small>{copy.upgradeHint}</small>
                  <button
                    type="button"
                    className="primary-button"
                    disabled={busy}
                    onClick={() => onAction('checkout')}
                  >
                    {copy.upgrade}
                  </button>
                </>
              )}
              {account.status.billing === 'manage' && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => onAction('portal')}
                >
                  {copy.manageSubscription}
                </button>
              )}
              {deleting ? (
                <div className="account-delete" role="alertdialog" aria-label={copy.deleteAccount}>
                  <p>
                    {copy.deleteWarning}
                    {account.status.billing === 'manage' && ` ${copy.deletePaidWarning}`}
                  </p>
                  <button
                    type="button"
                    className="secondary-button is-danger"
                    disabled={busy}
                    onClick={() => onAction('delete')}
                  >
                    {copy.deleteAccount}
                  </button>
                  <button
                    type="button"
                    className="secondary-button"
                    disabled={busy}
                    onClick={() => setDeleting(false)}
                  >
                    {copy.cancel}
                  </button>
                </div>
              ) : (
                <div className="account-links">
                  <button
                    type="button"
                    className="text-button"
                    onClick={() => {
                      setOpen(false);
                      onAction('sign-out');
                    }}
                  >
                    {copy.signOut}
                  </button>
                  <button type="button" className="text-button" onClick={() => setDeleting(true)}>
                    {copy.deleteAccount}
                  </button>
                </div>
              )}
            </>
          ) : (
            <>
              <p>{copy.signInForAi}</p>
              <button
                type="button"
                className="primary-button"
                disabled={busy}
                onClick={() => onAction('sign-in')}
              >
                {copy.signInWithGoogle}
              </button>
            </>
          )}
          {error && <p className="account-error">{error}</p>}
          <LegalLinks copy={copy} />
        </div>
      )}
    </div>
  );
}
