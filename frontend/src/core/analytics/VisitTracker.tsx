/**
 * Privacy-friendly visitor beacon.
 *
 * Mounted once inside the router (including the login screen). Sends one
 * page view per route change and a 60s heartbeat while the tab is visible so
 * the admin dashboard can show who is online right now. The backend derives
 * country/client IP from Cloudflare headers and never stores raw IPs.
 */
import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { getAccessToken } from '../api-client';
import { useAuth } from '../auth/context/AuthContext';

function externalReferrerHost(): string | undefined {
  if (!document.referrer) return undefined;
  try {
    const url = new URL(document.referrer);
    return url.origin === window.location.origin ? undefined : url.host;
  } catch {
    return undefined;
  }
}

function sendVisit(kind: 'pageview' | 'heartbeat', path: string, referrer?: string) {
  const token = getAccessToken();
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (token) headers.Authorization = `Bearer ${token}`;

  void fetch('/api/visits', {
    method: 'POST',
    headers,
    body: JSON.stringify({ path, kind, ...(referrer ? { referrer } : {}) }),
    keepalive: true,
    credentials: 'same-origin',
  }).catch(() => {
    // Analytics must never surface an error to the user.
  });
}

export function VisitTracker() {
  const location = useLocation();
  const { isAuthenticated } = useAuth();
  const sentFirstPageView = useRef(false);
  const wasAuthenticated = useRef(isAuthenticated);

  // Auth restore happens after the first route render, so the initial pageview
  // may lack the bearer token. Send one heartbeat as soon as the session is
  // available; the backend attributes it to the logged-in user.
  useEffect(() => {
    if (isAuthenticated && !wasAuthenticated.current) {
      sendVisit('heartbeat', location.pathname);
    }
    wasAuthenticated.current = isAuthenticated;
  }, [isAuthenticated, location.pathname]);

  useEffect(() => {
    const referrer = sentFirstPageView.current ? undefined : externalReferrerHost();
    sentFirstPageView.current = true;
    sendVisit('pageview', location.pathname, referrer);

    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') {
        sendVisit('heartbeat', location.pathname);
      }
    }, 60_000);

    return () => window.clearInterval(interval);
  }, [location.pathname]);

  return null;
}
