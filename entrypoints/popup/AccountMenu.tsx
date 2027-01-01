import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  FREE_VIDEOS,
  type AccountMessage,
  type AccountState,
  type AccountStatus,
} from '@/lib/account';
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

/** How many videos were summarized this month, and of how many. */
export function videoCount(
  { videosUsed, videoLimit }: AccountStatus,
  copy: UiCopy,
  language: string,
): string {
  if (videoLimit === null && videosUsed === 1) return copy.oneVideoWithoutLimit;
  return fill(videoLimit === null ? copy.videosWithoutLimit : copy.videosThisMonth, {
    used: videosUsed.toLocaleString(language),
    limit: videoLimit?.toLocaleString(language) ?? '',
  });
}

export function planLabel({ planId, planName }: AccountStatus, copy: UiCopy): string {
  if (planId === 'free') return copy.freePlan;
  return planId === 'unlimited' ? copy.unlimitedPlan : fill(copy.namedPlan, { name: planName });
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
  const { language, copy } = useUiText();
  return (
    <>
      <h2>{copy.signInTitle}</h2>
      <dl className="account-offer">
        <div>
          <dt>{FREE_VIDEOS.toLocaleString(language)}</dt>
          <dd>{copy.videosMonthly}</dd>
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
  const { videoLimit } = status;

  return (
    <>
      <div className="account-who">
        <span className="account-initial">{status.email.slice(0, 1)}</span>
        <div>
          <strong title={status.email}>{status.email}</strong>
          <span>{planLabel(status, copy)}</span>
        </div>
      </div>

      <div className="account-usage">
        <p>
          {videoCount(status, copy, language)}
          {videoLimit !== null && (
            <span className="meter" aria-hidden="true">
              <span style={{ width: `${Math.min(1, status.videosUsed / videoLimit) * 100}%` }} />
            </span>
          )}
        </p>
        {videoLimit !== null && <p className="note">{resetNote(status, copy, language)}</p>}
      </div>

      {status.billing === 'buy' && videoLimit !== null && (
        <div className="account-upgrade">
          <p>{copy.upgradeOffer}</p>
          <button
            type="button"
            className="primary-button"
            disabled={busy}
            onClick={() => onAction('plans')}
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
          onClick={() => onAction('plans')}
        >
          {copy.changePlan}
        </button>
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
