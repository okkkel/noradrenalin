import { useEffect, useRef, useState } from 'react';
import { config } from '../../../config';
import { useTranslation } from '../../i18n';
import { useAuth } from '../context/AuthContext';

interface GoogleCredentialResponse {
  credential: string;
}

interface GoogleAccountsId {
  initialize(options: {
    client_id: string;
    callback: (response: GoogleCredentialResponse) => void;
  }): void;
  prompt?(callback?: (notification: unknown) => void): void;
  renderButton(element: HTMLElement, options: Record<string, string | number>): void;
}

interface GoogleIdentityServices {
  accounts: {
    id: GoogleAccountsId;
  };
}

declare global {
  interface Window {
    google?: GoogleIdentityServices;
  }
}

const GOOGLE_SCRIPT_ID = 'google-identity-services';
const GOOGLE_CLIENT_ID = config.auth.googleClientId;
const MIN_GOOGLE_BUTTON_WIDTH = 200;
const MAX_GOOGLE_BUTTON_WIDTH = 400;

function GoogleGlyph({ className = 'h-[18px] w-[18px]' }: { className?: string }) {
  return (
    <svg aria-hidden="true" className={className} fill="currentColor" viewBox="0 0 24 24">
      <path d="M12.48 10.92v3.28h7.84c-.24 1.84-.853 3.187-1.787 4.133-1.147 1.147-2.933 2.4-6.053 2.4-4.827 0-8.6-3.893-8.6-8.72s3.773-8.72 8.6-8.72c2.6 0 4.507 1.027 5.907 2.347l2.307-2.307C18.747 1.44 16.133 0 12.48 0 5.867 0 .307 5.387.307 12s5.56 12 12.173 12c3.573 0 6.267-1.173 8.373-3.36 2.16-2.16 2.84-5.213 2.84-7.667 0-.76-.053-1.467-.173-2.053H12.48z" />
    </svg>
  );
}

function Spinner() {
  return (
    <svg aria-hidden="true" className="h-[18px] w-[18px] animate-spin" fill="none" viewBox="0 0 24 24">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeOpacity="0.25" strokeWidth="3" />
      <path d="M21 12a9 9 0 0 0-9-9" stroke="currentColor" strokeLinecap="round" strokeWidth="3" />
    </svg>
  );
}

/**
 * Branded "Continue with Google" button.
 *
 * Visitors click our own sage CTA; an invisible Google Identity Services
 * button sits exactly on top of it, so the real OAuth popup is still opened by
 * Google itself (no client secret, no redirect URI). This avoids the foreign
 * looking GIS iframe while keeping the official flow intact.
 */
