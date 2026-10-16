import { useRef, useEffect, useState, cloneElement, type ReactNode, type ReactElement } from 'react';

/** Chevron icon that rotates when the dropdown is open. */
function ChevronDownIcon({ open }: { open: boolean }) {
  return (
    <svg
      className={`w-4 h-4 text-text-muted transition-transform ${open ? 'rotate-180' : ''}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      aria-hidden="true"
    >
      <polyline points="6 9 12 15 18 9" />
    </svg>
  );
}

/** Checkmark icon for the selected dropdown item. */
function CheckIcon() {
  return (
    <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" aria-hidden="true">
      <polyline points="20 6 9 17 4 12" />
    </svg>
  );
}

/** Vertical ellipsis icon for action menus. */
function MoreIcon() {
  return (
    <svg className="w-5 h-5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
      <circle cx="12" cy="12" r="1" />
      <circle cx="19" cy="12" r="1" />
      <circle cx="5" cy="12" r="1" />
    </svg>
  );
}

export interface DropdownItem {
  value: string;
  label: string;
  icon?: ReactNode;
  disabled?: boolean;
  danger?: boolean;
}

export interface DropdownProps {
  /** Trigger element */
  trigger: ReactElement | (() => ReactElement);
  /** Dropdown items */
  items: DropdownItem[];
  /** Callback when item selected */
  onSelect: (value: string) => void;
  /** Current selected value */
  value?: string;
  /** Placeholder text */
  placeholder?: string;
  /** Dropdown width */
  width?: 'trigger' | 'auto' | number;
  /** Additional className */
  className?: string;
  /** Disabled state */
  disabled?: boolean;
}

/**
 * Dropdown menu component
 */
export function Dropdown({
  trigger,
  items,
  onSelect,
  value,
  placeholder,
  width = 'trigger',
  className = '',
  disabled = false,
}: DropdownProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(event.target as Node)) {
        if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
          setOpen(false);
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Close on Escape
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    if (open) {
      document.addEventListener('keydown', handleKeyDown);
    }
    return () => document.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const handleItemClick = (itemValue: string) => {
    onSelect(itemValue);
    setOpen(false);
  };

  const handleTriggerClick = () => {
    if (!disabled) {
      setOpen(!open);
    }
  };

  const widthStyle = typeof width === 'number' ? { width } : width === 'trigger' ? {} : { minWidth: '200px' };

  return (
    <div className={`relative inline-block ${className}`}>
      <div ref={triggerRef} onClick={handleTriggerClick}>
        {trigger ? (
          cloneElement(trigger as ReactElement<Record<string, unknown>>, {
            'aria-haspopup': 'listbox',
            'aria-expanded': open,
            'aria-controls': 'dropdown-menu',
          } as Record<string, unknown>)
        ) : (
          <button
            type="button"
            className="inline-flex items-center gap-2 px-4 py-2 text-body-sm text-text-primary bg-surface-high border border-border-default rounded-xl hover:border-border-strong hover:bg-surface-hover transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
            aria-haspopup="listbox"
            aria-expanded={open}
            aria-controls="dropdown-menu"
            disabled={disabled}
          >
            {placeholder || (value ? items.find((i) => i.value === value)?.label : 'Select')}
            <ChevronDownIcon open={open} />
          </button>
        )}
      </div>

      {open && (
        <div
          ref={menuRef}
          id="dropdown-menu"
          role="listbox"
          aria-label={placeholder || 'Dropdown menu'}
          className="absolute top-full left-0 z-dropdown mt-1.5 bg-surface-low border border-border-subtle rounded-xl shadow-glass-lg overflow-hidden animate-slide-down"
          style={widthStyle as React.CSSProperties}
        >
          <div className="py-1.5 max-h-menu overflow-auto">
            {items.map((item) => (
              <button
                key={item.value}
                type="button"
                role="option"
                aria-selected={value === item.value}
                aria-disabled={item.disabled}
                disabled={item.disabled}
                onClick={() => !item.disabled && handleItemClick(item.value)}
                className={`w-full px-4 py-2.5 text-left text-body-sm transition-colors flex items-center gap-3 ${
                  item.disabled
                    ? 'opacity-50 cursor-not-allowed'
                    : 'hover:bg-surface-hover'
                } ${value === item.value ? 'bg-primary-muted text-primary' : 'text-text-primary'} ${item.danger ? 'text-error' : ''}`}
              >
                {item.icon && <span className="w-5 h-5 flex-shrink-0" aria-hidden="true">{item.icon}</span>}
                <span className="flex-1">{item.label}</span>
                {value === item.value && <CheckIcon />}
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export interface ActionMenuProps {
  /** Trigger button content */
  trigger: ReactNode;
  /** Menu items */
  items: Array<{
    label: string;
    onClick: () => void;
    icon?: ReactNode;
    danger?: boolean;
    disabled?: boolean;
  }>;
  /** Additional className */
  className?: string;
}

/**
 * Action menu (for "more options" type menus)
 */
export function ActionMenu({ trigger, items, className = '' }: ActionMenuProps) {
  const [open, setOpen] = useState(false);
  const triggerRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (triggerRef.current && !triggerRef.current.contains(event.target as Node)) {
        if (menuRef.current && !menuRef.current.contains(event.target as Node)) {
          setOpen(false);
        }
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleItemClick = (onClick: () => void) => {
    onClick();
    setOpen(false);
  };

  return (
    <div className={`relative inline-block ${className}`}>
      <div ref={triggerRef} onClick={() => setOpen(!open)}>
        {trigger
          ? cloneElement(trigger as ReactElement<Record<string, unknown>>, {
              'aria-haspopup': 'menu',
              'aria-expanded': open,
              'aria-controls': 'action-menu',
            } as Record<string, unknown>)
          : (
            <button
              type="button"
              className="p-2 rounded-lg text-text-muted hover:text-text-primary hover:bg-surface-hover transition-colors"
              aria-haspopup="menu"
              aria-expanded={open}
              aria-controls="action-menu"
              aria-label="More options"
            >
              <MoreIcon />
            </button>
          )}
      </div>

      {open && (
        <div
          ref={menuRef}
          id="action-menu"
          role="menu"
          className="absolute right-0 top-full z-dropdown mt-1.5 w-48 bg-surface-low border border-border-subtle rounded-xl shadow-glass-lg overflow-hidden animate-slide-down py-1.5"
        >
          {items.map((item, index) => (
            <button
              key={index}
              type="button"
              role="menuitem"
              disabled={item.disabled}
              onClick={() => !item.disabled && handleItemClick(item.onClick)}
              className={`w-full px-4 py-2.5 text-left text-body-sm transition-colors flex items-center gap-3 ${
                item.disabled
                  ? 'opacity-50 cursor-not-allowed'
                  : 'hover:bg-surface-hover'
              } ${item.danger ? 'text-error' : 'text-text-primary'}`}
            >
              {item.icon && <span className="w-5 h-5 flex-shrink-0" aria-hidden="true">{item.icon}</span>}
              {item.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}