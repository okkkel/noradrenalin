import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type HTMLAttributes,
  type KeyboardEvent,
} from 'react';

import { Icon } from './Icon';

/**
 * Themed select (custom popover list instead of the native `<select>` popup).
 *
 * All visual states — trigger, chevron rotation, menu surface/animation,
 * option hover/selected — are defined in the `.select-*` classes of
 * `src/index.css`; this file owns only behaviour and ARIA wiring. Feature code
 * passes `options`/`value`/`onChange` (plus an optional size) and must not
 * restyle the popup.
 *
 * Interaction model: `role="combobox"` trigger with a `listbox` popup.
 * Arrow up/down move the active option, Enter/Space pick it, Escape and
 * outside clicks close the menu; focus stays on the trigger the whole time
 * (`aria-activedescendant`).
 */

export interface SelectOption {
  value: string;
  label: string;
  disabled?: boolean;
}

export interface SelectProps
  extends Omit<HTMLAttributes<HTMLButtonElement>, 'onChange' | 'value'> {
  /** Label text above the trigger (also the accessible name). */
  label?: string;
  /** Hint/error text below the trigger. */
  hint?: string;
  /** Error state. */
  error?: boolean;
  /** Options shown inside the popover list. */
  options: readonly SelectOption[];
  /** Currently selected value. */
  value?: string;
  /** Text shown while no value is selected. */
  placeholder?: string;
  /** Size variant (`sm`/`md`/`lg`, geometry in `.select-trigger--*`). */
  size?: 'sm' | 'md' | 'lg';
  /** Called with the picked value. */
  onChange?: (value: string) => void;
  /** Accessible name when no visible `label` is rendered (analog `Icon`). */
  ariaLabel?: string;
  /** Disables the trigger. */
  disabled?: boolean;
  /** Trigger id (label association). */
  id?: string;
  /** Wrapper classes (width, layout). */
  className?: string;
}

/** Must match the `select-menu-out` animation duration in `index.css`. */
const MENU_CLOSE_MS = 120;

type MenuPhase = 'closed' | 'open' | 'closing';

/** Index of the first enabled option (`-1` when every option is disabled). */
function firstEnabledIndex(options: readonly SelectOption[]): number {
  return options.findIndex((option) => !option.disabled);
}

/** Index of the last enabled option (`-1` when every option is disabled). */
function lastEnabledIndex(options: readonly SelectOption[]): number {
  for (let index = options.length - 1; index >= 0; index -= 1) {
    if (!options[index].disabled) return index;
  }
  return -1;
}

/** Next enabled option index, wrapping around at both ends. */
function stepEnabledIndex(
  options: readonly SelectOption[],
  from: number,
  step: 1 | -1
): number {
  const count = options.length;
  if (count === 0) return -1;
  let index = from < 0 ? (step > 0 ? -1 : count) : from;
  for (let i = 0; i < count; i += 1) {
    index = (index + step + count) % count;
    if (!options[index].disabled) return index;
  }
  return from;
}