export function GoogleLoginButton() {
  const containerRef = useRef<HTMLDivElement>(null);
  const slotRef = useRef<HTMLDivElement>(null);
  const { loginWithGoogle } = useAuth();
  const loginRef = useRef(loginWithGoogle);
  const { t } = useTranslation();
  const tRef = useRef(t);
  const readyRef = useRef(false);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(
    GOOGLE_CLIENT_ID ? null : t('auth.google.not_configured'),
  );

  useEffect(() => {
    loginRef.current = loginWithGoogle;
    tRef.current = t;
  });

  useEffect(() => {
    if (!GOOGLE_CLIENT_ID) {
      return;
    }

    let cancelled = false;
    let resizeFrame = 0;
    let lastWidth = 0;
    let observer: ResizeObserver | null = null;

    const renderGoogleButton = () => {
      if (cancelled || !window.google || !containerRef.current || !slotRef.current) return;

      const measuredWidth = Math.floor(containerRef.current.getBoundingClientRect().width);
      if (measuredWidth < MIN_GOOGLE_BUTTON_WIDTH) return;
      const width = Math.min(measuredWidth, MAX_GOOGLE_BUTTON_WIDTH);
      if (width === lastWidth) return;
      lastWidth = width;

      slotRef.current.replaceChildren();
      window.google.accounts.id.renderButton(slotRef.current, {
        type: 'standard',
        theme: 'outline',
        size: 'large',
        text: 'continue_with',
        shape: 'rectangular',
        width,
      });
      readyRef.current = true;
    };

    const handleResize = () => {
      if (cancelled || !containerRef.current) return;
      const width = Math.floor(containerRef.current.getBoundingClientRect().width);
      if (Math.abs(width - lastWidth) < 4) return;
      cancelAnimationFrame(resizeFrame);
      resizeFrame = requestAnimationFrame(renderGoogleButton);
    };

    const initialize = () => {
      if (cancelled || !window.google) return;

      window.google.accounts.id.initialize({
        client_id: GOOGLE_CLIENT_ID,
        callback: async ({ credential }) => {
          if (cancelled) return;
          setError(null);
          setIsSubmitting(true);

          const result = await loginRef.current({ id_token: credential });
          if (cancelled) return;

          if (!result.ok) {
            let message = result.error.message;
            try {
              const body = JSON.parse(message) as { error?: string };
              message = body.error ?? message;
            } catch {
              // Keep the raw response when the server did not return JSON.
            }
            setError(message || tRef.current('auth.google.failed'));
            setIsSubmitting(false);
          }
          // On success the app swaps to the feed and this screen unmounts.
        },
      });

      renderGoogleButton();

      if (typeof ResizeObserver !== 'undefined' && containerRef.current) {
        observer = new ResizeObserver(handleResize);
        observer.observe(containerRef.current);
      } else {
        window.addEventListener('resize', handleResize);
      }
    };

    const handleScriptError = () => {
      if (!cancelled) setError(tRef.current('auth.google.unavailable'));
    };

    let scriptEl = document.getElementById(GOOGLE_SCRIPT_ID) as HTMLScriptElement | null;
    if (scriptEl) {
      if (window.google) {
        initialize();
      } else {
        scriptEl.addEventListener('load', initialize);
        scriptEl.addEventListener('error', handleScriptError);
      }
    } else {
      scriptEl = document.createElement('script');
      scriptEl.id = GOOGLE_SCRIPT_ID;
      scriptEl.src = 'https://accounts.google.com/gsi/client';
      scriptEl.async = true;
      scriptEl.defer = true;
      scriptEl.addEventListener('load', initialize);
      scriptEl.addEventListener('error', handleScriptError);
      document.head.appendChild(scriptEl);
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(resizeFrame);
      observer?.disconnect();
      window.removeEventListener('resize', handleResize);
      scriptEl?.removeEventListener('load', initialize);
      scriptEl?.removeEventListener('error', handleScriptError);
    };
  }, []);

  const visualClasses =
    'flex h-11 w-full items-center justify-center gap-2.5 rounded-md bg-primary px-5 text-label-lg text-on-primary ' +
    'transition-all duration-150 ease-out group-hover:bg-primary-hover group-active:scale-[0.99] ' +
    'group-focus-within:ring-2 group-focus-within:ring-primary group-focus-within:ring-offset-2 ' +
    'group-focus-within:ring-offset-surface-low';

  return (
    <div className="flex w-full flex-col gap-3">
      <div ref={containerRef} className="group relative w-full" aria-busy={isSubmitting}>
        {GOOGLE_CLIENT_ID ? (
          <>
            <div aria-hidden="true" className={visualClasses}>
              {isSubmitting ? <Spinner /> : <GoogleGlyph />}
              <span>{isSubmitting ? t('auth.google.signing_in') : t('auth.google.continue')}</span>
            </div>

            {/*
              Real GIS button: invisible, stretched over the branded CTA.
              `inert` blocks clicks while the ID token is being exchanged.
              The opacity is an inline style on purpose: Google injects its
              own iframe/card (white logo tile, outline) and some browsers
              paint it above utility classes; inline opacity always wins.
            */}
            <div
              ref={slotRef}
              className="absolute inset-0 z-10 flex items-center justify-center overflow-hidden"
              style={{ opacity: 0 }}
              inert={isSubmitting}
              onClick={() => {
                // If the GIS iframe is not rendered yet, fall back to One Tap.
                if (!readyRef.current) window.google?.accounts.id.prompt?.();
              }}
            />
          </>
        ) : (
          <button
            className="flex h-11 w-full cursor-not-allowed items-center justify-center gap-2.5 rounded-md border border-border-subtle bg-surface-container px-5 text-label-lg text-text-muted"
            disabled
            type="button"
          >
            <GoogleGlyph className="h-[18px] w-[18px] opacity-60" />
            <span>{t('auth.google.continue')}</span>
          </button>
        )}
      </div>

      {error && (
        <p
          className="rounded-md border border-error/40 bg-error/10 px-3.5 py-2.5 text-body-sm text-error"
          role="alert"
        >
          {error}
        </p>
      )}
    </div>
  );
}
