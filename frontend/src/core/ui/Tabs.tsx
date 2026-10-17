import { useId, useRef, type KeyboardEvent, type ReactNode } from 'react';

export interface TabItem {
  /** Stable id passed back to `onChange`. */
  id: string;
  /** Visible tab label. */
  label: ReactNode;
  /** Disabled tabs are skipped by keyboard navigation. */
  disabled?: boolean;
  /** id of the controlled tabpanel (wires `aria-controls`). */
  panelId?: string;
}

export interface TabsProps {
  /** Tabs in visual order. */
  items: readonly TabItem[];
  /** Currently selected tab id. */
  value: string;
  /** Called with the newly selected tab id (click or arrow keys). */
  onChange: (id: string) => void;
  /**
   * `underline` = text tabs with a sage active underline (TikTok/Instagram
   * profile style); `pill` = rounded segment buttons (feed/profile filters).
   */
  variant?: 'underline' | 'pill';
  /** Accessible name of the tablist. */
  ariaLabel?: string;
  /** Wrapper classes (layout only). */
  className?: string;
}

/** Next enabled index from `from`, wrapping around; `-1` when none exists. */
function stepEnabledIndex(items: readonly TabItem[], from: number, step: 1 | -1): number {
  const count = items.length;
  if (count === 0) return -1;
  let index = from < 0 ? (step > 0 ? -1 : count) : from;
  for (let i = 0; i < count; i += 1) {
    index = (index + step + count) % count;
    if (!items[index].disabled) return index;
  }
  return from;
}

/** First enabled index (`-1` when every tab is disabled). */
function firstEnabledIndex(items: readonly TabItem[]): number {
  return items.findIndex((item) => !item.disabled);
}

/** Last enabled index (`-1` when every tab is disabled). */
function lastEnabledIndex(items: readonly TabItem[]): number {
  for (let index = items.length - 1; index >= 0; index -= 1) {
    if (!items[index].disabled) return index;
  }
  return -1;
}

/**
 * Tabs (single source of truth) — visual design in the `.tabs*` classes of
 * `src/index.css`, this file owns ARIA + keyboard behaviour.
 *
 * Follows the WAI-ARIA tabs pattern with automatic activation: ArrowLeft/
 * ArrowRight move through the enabled tabs (wrapping), Home/End jump to the
 * first/last enabled tab, and the selected tab is the only tab in the tab
 * order (roving tabindex). Click still selects directly.
 */
export function Tabs({
  items,
  value,
  onChange,
  variant = 'pill',
  ariaLabel,
  className = '',
}: TabsProps) {
  const baseId = useId().replace(/[:]/g, '');
  const tabRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selectedIndex = items.findIndex((item) => item.id === value);
  // Fall back to the first enabled tab so the tablist is always reachable.
  const focusIndex = selectedIndex >= 0 ? selectedIndex : firstEnabledIndex(items);

  const moveTo = (index: number) => {
    if (index < 0 || index >= items.length) return;
    onChange(items[index].id);
    tabRefs.current[index]?.focus();
  };

  const handleKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    switch (event.key) {
      case 'ArrowRight':
        event.preventDefault();
        moveTo(stepEnabledIndex(items, focusIndex, 1));
        break;
      case 'ArrowLeft':
        event.preventDefault();
        moveTo(stepEnabledIndex(items, focusIndex, -1));
        break;
      case 'Home':
        event.preventDefault();
        moveTo(firstEnabledIndex(items));
        break;
      case 'End':
        event.preventDefault();
        moveTo(lastEnabledIndex(items));
        break;
      default:
        break;
    }
  };

  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={['tabs', `tabs--${variant}`, className].filter(Boolean).join(' ')}
      onKeyDown={handleKeyDown}
    >
      {items.map((item, index) => (
        <button
          key={item.id}
          ref={(element) => {
            tabRefs.current[index] = element;
          }}
          type="button"
          role="tab"
          id={`${baseId}-tab-${item.id}`}
          aria-selected={item.id === value}
          aria-controls={item.panelId}
          disabled={item.disabled}
          tabIndex={index === focusIndex ? 0 : -1}
          className="tabs__tab"
          onClick={() => onChange(item.id)}
        >
          {item.label}
        </button>
      ))}
    </div>
  );
}
