// AppCreator24 Android WebView Runtime Integration
// Optimizes Alexandria Taxi for AppCreator24 Web Sections (Android APK)

export interface AppCreator24UserContext {
  isAppCreator24: boolean;
  isAndroidWebView: boolean;
  externalUserId: string | null;
  externalUserName: string | null;
}

let backGuardInstalled = false;
const backListeners = new Set<() => boolean>();

/**
 * Detects whether the game is running inside an AppCreator24 Android WebView / APK
 * and extracts optional AppCreator24 Web-section user parameters (?idusu, ?nombre, ?user).
 */
export function getAppCreator24Context(): AppCreator24UserContext {
  if (typeof window === 'undefined') {
    return {
      isAppCreator24: false,
      isAndroidWebView: false,
      externalUserId: null,
      externalUserName: null,
    };
  }

  const ua = navigator.userAgent || '';
  const isAndroid = /Android/i.test(ua);
  const isAndroidWebView =
    isAndroid &&
    (/\bwv\b/i.test(ua) || /Version\/\d+\.\d+/i.test(ua) || !/Chrome\//i.test(ua));

  const params = new URLSearchParams(window.location.search);
  const hasAc24Param =
    params.get('platform') === 'appcreator24' ||
    params.get('ac24') === '1' ||
    params.has('idusu') ||
    params.has('ac24_user');
  const referrerIsAc24 = /appcreator24/i.test(document.referrer || '');
  const isAppCreator24 = hasAc24Param || referrerIsAc24 || isAndroidWebView;

  const rawId = (params.get('idusu') || params.get('ac24_user') || '').trim();
  const rawName = (params.get('nombre') || params.get('user') || params.get('username') || '').trim();

  const externalUserId = rawId ? rawId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) : null;
  const externalUserName = rawName
    ? rawName.replace(/[<>&"'`]/g, '').trim().slice(0, 18)
    : null;

  return {
    isAppCreator24,
    isAndroidWebView,
    externalUserId,
    externalUserName,
  };
}

/**
 * Registers an in-app Android hardware Back button handler for AppCreator24 WebView.
 * Listener returns `true` if it handled the back press (e.g. closed a modal or paused the race).
 */
export function registerAndroidBackHandler(handler: () => boolean): () => void {
  backListeners.add(handler);
  return () => {
    backListeners.delete(handler);
  };
}

/**
 * Initializes AppCreator24 WebView ergonomics:
 * - Marks document root with `data-appcreator24="true"` when inside Android WebView
 * - Guards Android hardware Back button via History state so Back pauses gameplay / closes modals instead of killing the game
 * - Blocks accidental WebView long-press context menu outside text inputs
 * - Keeps screen awake (WakeLock) during active driving when supported
 */
export function initAppCreator24Runtime(): AppCreator24UserContext {
  const ctx = getAppCreator24Context();
  if (typeof window === 'undefined' || typeof document === 'undefined') return ctx;

  if (ctx.isAppCreator24) {
    document.documentElement.dataset.appcreator24 = 'true';
  }
  if (ctx.isAndroidWebView) {
    document.documentElement.dataset.androidWebview = 'true';
  }

  // Prevent accidental WebView long-press context menu on game buttons while keeping inputs editable
  document.addEventListener(
    'contextmenu',
    (ev) => {
      const target = ev.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA')) return;
      ev.preventDefault();
    },
    { passive: false },
  );

  // Install hardware Back-button guard once
  if (!backGuardInstalled) {
    backGuardInstalled = true;
    try {
      window.history.replaceState({ ac24Root: true }, '');
      window.history.pushState({ ac24Guard: true }, '');
      window.addEventListener('popstate', () => {
        let handled = false;
        for (const fn of backListeners) {
          if (fn()) {
            handled = true;
            break;
          }
        }
        if (handled) {
          try {
            window.history.pushState({ ac24Guard: true }, '');
          } catch {
            // Ignore history push errors in restricted WebViews
          }
        }
      });
    } catch {
      // Ignore history API errors
    }
  }

  // Request Screen Wake Lock on Android so screen stays bright during driving
  const requestWakeLock = () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<unknown> };
      };
      if (nav.wakeLock && document.visibilityState === 'visible') {
        void nav.wakeLock.request('screen').catch(() => {});
      }
    } catch {
      // Optional enhancement
    }
  };
  requestWakeLock();
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') {
      requestWakeLock();
    }
  });

  return ctx;
}

/**
 * Shares the 4-digit Champions room code using Android's native Share Sheet inside AppCreator24
 * (with automatic clipboard fallback).
 */
export async function shareChampionsRoomCode(roomCode: string): Promise<'shared' | 'copied' | 'failed'> {
  const cleanCode = roomCode.replace(/\D/g, '').slice(0, 4);
  const shareText = `🏆 ادخل معايا تحدي الأبطال في لعبة تكس الإسكندرية!\nكود الغرفة (٤ أرقام): ${cleanCode}`;

  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({
        title: 'تحدي الأبطال — تكس الإسكندرية',
        text: shareText,
      });
      return 'shared';
    }
  } catch (err) {
    // If user canceled native share sheet, don't overwrite clipboard
    if (err && typeof err === 'object' && 'name' in err && (err as { name?: string }).name === 'AbortError') {
      return 'failed';
    }
  }

  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(cleanCode);
      return 'copied';
    }
  } catch {
    // Ignore clipboard error
  }

  return 'failed';
}
