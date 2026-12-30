import { useId, useState } from 'react';
import { useUiText } from '@/lib/ui-text';

interface AutoToggleProps {
  checked: boolean;
  /** Whether the plan includes the summary. Everyone else gets the comments loaded. */
  summarizes: boolean;
  onChange: (next: boolean) => void;
}

export function AutoToggle({ checked, summarizes, onChange }: AutoToggleProps) {
  const { copy } = useUiText();
  const [open, setOpen] = useState(false);
  const tooltipId = useId();

  return (
    <div
      className="auto-toggle"
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onKeyDown={(event) => {
        if (event.key === 'Escape') setOpen(false);
      }}
    >
      <label className="switch-row">
        <span>{copy.autoLabel}</span>
        <input
          type="checkbox"
          role="switch"
          checked={checked}
          aria-describedby={tooltipId}
          onChange={() => onChange(!checked)}
          onFocus={(event) => {
            if (event.currentTarget.matches(':focus-visible')) setOpen(true);
          }}
          onBlur={() => setOpen(false)}
        />
        <span className="switch-track" />
      </label>
      <span id={tooltipId} role="tooltip" className={`auto-tooltip${open ? ' is-open' : ''}`}>
        {summarizes ? copy.autoTitle : copy.autoLoadTitle}
      </span>
    </div>
  );
}
