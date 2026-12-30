import { useEffect, useRef, type ReactNode } from 'react';
import type { ChatMessage } from '@/lib/chat-cache';
import { useUiText } from '@/lib/ui-text';
import { GoogleSignIn, type SignInProps } from './SignIn';

interface ChatPanelProps {
  disabled: boolean;
  disabledReason: string;
  /** The question that is being answered. */
  pending?: { question: string; status: string };
  draft: string;
  onDraftChange: (draft: string) => void;
  error: string | null;
  /** Offered when a bigger plan would help. */
  onUpgrade?: () => void;
  /** Set while signed out, because questions need an account. */
  signIn?: SignInProps;
  /** What asking sends, until they have agreed to it once. */
  notice?: ReactNode;
  messages: ChatMessage[];
  onSend: (question: string) => void;
  onClear: () => void;
}

export function ChatPanel({
  disabled,
  disabledReason,
  pending,
  draft,
  onDraftChange,
  error,
  onUpgrade,
  signIn,
  notice,
  messages,
  onSend,
  onClear,
}: ChatPanelProps) {
  const { copy } = useUiText();
  const suggestions = [
    copy.suggestionSentiment,
    copy.suggestionComplaints,
    copy.suggestionQuestions,
  ];
  const sending = pending !== undefined;
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [messages, sending]);

  const submit = (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || disabled || sending) return;
    onSend(trimmed);
  };

  return (
    <section className="chat-card">
      <div className="section-heading">
        <h2>{copy.askComments}</h2>
        {messages.length > 0 && (
          <button
            className="text-button"
            onClick={onClear}
            disabled={sending}
            type="button"
          >
            {copy.clear}
          </button>
        )}
      </div>

      <div className="chat-log" ref={listRef}>
        {messages.map((message) => (
          <div
            className={`chat-bubble chat-${message.role}`}
            dir="auto"
            key={message.id}
          >
            {message.text}
          </div>
        ))}

        {pending && (
          <>
            <div className="chat-bubble chat-user" dir="auto">
              {pending.question}
            </div>
            <div className="chat-bubble chat-assistant chat-pending" role="status">
              {pending.status}
            </div>
          </>
        )}
      </div>

      {signIn ? (
        <>
          <p>{copy.signInForAi}</p>
          <GoogleSignIn {...signIn} />
        </>
      ) : (
        <>
          {notice}
          {messages.length === 0 && !sending && (
            <div className="chat-suggestions">
              {suggestions.map((suggestion) => (
                <button
                  key={suggestion}
                  type="button"
                  className="chip"
                  disabled={disabled}
                  onClick={() => submit(suggestion)}
                >
                  {suggestion}
                </button>
              ))}
            </div>
          )}

          <form
            className="chat-form"
            onSubmit={(event) => {
              event.preventDefault();
              submit(draft);
            }}
          >
            <input
              value={draft}
              onChange={(event) => onDraftChange(event.target.value)}
              placeholder={copy.askPlaceholder}
              maxLength={800}
              disabled={disabled || sending}
            />
            <button type="submit" disabled={disabled || sending || !draft.trim()}>
              {copy.ask}
            </button>
          </form>

          {error && (
            <p className="notice-error" role="alert">
              {error}
            </p>
          )}
          {!error && disabled && disabledReason && <p className="note">{disabledReason}</p>}
          {onUpgrade && (
            <button type="button" className="primary-button" onClick={onUpgrade}>
              {copy.upgrade}
            </button>
          )}
        </>
      )}
    </section>
  );
}
