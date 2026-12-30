import { useId, useLayoutEffect, useRef, useState } from 'react';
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
  const rootRef = useRef<HTMLDivElement>(null);
  const tooltipRef = useRef<HTMLSpanElement>(null);
  const tooltipId = useId();

  useLayoutEffect(() => {
    if (!open) return;
    // Below the switch, or above it where the window ends.
    const place = () => {
      const row = rootRef.current?.getBoundingClientRect();
      const tooltip = tooltipRef.current;
      if (!row || !tooltip) return;
      const height = tooltip.offsetHeight;
      const top = row.bottom + height <= window.innerHeight ? row.bottom : row.top - height;
      tooltip.style.top = `${top}px`;
    };
    place();
    // The menu scrolls in a small window, also by itself to a switch that gets the focus.
    document.addEventListener('scroll', place, true);
    return () => document.removeEventListener('scroll', place, true);
  }, [open]);

  return (
    <div
      className="auto-toggle"
      ref={rootRef}
      onMouseEnter={() => setOpen(true)}
      onMouseLeave={() => setOpen(false)}
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || !open) return;
        // The next Escape closes the menu.
        event.stopPropagation();
        setOpen(false);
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
      <span
        id={tooltipId}
        ref={tooltipRef}
        role="tooltip"
        className={`auto-tooltip${open ? ' is-open' : ''}`}
      >
        {summarizes ? copy.autoTitle : copy.autoLoadTitle}
      </span>
    </div>
  );
}
