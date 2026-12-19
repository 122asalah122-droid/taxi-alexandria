// Official AdMob integration for Alexandria Taxi (Production Ad Unit IDs ONLY)

export const ADMOB_CONFIG = {
  appId: 'ca-app-pub-2226579682603861~7973735969',
  bannerUnitId: 'ca-app-pub-2226579682603861/6180928955',
  interstitialUnitId: 'ca-app-pub-2226579682603861/5593104307',
  rewardedUnitId: 'ca-app-pub-2226579682603861/2103740845',
  rewardAmount: 250,
  rewardCooldownMs: 0,
  rewardDailyLimit: 2,
  rewardWindowMs: 24 * 60 * 60 * 1000,
  interstitialTripsInterval: 3,
  interstitialCooldownMs: 90_000,
  bannerHeightPx: 56,
} as const;

export const AD_NOT_READY_MESSAGE = 'الاعلان مش جاهز حاول تاني';

interface NativeAdMobBridge {
  initialize?: (appId: string) => void | Promise<void>;
  showBanner?: (adUnitId: string) => void | Promise<void>;
  hideBanner?: () => void | Promise<void>;
  showInterstitial?: (adUnitId: string) => boolean | Promise<boolean>;
  loadRewarded?: (adUnitId: string) => boolean | void | Promise<boolean | void>;
  preloadRewarded?: (adUnitId: string) => boolean | void | Promise<boolean | void>;
  isRewardedReady?: (adUnitId?: string) => boolean | Promise<boolean>;
  showRewarded?: (adUnitId: string) => boolean | { rewarded?: boolean; ready?: boolean } | Promise<boolean | { rewarded?: boolean; ready?: boolean }>;
}

interface CapacitorAdMobPlugin {
  initialize?: (opts: { initializeForTesting?: boolean }) => Promise<void>;
  showBanner?: (opts: { adId: string; position?: string; isTesting?: boolean }) => Promise<void>;
  hideBanner?: () => Promise<void>;
  removeBanner?: () => Promise<void>;
  prepareInterstitial?: (opts: { adId: string; isTesting?: boolean }) => Promise<void>;
  showInterstitial?: () => Promise<void>;
  prepareRewardVideoAd?: (opts: { adId: string; isTesting?: boolean }) => Promise<void>;
  showRewardVideoAd?: () => Promise<{ amount?: number; type?: string } | null>;
}

interface AdBreakPlacementConfig {
  type: 'reward';
  name: string;
  beforeReward?: (showAdFn: () => void) => void;
  adViewed?: () => void;
  adDismissed?: () => void;
  adBreakDone?: (placementInfo?: { breakStatus?: string }) => void;
}

interface WindowWithAdMob extends Window {
  AndroidAdMob?: NativeAdMobBridge;
  AdMobBridge?: NativeAdMobBridge;
  adBreak?: (config: AdBreakPlacementConfig) => void;
  Capacitor?: {
    isNativePlatform?: () => boolean;
    Plugins?: {
      AdMob?: CapacitorAdMobPlugin;
    };
  };
}

export interface RewardedAdQuotaStatus {
  canWatch: boolean;
  reason: 'available' | 'cooldown' | 'daily_limit';
  claimsUsed: number;
  remainingDailyUses: number;
  maxDailyUses: number;
  cooldownRemainingMs: number;
  dailyResetRemainingMs: number;
  formattedCooldown: string;
  formattedDailyReset: string;
}

export type RewardedAdOutcome =
  | { status: 'rewarded'; amount: number; isFallback: boolean; quota: RewardedAdQuotaStatus }
  | { status: 'incomplete'; message: string; quota: RewardedAdQuotaStatus }
  | { status: 'not_ready'; message: string; quota: RewardedAdQuotaStatus }
  | { status: 'cooldown'; message: string; quota: RewardedAdQuotaStatus }
  | { status: 'daily_limit'; message: string; quota: RewardedAdQuotaStatus }
  | { status: 'disabled'; quota: RewardedAdQuotaStatus }
  | { status: 'error'; message: string; quota: RewardedAdQuotaStatus };

export type FineRewardedAdOutcome =
  | { status: 'rewarded' }
  | { status: 'incomplete'; message: string }
  | { status: 'not_ready'; message: string }
  | { status: 'disabled' };

