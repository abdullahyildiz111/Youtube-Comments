import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { AccountMessage, AccountState, AccountStatus } from '@/lib/account';
import { fill, useUiText, type UiCopy } from '@/lib/ui-text';
import { AccountIcon } from './icons';
import { GoogleSignIn, type SignInProps } from './SignIn';

interface AccountPanelProps {
  busy: boolean;
  error: string | null;
  onAction: (action: AccountMessage['action']) => void;
}

interface AccountMenuProps extends AccountPanelProps {
  /** Unknown until the server has answered. The switches do not wait for it. */
  account: AccountState | undefined;
  signIn: SignInProps;
  /** The switches above the account, which work without one. */
  children: ReactNode;
}

// For a server that does not say yet what the paid plan has.
const PAID_ACTIONS = 5_000;

/** What the month allows and how much of it is gone, summaries first. */
export function usageMeters({ used, limits, unlimited }: AccountStatus, copy: UiCopy, language: string) {
  if (unlimited === true) return [];
  const meter = (template: string, count: number, limit = 0) => ({
    text: fill(template, {
      used: count.toLocaleString(language),
      limit: limit.toLocaleString(language),
    }),
    share: limit > 0 ? Math.min(1, count / limit) : 1,
  });
  return limits.total !== undefined
    ? [meter(copy.usedActions, used.summaries + used.questions, limits.total)]
    : [
        meter(copy.usedSummaries, used.summaries, limits.summaries),
        meter(copy.usedQuestions, used.questions, limits.questions),
      ];
}

export function resetNote(status: AccountStatus, copy: UiCopy, language: string): string {
  return fill(copy.resetsOn, {
    date: new Date(status.resetsAt).toLocaleDateString(language, {
      day: 'numeric',
      month: 'long',
      timeZone: 'UTC',
    }),
  });
}

function SignedOutPanel({ signIn }: { signIn: SignInProps }) {
  const { copy } = useUiText();
  return (
    <>
      <h2>{copy.signInTitle}</h2>
      <dl className="account-offer">
        <div>
          <dt>3</dt>
          <dd>{copy.summariesMonthly}</dd>
        </div>
        <div>
          <dt>5</dt>
          <dd>{copy.questionsMonthly}</dd>
        </div>
      </dl>
      <GoogleSignIn {...signIn} />
    </>
  );
}

function SignedInPanel({
  status,
  busy,
  error,
  onAction,
  onSignOut,
}: AccountPanelProps & { status: AccountStatus; onSignOut: () => void }) {
  const { language, copy } = useUiText();
  const [deleting, setDeleting] = useState(false);

  return (
    <>
      <div className="account-who">
        <span className="account-initial">{status.email.slice(0, 1)}</span>
        <div>
          <strong title={status.email}>{status.email}</strong>
          <span>
            {status.unlimited === true
              ? copy.unlimitedPlan
              : status.plan === 'paid'
                ? copy.paidPlan
                : copy.freePlan}
          </span>
        </div>
      </div>

      {status.unlimited !== true && (
        <>
          <ul className="account-usage">
            {usageMeters(status, copy, language).map(({ text, share }) => (
              <li key={text}>
                {text}
                <span className="meter" aria-hidden="true">
                  <span style={{ width: `${share * 100}%` }} />
                </span>
              </li>
            ))}
          </ul>
          <p className="note">{resetNote(status, copy, language)}</p>
        </>
      )}

      {status.unlimited !== true && status.billing === 'buy' && (
        <div className="account-upgrade">
          <p>
            {fill(copy.upgradeHint, {
              limit: (status.paidActions ?? PAID_ACTIONS).toLocaleString(language),
            })}
          </p>
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => onAction('checkout')}
          >
            {copy.upgrade}
          </button>
        </div>
      )}
      {status.billing === 'manage' && (
        <button
          type="button"
          className="secondary-button"
          disabled={busy}
          onClick={() => onAction('portal')}
        >
          {copy.manageSubscription}
        </button>
      )}

      {error && (
        <p className="notice-error" role="alert">
          {error}
        </p>
      )}

      {deleting ? (
        <div className="account-delete" role="alertdialog" aria-label={copy.deleteAccount}>
          <p>
            {copy.deleteWarning}
            {status.billing === 'manage' && ` ${copy.deletePaidWarning}`}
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
          <button type="button" className="text-button" onClick={onSignOut}>
            {copy.signOut}
          </button>
          <button type="button" className="text-button" onClick={() => setDeleting(true)}>
            {copy.deleteAccount}
          </button>
        </div>
      )}
    </>
  );
}

export function AccountPopover({
  account,
  signIn,
  children,
  onSignOut,
  ...panel
}: AccountMenuProps & { onSignOut?: () => void }) {
  return (
    <div className="popover account-menu">
      <div className="account-settings">{children}</div>
      {account?.kind === 'signed-in' && (
        <SignedInPanel
          {...panel}
          status={account.status}
          onSignOut={() => {
            onSignOut?.();
            panel.onAction('sign-out');
          }}
        />
      )}
      {account?.kind === 'signed-out' && <SignedOutPanel signIn={signIn} />}
    </div>
  );
}

export function AccountMenu({ account, ...content }: AccountMenuProps) {
  const { copy } = useUiText();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const status = account?.kind === 'signed-in' ? account.status : undefined;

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
        className="icon-button"
        aria-label={copy.account}
        aria-expanded={open}
        title={status?.email ?? copy.account}
        onClick={() => setOpen((current) => !current)}
      >
        {status ? (
          <span className="account-initial">{status.email.slice(0, 1)}</span>
        ) : (
          <AccountIcon />
        )}
      </button>
      {open && (
        <AccountPopover account={account} {...content} onSignOut={() => setOpen(false)} />
      )}
    </div>
  );
}
