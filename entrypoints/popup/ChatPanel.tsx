import { useEffect, useRef, useState } from 'react';
import type { ChatMessage } from '@/lib/chat-cache';
import { useUiText } from '@/lib/ui-text';
import { GoogleSignIn, type SignInProps } from './SignIn';

interface ChatPanelProps {
  disabled: boolean;
  disabledReason: string;
  sending: boolean;
  error: string | null;
  /** Offered when a bigger plan would help. */
  onUpgrade?: () => void;
  /** Set while signed out, because questions need an account. */
  signIn?: SignInProps;
  messages: ChatMessage[];
  onSend: (question: string) => void;
  onClear: () => void;
}

export function ChatPanel({
  disabled,
  disabledReason,
  sending,
  error,
  onUpgrade,
  signIn,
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
  const [draft, setDraft] = useState('');
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    list.scrollTop = list.scrollHeight;
  }, [messages, sending]);

  const submit = (question: string) => {
    const trimmed = question.trim();
    if (!trimmed || disabled || sending) return;
    setDraft('');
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

        {sending && (
          <div className="chat-bubble chat-assistant chat-pending">
            {copy.readingComments}
          </div>
        )}
      </div>

      {signIn ? (
        <>
          <p>{copy.signInForAi}</p>
          <GoogleSignIn {...signIn} />
        </>
      ) : (
        <>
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
              onChange={(event) => setDraft(event.target.value)}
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
