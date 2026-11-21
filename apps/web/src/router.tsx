/**
 * Minimal History API router: no dependency, Back/Forward work, and the web
 * server already falls back to index.html for these paths.
 */
import { useSyncExternalStore, type AnchorHTMLAttributes, type MouseEvent } from "react";

export const paths = {
  overview: "/",
  session: "/loma",
  myApplications: "/pieteicejs/pieteikumi",
  newApplication: "/pieteicejs/jauns",
  application: (id: string) => `/pieteicejs/pieteikumi/${id}`,
  reviewerQueue: "/verificetajs/rinda",
  reviewerRegistration: "/verificetajs/registracija",
  reviewerApplication: (id: string) => `/verificetajs/pieteikumi/${id}`,
  smsCheck: "/operatori/sms",
  snapshots: "/operatori/kopijas",
} as const;

const listeners = new Set<() => void>();

function subscribe(listener: () => void) {
  listeners.add(listener);
  window.addEventListener("popstate", listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener("popstate", listener);
  };
}

export function navigate(to: string, options: { replace?: boolean; state?: unknown } = {}) {
  if (options.replace) window.history.replaceState(options.state ?? null, "", to);
  else window.history.pushState(options.state ?? null, "", to);
  listeners.forEach((listener) => listener());
  window.scrollTo(0, 0);
}

export function usePath(): string {
  return useSyncExternalStore(subscribe, () => window.location.pathname);
}

/** One-time message passed with navigate(…, { state }). */
export function useNavigationState<T>(): T | null {
  usePath();
  return (window.history.state as T | null) ?? null;
}

type LinkProps = AnchorHTMLAttributes<HTMLAnchorElement> & { to: string };

export function Link({ to, onClick, ...rest }: LinkProps) {
  function handle(event: MouseEvent<HTMLAnchorElement>) {
    onClick?.(event);
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return;
    }
    event.preventDefault();
    navigate(to);
  }
  return <a href={to} onClick={handle} {...rest} />;
}
