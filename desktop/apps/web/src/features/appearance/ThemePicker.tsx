import { useState } from 'react';
import { SelectControl } from '../../components/ui';
import { chooseTheme, currentTheme, themeChoices } from '../../theme';
import './theme-picker.css';

export function ThemePicker() {
  const [{ choice, saved }, setTheme] = useState(currentTheme);
  return (
    <div className="theme-picker">
      <div className="theme-picker-field">
        <SelectControl
          density="compact"
          aria-label="界面主题"
          value={choice}
          onValueChange={(value) => setTheme(chooseTheme(value))}
        >
          {themeChoices.map(({ value, label }) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </SelectControl>
      </div>
      {!saved && <span role="status">主题仅本次有效</span>}
    </div>
  );
}
