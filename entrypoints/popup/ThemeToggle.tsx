import { useUiText } from '@/lib/ui-text';
import type { Theme } from './theme';

interface ThemeToggleProps {
  theme: Theme;
  onChange: (next: Theme) => void;
}

export function ThemeToggle({ theme, onChange }: ThemeToggleProps) {
  const { copy } = useUiText();
  return (
    <label className="switch-row">
      <span>{copy.darkMode}</span>
      <input
        type="checkbox"
        role="switch"
        checked={theme === 'dark'}
        onChange={() => onChange(theme === 'dark' ? 'light' : 'dark')}
      />
      <span className="switch-track" />
    </label>
  );
}