export type InterstitialAdOutcome =
  | { status: 'shown' }
  | { status: 'skipped_removed' }
  | { status: 'skipped_preview' }
  | { status: 'skipped_cooldown'; remainingSec: number }
  | { status: 'skipped_trips'; tripsTowardNext: number }
  | { status: 'error' };

const INTERSTITIAL_STATE_KEY = 'alex_taxi_admob_interstitial_v1';
const REWARD_QUOTA_STATE_KEY = 'alex_taxi_admob_reward_quota_v1';

interface InterstitialTrackerState {
  pendingTaxiTrips: number;
  lastShownAtMs: number;
}

interface RewardQuotaStorageState {
  firstClaimAtMs: number | null;
  claimsUsed: number;
  claimTimestamps?: number[];
}

export function formatCountdownMMSS(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function formatCountdownHHMM(ms: number): string {
  const totalSec = Math.max(0, Math.ceil(ms / 1000));
  const hours = Math.floor(totalSec / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  return `${String(hours).padStart(2, '0')}:${String(mins).padStart(2, '0')}`;
}

function saveRewardQuotaState(state: { firstClaimAtMs: number | null; claimsUsed: number }): void {
  if (typeof window === 'undefined') return;
  try {
    const payload: RewardQuotaStorageState = {
      firstClaimAtMs: state.firstClaimAtMs,
      claimsUsed: state.claimsUsed,
    };
    window.localStorage.setItem(REWARD_QUOTA_STATE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

function loadRewardQuotaState(nowMs = Date.now()): { firstClaimAtMs: number | null; claimsUsed: number } {
  if (typeof window === 'undefined') return { firstClaimAtMs: null, claimsUsed: 0 };
  try {
    const raw = window.localStorage.getItem(REWARD_QUOTA_STATE_KEY);
    if (!raw) return { firstClaimAtMs: null, claimsUsed: 0 };
    const parsed = JSON.parse(raw) as Partial<RewardQuotaStorageState>;

    // Primary format: 24-hour cycle anchored strictly to the FIRST withdrawal
    if (typeof parsed.firstClaimAtMs === 'number' && Number.isFinite(parsed.firstClaimAtMs) && parsed.firstClaimAtMs > 0) {
      const firstTs = parsed.firstClaimAtMs;
      if (firstTs > nowMs + 60_000 || nowMs - firstTs >= ADMOB_CONFIG.rewardWindowMs) {
        const reset = { firstClaimAtMs: null, claimsUsed: 0 };
        saveRewardQuotaState(reset);
        return reset;
      }
      const used = Math.max(0, Math.min(ADMOB_CONFIG.rewardDailyLimit, Math.floor(Number(parsed.claimsUsed) || 0)));
      if (used <= 0) {
        const reset = { firstClaimAtMs: null, claimsUsed: 0 };
        saveRewardQuotaState(reset);
        return reset;
      }
      return { firstClaimAtMs: firstTs, claimsUsed: used };
    }

    // Legacy migration from older claimTimestamps array
    const rawList = Array.isArray(parsed.claimTimestamps) ? parsed.claimTimestamps : [];
    const valid = rawList
      .map((v) => Number(v))
      .filter((ts) => Number.isFinite(ts) && ts > 0 && ts <= nowMs + 60_000 && nowMs - ts < ADMOB_CONFIG.rewardWindowMs)
      .sort((a, b) => a - b);

    if (valid.length === 0) {
      const reset = { firstClaimAtMs: null, claimsUsed: 0 };
      saveRewardQuotaState(reset);
      return reset;
    }

    const migrated = {
      firstClaimAtMs: valid[0],
      claimsUsed: Math.min(ADMOB_CONFIG.rewardDailyLimit, valid.length),
    };
    saveRewardQuotaState(migrated);
    return migrated;
  } catch {
    return { firstClaimAtMs: null, claimsUsed: 0 };
  }
}

export function getRewardedAdQuotaStatus(nowMs = Date.now()): RewardedAdQuotaStatus {
  const state = loadRewardQuotaState(nowMs);
  const claimsUsed = state.claimsUsed;
  const maxDailyUses = ADMOB_CONFIG.rewardDailyLimit;
  const remainingDailyUses = Math.max(0, maxDailyUses - claimsUsed);
  const cooldownRemainingMs = 0;
  const dailyResetRemainingMs =
    state.firstClaimAtMs !== null && claimsUsed > 0
      ? Math.max(0, state.firstClaimAtMs + ADMOB_CONFIG.rewardWindowMs - nowMs)
      : 0;

  const reason: RewardedAdQuotaStatus['reason'] =
    claimsUsed >= maxDailyUses ? 'daily_limit' : 'available';

  return {
    canWatch: reason === 'available',
    reason,
    claimsUsed,
    remainingDailyUses,
    maxDailyUses,
    cooldownRemainingMs,
    dailyResetRemainingMs,
    formattedCooldown: formatCountdownMMSS(cooldownRemainingMs),
    formattedDailyReset: formatCountdownHHMM(dailyResetRemainingMs),
  };
}

function recordRewardedAdClaim(nowMs = Date.now()): RewardedAdQuotaStatus {
  const current = loadRewardQuotaState(nowMs);
  const next =
    current.firstClaimAtMs === null || current.claimsUsed <= 0
      ? { firstClaimAtMs: nowMs, claimsUsed: 1 }
      : {
          firstClaimAtMs: current.firstClaimAtMs,
          claimsUsed: Math.min(ADMOB_CONFIG.rewardDailyLimit, current.claimsUsed + 1),
        };
  saveRewardQuotaState(next);
  return getRewardedAdQuotaStatus(nowMs);
}

function loadInterstitialTracker(): InterstitialTrackerState {
  try {
    const raw = window.localStorage.getItem(INTERSTITIAL_STATE_KEY);
    if (!raw) return { pendingTaxiTrips: 0, lastShownAtMs: 0 };
    const parsed = JSON.parse(raw) as Partial<InterstitialTrackerState>;
    return {
      pendingTaxiTrips: Math.max(0, Number(parsed.pendingTaxiTrips) || 0),
      lastShownAtMs: Math.max(0, Number(parsed.lastShownAtMs) || 0),
    };
  } catch {
    return { pendingTaxiTrips: 0, lastShownAtMs: 0 };
  }
}

function saveInterstitialTracker(state: InterstitialTrackerState): void {
  try {
    window.localStorage.setItem(INTERSTITIAL_STATE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage quota errors
  }
}

function getWin(): WindowWithAdMob {
  return window as WindowWithAdMob;
}

function getNativeBridge(): NativeAdMobBridge | null {
  if (typeof window === 'undefined') return null;
  const w = getWin();
  return w.AndroidAdMob ?? w.AdMobBridge ?? null;
}

function getCapacitorAdMob(): CapacitorAdMobPlugin | null {
  if (typeof window === 'undefined') return null;
  const w = getWin();
  if (w.Capacitor?.isNativePlatform?.() && w.Capacitor.Plugins?.AdMob) {
    return w.Capacitor.Plugins.AdMob;
  }
  return null;
}

/**
 * Real AdMob ads execute inside the installed Google Play Android app
 * with an active native AdMob bridge or Capacitor AdMob plugin.
 */
export function isGooglePlayAdMobRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(getNativeBridge() || getCapacitorAdMob());
}

let initializedOnce = false;
let rewardedAdPreloaded = false;
let rewardedAdPreloadPromise: Promise<boolean> | null = null;

export function isRewardedAdReadySync(): boolean {
  if (typeof window === 'undefined') return false;
  const bridge = getNativeBridge();
  if (bridge?.isRewardedReady) {
    try {
      const res = bridge.isRewardedReady(ADMOB_CONFIG.rewardedUnitId);
      if (typeof res === 'boolean') return res;
    } catch {
      // Fall through to tracked flag
    }
  }
  return rewardedAdPreloaded;
}

/**
 * Preloads the Rewarded Ad (`ca-app-pub-2226579682603861/2103740845`) on app launch
 * and automatically reloads a fresh Rewarded Ad after every completed or closed ad.
 */
export async function preloadRewardedAd(adsRemoved = false): Promise<boolean> {
  if (adsRemoved) {
    rewardedAdPreloaded = false;
    return false;
  }
  if (rewardedAdPreloadPromise) {
    return rewardedAdPreloadPromise;
  }

  rewardedAdPreloadPromise = (async () => {
    try {
      await initializeAdMob(false);
      const bridge = getNativeBridge();
      const cap = getCapacitorAdMob();

      if (bridge) {
        if (bridge.loadRewarded) {
          const loaded = await bridge.loadRewarded(ADMOB_CONFIG.rewardedUnitId);
          rewardedAdPreloaded = loaded === undefined ? true : Boolean(loaded);
          return rewardedAdPreloaded;
        }
        if (bridge.preloadRewarded) {
          const loaded = await bridge.preloadRewarded(ADMOB_CONFIG.rewardedUnitId);
          rewardedAdPreloaded = loaded === undefined ? true : Boolean(loaded);
          return rewardedAdPreloaded;
        }
        if (bridge.showRewarded) {
          rewardedAdPreloaded = true;
          return true;
        }
      }

      if (cap?.prepareRewardVideoAd) {
        await cap.prepareRewardVideoAd({
          adId: ADMOB_CONFIG.rewardedUnitId,
          isTesting: false,
        });
        rewardedAdPreloaded = true;
        return true;
      }

      if (typeof getWin().adBreak === 'function') {
        rewardedAdPreloaded = true;
        return true;
      }

      rewardedAdPreloaded = false;
      return false;
    } catch {
      rewardedAdPreloaded = false;
      return false;
    } finally {
      rewardedAdPreloadPromise = null;
    }
  })();

  return rewardedAdPreloadPromise;
}

export async function initializeAdMob(adsRemoved: boolean): Promise<void> {
  if (adsRemoved || !isGooglePlayAdMobRuntime()) return;
  if (initializedOnce) return;
  initializedOnce = true;

  const bridge = getNativeBridge();
  if (bridge?.initialize) {
    try {
      await bridge.initialize(ADMOB_CONFIG.appId);
    } catch {
      // Non-fatal native bridge error
    }
    return;
  }

  const cap = getCapacitorAdMob();
  if (cap?.initialize) {
    try {
      await cap.initialize({ initializeForTesting: false });
    } catch {
      // Non-fatal plugin error
    }
  }
}

/**
 * Bottom banner ads are disabled; ensure zero bottom spacing and hide any native banner.
 */
export async function hideBottomBannerAd(): Promise<void> {
  if (typeof document !== 'undefined') {
    document.documentElement.style.setProperty('--ad-banner-offset', '0px');
  }

  if (!isGooglePlayAdMobRuntime()) {
    return;
  }

  const bridge = getNativeBridge();
  const cap = getCapacitorAdMob();

  try {
    await bridge?.hideBanner?.();
    await cap?.removeBanner?.();
    await cap?.hideBanner?.();
  } catch {
    // Ignore native hide errors
  }
}

/**
 * Called ONLY after a round finishes (never during driving!).
 * Tracks completed taxi trips; shows Interstitial after every 3 completed taxi trips
 * with a strict 90-second cooldown and hard skip if remove_ads is owned.
 */
export async function maybeShowInterstitialAfterRound(
  completedTaxiTripsInRound: number,
  adsRemoved: boolean,
): Promise<InterstitialAdOutcome> {
  if (adsRemoved) {
    return { status: 'skipped_removed' };
  }

  const safeTrips = Math.max(0, Math.floor(completedTaxiTripsInRound));
  const tracker = loadInterstitialTracker();
  const nextPending = tracker.pendingTaxiTrips + safeTrips;

  if (nextPending < ADMOB_CONFIG.interstitialTripsInterval) {
    saveInterstitialTracker({ ...tracker, pendingTaxiTrips: nextPending });
    return { status: 'skipped_trips', tripsTowardNext: nextPending };
  }

  const now = Date.now();
  const elapsedMs = now - tracker.lastShownAtMs;
  if (tracker.lastShownAtMs > 0 && elapsedMs < ADMOB_CONFIG.interstitialCooldownMs) {
    // Preserve pending count so it triggers on the next round end once the 90s cooldown expires
    saveInterstitialTracker({ ...tracker, pendingTaxiTrips: nextPending });
    return {
      status: 'skipped_cooldown',
      remainingSec: Math.ceil((ADMOB_CONFIG.interstitialCooldownMs - elapsedMs) / 1000),
    };
  }

  if (!isGooglePlayAdMobRuntime()) {
    saveInterstitialTracker({
      pendingTaxiTrips: nextPending % ADMOB_CONFIG.interstitialTripsInterval,
      lastShownAtMs: now,
    });
    return { status: 'skipped_preview' };
  }

  await initializeAdMob(false);

  const bridge = getNativeBridge();
  const cap = getCapacitorAdMob();

  try {
    if (bridge?.showInterstitial) {
      await bridge.showInterstitial(ADMOB_CONFIG.interstitialUnitId);
    } else if (cap?.prepareInterstitial && cap?.showInterstitial) {
      await cap.prepareInterstitial({
        adId: ADMOB_CONFIG.interstitialUnitId,
        isTesting: false,
      });
      await cap.showInterstitial();
    } else {
      return { status: 'skipped_preview' };
    }

    saveInterstitialTracker({
      pendingTaxiTrips: nextPending % ADMOB_CONFIG.interstitialTripsInterval,
      lastShownAtMs: now,
    });
    return { status: 'shown' };
  } catch {
    return { status: 'error' };
  }
}

type WebAdBreakResult = 'viewed' | 'dismissed' | 'unavailable';

function tryGoogleAdPlacementRewarded(placementName = 'alexandria_free_cash_250'): Promise<WebAdBreakResult> {
  if (typeof window === 'undefined') return Promise.resolve('unavailable');
  const adBreakFn = getWin().adBreak;
  if (typeof adBreakFn !== 'function') return Promise.resolve('unavailable');

  return new Promise<WebAdBreakResult>((resolve) => {
    let settled = false;
    const finish = (res: WebAdBreakResult) => {
      if (settled) return;
      settled = true;
      resolve(res);
    };

    const timeout = window.setTimeout(() => finish('unavailable'), 8000);

    try {
      adBreakFn({
        type: 'reward',
        name: placementName,
        beforeReward: (showAdFn) => {
          window.clearTimeout(timeout);
          showAdFn();
        },
        adViewed: () => {
          window.clearTimeout(timeout);
          finish('viewed');
        },
        adDismissed: () => {
          window.clearTimeout(timeout);
          finish('dismissed');
        },
        adBreakDone: (info) => {
          window.clearTimeout(timeout);
          if (info?.breakStatus === 'viewed') {
            finish('viewed');
          } else if (info?.breakStatus === 'dismissed') {
            finish('dismissed');
          } else {
            finish('unavailable');
          }
        },
      });
    } catch {
      window.clearTimeout(timeout);
      finish('unavailable');
    }
  });
}

type RawRewardedPresentation = 'rewarded' | 'incomplete' | 'not_ready';

async function presentPreloadedRewardedAd(placementName: string): Promise<RawRewardedPresentation> {
  await initializeAdMob(false);

  const bridge = getNativeBridge();
  const cap = getCapacitorAdMob();

  // 1. Live Native Android AdMob Bridge (Google Mobile Ads)
  if (bridge?.showRewarded) {
    try {
      if (bridge.isRewardedReady) {
        const ready = await bridge.isRewardedReady(ADMOB_CONFIG.rewardedUnitId);
        if (!ready) {
          rewardedAdPreloaded = false;
          void preloadRewardedAd(false);
          return 'not_ready';
        }
      } else if (!rewardedAdPreloaded && (bridge.loadRewarded || bridge.preloadRewarded)) {
        void preloadRewardedAd(false);
        return 'not_ready';
      }

      rewardedAdPreloaded = false;
      const res = await bridge.showRewarded(ADMOB_CONFIG.rewardedUnitId);
      if (typeof res === 'object' && res !== null && res.ready === false) {
        return 'not_ready';
      }
      const earned = typeof res === 'boolean' ? res : Boolean(res?.rewarded);
      return earned ? 'rewarded' : 'incomplete';
    } catch {
      return 'not_ready';
    } finally {
      // Immediately preload a fresh Rewarded Ad after the ad finishes or closes
      void preloadRewardedAd(false);
    }
  }

  // 2. Live Capacitor AdMob Plugin (Google Mobile Ads Android SDK)
  if (cap?.prepareRewardVideoAd && cap?.showRewardVideoAd) {
    if (!rewardedAdPreloaded) {
      void preloadRewardedAd(false);
      return 'not_ready';
    }
    try {
      rewardedAdPreloaded = false;
      const reward = await cap.showRewardVideoAd();
      if (reward && (reward.amount === undefined || reward.amount > 0)) {
        return 'rewarded';
      }
      return 'incomplete';
    } catch {
      return 'not_ready';
    } finally {
      // Immediately preload a fresh Rewarded Ad after the ad finishes or closes
      void preloadRewardedAd(false);
    }
  }

  // 3. Live Google Ad Placement API (`window.adBreak`)
  if (typeof getWin().adBreak === 'function') {
    try {
      const webAdResult = await tryGoogleAdPlacementRewarded(placementName);
      if (webAdResult === 'viewed') return 'rewarded';
      if (webAdResult === 'dismissed') return 'incomplete';
      return 'not_ready';
    } finally {
      void preloadRewardedAd(false);
    }
  }

  // 4. No Rewarded Ad loaded/ready -> strictly inform the player and retry preload
  void preloadRewardedAd(false);
  return 'not_ready';
}

/**
 * Shows the preloaded Rewarded Ad (`ca-app-pub-2226579682603861/2103740845`) to clear unpaid fines to 0 EGP.
 * - Completed ad -> returns `'rewarded'` (caller resets pendingFines to 0).
 * - Closed early -> returns `'incomplete'` (fines stay untouched).
 * - Not ready -> returns `'not_ready'` with exact message "الاعلان مش جاهز حاول تاني".
 * - Auto-preloads a fresh ad immediately afterward.
 */
export async function showRewardedAdForFinePayment(adsRemoved: boolean): Promise<FineRewardedAdOutcome> {
  if (adsRemoved) {
    return { status: 'disabled' };
  }
  const result = await presentPreloadedRewardedAd('alexandria_pay_fine');
  if (result === 'rewarded') {
    return { status: 'rewarded' };
  }
  if (result === 'incomplete') {
    return {
      status: 'incomplete',
      message: 'لم تكتمل مشاهدة الإعلان — المخالفات ما زالت كما هي.',
    };
  }
  return {
    status: 'not_ready',
    message: AD_NOT_READY_MESSAGE,
  };
}

/**
 * Grants +250 EGP Free Cash up to 2 times per 24-hour cycle anchored to the FIRST withdrawal.
 * - Plays a preloaded Rewarded Ad if available; if no ad is ready, credits +250 EGP directly without showing any "ad not ready" message.
 * - Decrements counter (2/2) -> (1/2) -> (0/2) and locks the button until a full 24 hours pass from the first withdrawal.
 */
export async function showRewardedAdForBonus(adsRemoved: boolean): Promise<RewardedAdOutcome> {
  const initialQuota = getRewardedAdQuotaStatus();

  if (adsRemoved) {
    return { status: 'disabled', quota: initialQuota };
  }

  if (initialQuota.reason === 'daily_limit' || initialQuota.remainingDailyUses <= 0) {
    return {
      status: 'daily_limit',
      message: `تم استهلاك جميع المكافآت اليومية (0/${initialQuota.maxDailyUses})`,
      quota: initialQuota,
    };
  }

  const result = await presentPreloadedRewardedAd('alexandria_free_cash_250');

  if (result === 'incomplete') {
    return {
      status: 'incomplete',
      message: `لم تكتمل مشاهدة الإعلان — شاهد الإعلان كاملاً للحصول على +${ADMOB_CONFIG.rewardAmount} ج.م.`,
      quota: getRewardedAdQuotaStatus(),
    };
  }

  // Both 'rewarded' and 'not_ready' credit the +250 EGP directly (no "ad not ready" block)
  const nextQuota = recordRewardedAdClaim();
  return {
    status: 'rewarded',
    amount: ADMOB_CONFIG.rewardAmount,
    isFallback: result !== 'rewarded',
    quota: nextQuota,
  };
}