export function Select({
  label,
  hint,
  error = false,
  options,
  value,
  placeholder,
  size = 'md',
  onChange,
  ariaLabel,
  disabled = false,
  id,
  className = '',
  ...props
}: SelectProps) {
  const autoId = useId();
  const selectId = id ?? `select-${autoId.replace(/[:]/g, '')}`;
  const labelId = `${selectId}-label`;
  const menuId = `${selectId}-menu`;
  const hintId = hint ? `${selectId}-hint` : undefined;

  const [phase, setPhase] = useState<MenuPhase>('closed');
  const [activeIndex, setActiveIndex] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);

  const selectedIndex = options.findIndex((option) => option.value === value);
  const selectedOption = selectedIndex >= 0 ? options[selectedIndex] : undefined;

  const openMenu = useCallback(() => {
    if (disabled || options.length === 0) return;
    setActiveIndex(
      selectedIndex >= 0 && !options[selectedIndex].disabled
        ? selectedIndex
        : firstEnabledIndex(options)
    );
    setPhase('open');
  }, [disabled, options, selectedIndex]);

  const closeMenu = useCallback(() => {
    setPhase((previous) => (previous === 'open' ? 'closing' : previous));
  }, []);

  // Short exit animation: keep the menu mounted for MENU_CLOSE_MS, then drop it.
  useEffect(() => {
    if (phase !== 'closing') return;
    const timer = window.setTimeout(() => setPhase('closed'), MENU_CLOSE_MS);
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Outside click closes the popup.
  useEffect(() => {
    if (phase === 'closed') return;
    const handlePointerDown = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        closeMenu();
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    return () => document.removeEventListener('mousedown', handlePointerDown);
  }, [phase, closeMenu]);

  // Escape closes from anywhere (focus normally stays on the trigger).
  useEffect(() => {
    if (phase !== 'open') return;
    const handleKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') {
        closeMenu();
      }
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [phase, closeMenu]);

  const selectValue = (option: SelectOption) => {
    if (option.disabled) return;
    onChange?.(option.value);
    closeMenu();
  };

  const handleTriggerClick = () => {
    if (disabled) return;
    if (phase === 'open') {
      closeMenu();
    } else {
      openMenu();
    }
  };

  const handleTriggerKeyDown = (event: KeyboardEvent<HTMLButtonElement>) => {
    if (disabled) return;
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp': {
        event.preventDefault();
        if (phase === 'open') {
          setActiveIndex((index) => stepEnabledIndex(options, index, event.key === 'ArrowDown' ? 1 : -1));
        } else {
          openMenu();
          if (event.key === 'ArrowUp') setActiveIndex(lastEnabledIndex(options));
        }
        break;
      }
      case 'Home':
        if (phase === 'open') {
          event.preventDefault();
          setActiveIndex(firstEnabledIndex(options));
        }
        break;
      case 'End':
        if (phase === 'open') {
          event.preventDefault();
          setActiveIndex(lastEnabledIndex(options));
        }
        break;
      case 'Enter':
      case ' ': {
        // With the listbox open the key picks the active option; when closed the
        // native button click (Enter/Space) opens the menu via onClick.
        if (phase === 'open' && activeIndex >= 0 && activeIndex < options.length) {
          event.preventDefault();
          selectValue(options[activeIndex]);
        }
        break;
      }
      case 'Escape':
        if (phase === 'open') {
          event.preventDefault();
          closeMenu();
        }
        break;
      default:
        break;
    }
  };

  const triggerClasses = [
    'select-trigger',
    `select-trigger--${size}`,
    error ? 'select-trigger--error' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className={className}>
      {label && (
        <label
          id={labelId}
          htmlFor={selectId}
          className="block text-caption-lg text-text-secondary mb-1.5 font-medium"
        >
          {label}
        </label>
      )}
      <div
        ref={containerRef}
        className="relative"
        onBlur={(event) => {
          // Tabbing (or otherwise moving focus) out of the control closes the list.
          if (containerRef.current && !containerRef.current.contains(event.relatedTarget as Node)) {
            closeMenu();
          }
        }}
      >
        <button
          type="button"
          id={selectId}
          role="combobox"
          aria-haspopup="listbox"
          aria-expanded={phase === 'open'}
          aria-controls={menuId}
          aria-label={ariaLabel}
          aria-describedby={hintId}
          aria-invalid={error || undefined}
          aria-activedescendant={
            phase === 'open' && activeIndex >= 0 ? `${menuId}-option-${activeIndex}` : undefined
          }
          disabled={disabled}
          className={triggerClasses}
          onClick={handleTriggerClick}
          onKeyDown={handleTriggerKeyDown}
          {...props}
        >
          <span className="select-trigger__value" data-placeholder={selectedOption ? undefined : true}>
            {selectedOption?.label ?? placeholder ?? ''}
          </span>
          <Icon name="expand_more" className="select-trigger__chevron" />
        </button>

        {phase !== 'closed' && (
          <ul
            id={menuId}
            role="listbox"
            aria-label={ariaLabel ?? label}
            data-state={phase}
            className="select-menu"
          >
            {options.map((option, index) => {
              const isSelected = option.value === value;
              return (
                <li
                  key={option.value}
                  id={`${menuId}-option-${index}`}
                  role="option"
                  aria-selected={isSelected}
                  aria-disabled={option.disabled || undefined}
                  data-active={index === activeIndex || undefined}
                  className="select-option"
                  onMouseEnter={() => {
                    if (!option.disabled) setActiveIndex(index);
                  }}
                  onClick={() => selectValue(option)}
                >
                  <span className="select-option__label">{option.label}</span>
                  {isSelected && <Icon name="check" className="select-option__check" />}
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {hint && (
        <p
          id={hintId}
          className={`mt-1.5 text-caption-sm ${error ? 'text-error' : 'text-text-muted'}`}
          role={error ? 'alert' : undefined}
        >
          {hint}
        </p>
      )}
    </div>
  );
}
