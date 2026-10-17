/**
 * Central toast system (social wave): one themed viewport for success/error
 * feedback, mounted once in the app root (`App.tsx`).
 *
 * The store is module-level and framework-agnostic, so non-React callers
 * (hooks, API helpers) and unit tests can use it directly through the `toast`
 * singleton. `ToastHost` subscribes via `useSyncExternalStore`; `useToast()`
 * returns the same API as a hook for components.
 *
 * All visuals live in the `.toast*` classes of `src/index.css` — feature code
 * never styles a toast itself. Toasts are stackable, auto-dismissing and
 * dismissible; errors get `role="alert"`, everything else `role="status"`.
 */

/* eslint-disable react-refresh/only-export-components -- the store lives next to its host on purpose */

import { useCallback, useEffect, useSyncExternalStore } from 'react';
import { useTranslation } from '../i18n';
import { Icon } from './Icon';

/** Severity of a toast; drives the accent color and the ARIA role. */
export type ToastKind = 'success' | 'error' | 'info';

/** One visible toast. */
export interface ToastRecord {
  id: number;
  kind: ToastKind;
  /** Already translated headline. */
  message: string;
  /** Optional untranslated server detail rendered below the headline. */
  details?: string;
}

/** Options of {@link ToastApi.show}. */
export interface ToastOptions {
  /** Untranslated server detail (kept out of the translated headline). */
  details?: string;
  /** Milliseconds until auto-dismiss; `0` keeps the toast until dismissed. */
  durationMs?: number;
}

/** Public toast API (hook returns the shared singleton). */
export interface ToastApi {
  /** Shows a toast of any kind; returns its id. */
  show: (kind: ToastKind, message: string, options?: ToastOptions) => number;
  /** Convenience wrapper for success toasts. */
  success: (message: string, options?: ToastOptions) => number;
  /** Convenience wrapper for error toasts. */
  error: (message: string, options?: ToastOptions) => number;
  /** Convenience wrapper for info toasts. */
  info: (message: string, options?: ToastOptions) => number;
  /** Removes one toast before its timer fires. */
  dismiss: (id: number) => void;
}

/** Default auto-dismiss delays; errors stay long enough to be read. */
export const TOAST_DURATIONS: Record<ToastKind, number> = {
  success: 3500,
  error: 6500,
  info: 4000,
};

/** Maximum simultaneously rendered toasts; older ones are dropped. */
export const MAX_TOASTS = 4;

/** Material Symbols icon per kind. */
const TOAST_ICONS: Record<ToastKind, string> = {
  success: 'check_circle',
  error: 'error',
  info: 'info',
};

let toasts: ToastRecord[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const timers = new Map<number, ReturnType<typeof setTimeout>>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function clearTimer(id: number): void {
  const timer = timers.get(id);
  if (timer !== undefined) {
    clearTimeout(timer);
    timers.delete(id);
  }
}

function dismiss(id: number): void {
  clearTimer(id);
  const next = toasts.filter((entry) => entry.id !== id);
  if (next.length === toasts.length) return;
  toasts = next;
  emit();
}

function show(kind: ToastKind, message: string, options: ToastOptions = {}): number {
  const id = nextId++;
  const next = [...toasts, { id, kind, message, details: options.details }];
  while (next.length > MAX_TOASTS) {
    const dropped = next.shift();
    if (dropped) clearTimer(dropped.id);
  }
  toasts = next;
  emit();

  const duration = options.durationMs ?? TOAST_DURATIONS[kind];
  if (duration > 0) {
    timers.set(
      id,
      setTimeout(() => dismiss(id), duration)
    );
  }
  return id;
}

/** Shared toast API (usable outside React, e.g. in hooks). */
export const toast: ToastApi = {
  show,
  success: (message, options) => show('success', message, options),
  error: (message, options) => show('error', message, options),
  info: (message, options) => show('info', message, options),
  dismiss,
};

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): ToastRecord[] {
  return toasts;
}

/** Removes every toast and its timer (teardown, tests, logout). */
export function clearToasts(): void {
  timers.forEach((timer) => clearTimeout(timer));
  timers.clear();
  if (toasts.length === 0) return;
  toasts = [];
  emit();
}

/**
 * Component-facing toast API. The returned object is the shared singleton, so
 * it is stable across renders and safe to use in dependency arrays.
 */
export function useToast(): ToastApi {
  return toast;
}

/**
 * Fixed toast viewport. Mount exactly once (app root); renders nothing while
 * the stack is empty. Clears pending toasts on unmount so no timer or entry
 * outlives its host (relevant for tests and full app teardown).
 */
export function ToastHost() {
  const { t } = useTranslation();
  const items = useSyncExternalStore(subscribe, getSnapshot);

  useEffect(() => clearToasts, []);

  const handleDismiss = useCallback((id: number) => {
    toast.dismiss(id);
  }, []);

  if (items.length === 0) return null;

  return (
    <div className="toast-viewport" data-testid="toast-viewport">
      {items.map((entry) => (
        <div
          key={entry.id}
          className={`toast toast--${entry.kind}`}
          role={entry.kind === 'error' ? 'alert' : 'status'}
        >
          <Icon className="toast__icon" name={TOAST_ICONS[entry.kind]} size={20} />
          <div className="toast__body">
            <p className="toast__message">{entry.message}</p>
            {entry.details && <p className="toast__details">{entry.details}</p>}
          </div>
          <button
            type="button"
            className="icon-btn icon-btn--xs icon-btn--muted toast__close"
            aria-label={t('toast.a11y.dismiss')}
            onClick={() => handleDismiss(entry.id)}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}
