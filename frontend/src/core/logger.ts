/**
 * Centralized logging utility for the Swipe frontend.
 * Provides prefixed console methods with consistent formatting.
 */

const PREFIX = '[Swipe]';

function formatMessage(level: string, ...args: unknown[]): unknown[] {
  const timestamp = new Date().toISOString();
  return [`${PREFIX} [${timestamp}] [${level}]`, ...args];
}

export const logger = {
  /**
   * Debug-level logging - verbose information for troubleshooting.
   * Only shown when localStorage.debug = 'true' or in development.
   */
  debug: (...args: unknown[]): void => {
    if (import.meta.env.DEV || localStorage.getItem('debug') === 'true') {
      console.debug(...formatMessage('DEBUG', ...args));
    }
  },

  /**
   * Info-level logging - general operational information.
   */
  info: (...args: unknown[]): void => {
    console.info(...formatMessage('INFO', ...args));
  },

  /**
   * Warning-level logging - potentially problematic situations.
   */
  warn: (...args: unknown[]): void => {
    console.warn(...formatMessage('WARN', ...args));
  },

  /**
   * Error-level logging - errors that don't crash the app but need attention.
   */
  error: (...args: unknown[]): void => {
    console.error(...formatMessage('ERROR', ...args));
  },

  /**
   * Log an API request/response.
   */
  api: (method: string, path: string, status?: number, error?: unknown): void => {
    if (error || (status !== undefined && status >= 400)) {
      logger.error('API', method.toUpperCase(), path, status ? `status=${status}` : '', error ?? '');
    } else {
      logger.debug('API', method.toUpperCase(), path, status ? `status=${status}` : '');
    }
  },

  /**
   * Log authentication state changes.
   */
  auth: (action: string, details?: unknown): void => {
    logger.info('AUTH', action, details ?? '');
  },

  /**
   * Log upload progress/events.
   */
  upload: (action: string, details?: unknown): void => {
    logger.info('UPLOAD', action, details ?? '');
  },

  /**
   * Log telemetry events.
   */
  telemetry: (action: string, details?: unknown): void => {
    logger.debug('TELEMETRY', action, details ?? '');
  },

  /**
   * Log video playback events.
   */
  video: (action: string, details?: unknown): void => {
    logger.debug('VIDEO', action, details ?? '');
  },
};

export default logger;