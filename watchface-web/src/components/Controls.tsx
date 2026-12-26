import type { CSSProperties, ReactNode } from 'react';

interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: string;
  disabled?: boolean;
}

export function Toggle({ checked, onChange, label, disabled = false }: ToggleProps) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      className={`toggle ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="toggle-thumb" />
    </button>
  );
}

export interface SegmentedOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

interface SegmentedProps<T extends string> {
  options: Array<SegmentedOption<T>>;
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  size?: 'sm' | 'md';
  className?: string;
  disabled?: boolean;
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  size = 'md',
  className = '',
  disabled = false,
}: SegmentedProps<T>) {
  return (
    <div className={`segmented segmented-${size} ${className}`} role="group" aria-label={ariaLabel}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            title={option.title}
            aria-pressed={active}
            disabled={disabled}
            className={`segmented-item ${active ? 'is-active' : ''}`}
            onClick={() => onChange(option.value)}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}

interface ColorPickerProps {
  value: string;
  onChange: (color: string) => void;
  presets: readonly string[];
  label: string;
}

export function ColorPicker({ value, onChange, presets, label }: ColorPickerProps) {
  const normalized = value.toUpperCase();
  const isPreset = presets.some((preset) => preset.toUpperCase() === normalized);

  return (
    <div className="color-picker" role="group" aria-label={`${label}颜色`}>
      {presets.map((preset) => {
        const active = preset.toUpperCase() === normalized;
        return (
          <button
            key={preset}
            type="button"
            title={preset}
            aria-label={`${label}颜色 ${preset}`}
            aria-pressed={active}
            className={`swatch ${active ? 'is-active' : ''}`}
            style={{ '--swatch-color': preset } as CSSProperties}
            onClick={() => onChange(preset)}
          />
        );
      })}
      <label
        className={`swatch swatch-custom ${!isPreset ? 'is-active' : ''}`}
        title={`自定义${label}颜色`}
      >
        <span className="swatch-custom-fill" style={{ backgroundColor: value }} />
        <input
          type="color"
          value={value}
          aria-label={`自定义${label}颜色`}
          onChange={(event) => onChange(event.target.value.toUpperCase())}
        />
      </label>
    </div>
  );
}
