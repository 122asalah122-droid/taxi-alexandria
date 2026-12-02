import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Ban,
  Camera,
  Flag,
  Fuel,
  Gift,
  HeadphoneOff,
  Headphones,
  Lock,
  MapPin,
  Mic,
  MicOff,
  Moon,
  Pause,
  Play,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Sunset,
  TrendingUp,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { ControlSettingsModal } from './components/ControlSettingsModal';
import { GameScene3D } from './components/GameScene3D';
import { GarageView } from './components/GarageView';
import { LandmarksView } from './components/LandmarksView';
import { MotoGarageScreen } from './components/MotoGarageScreen';
import { MultiplayerRoomModal } from './components/MultiplayerRoomModal';
import { PlayerModerationModal } from './components/PlayerModerationModal';
import { RaceSetupScreen } from './components/RaceSetupScreen';
import { SeaSoundButton } from './components/SeaSoundButton';
import { MultiplayerClient } from './game/multiplayerClient';
import {
  ADMOB_CONFIG,
  getRewardedAdQuotaStatus,
  hideBottomBannerAd,
  initializeAdMob,
  maybeShowInterstitialAfterRound,
  RewardedAdQuotaStatus,
  showRewardedAdForBonus,
} from './game/admob';
import {
  checkRemoveAdsEntitlement,
  syncAdFreeDocumentFlag,
} from './game/playBilling';
import {
  ALEX_DISTRICTS,
  formatEgp,
  formatRaceTime,
  getAlexDistrictById,
  getDistrictPrereqStatus,
  getMotoById,
  getMotoPrereqStatus,
  getTaxiLevelDef,
  getTodayDateKey,
  LANDMARKS,
  loadControlSettings,
  loadProgress,
  loadRaceConfig,
  saveControlSettings,
  saveProgress,
  saveRaceConfig,
  TAXI_LEVELS,
  TIME_OF_DAY_OPTIONS,
  UPGRADE_INFO,
  VEHICLE_UNLOCK_TIERS,
} from './game/data';
import { soundFX } from './game/sound';
import {
  ActiveTab,
  AlexDistrictId,
  AtmosphereMode,
  CameraMode,
  ControlSettings,
  GameMode,
  GameState,
  HudSnapshot,
  MotoTuningConfig,
  MultiplayerMaxPlayers,
  MultiplayerMode,
  MultiplayerPlayerInfo,
  MultiplayerRemoteTelemetry,
  MultiplayerRoomState,
  PlayerProgress,
  PlayerVehicleKind,
  RaceBikeId,
  RaceConfig,
  RaceTrackId,
  ReportReasonId,
  RunSummary,
  UpgradeLevels,
} from './game/types';

import heroTaxiImage from './assets/images/alexandria_taxi_corniche.webp';

const INITIAL_HUD: HudSnapshot = {
  speedKmh: 28,
  topSpeedKmh: 28,
  rpm: 3600,
  gear: 2,
  rpmRatio: 0.28,
  fuel: 100,
  maxFuel: 100,
  health: 100,
  maxHealth: 100,
  earnings: 0,
  points: 0,
  tripsCompleted: 0,
  passengersLoaded: 0,
  maxPassengers: 0,
  violationsStopped: 0,
  nearMisses: 0,
  stuntCombo: 1,
  activeStunt: 'none',
  distanceM: 0,
  routeProgressPct: 0,
  currentLandmark: 'المنتزه (قصر المنتزه)',
  nextLandmark: 'العصافرة وميامي',
  streetBanner: 'طريق الجيش · قصر المنتزه',
  timeLeftSec: null,
  passenger: null,
  toastMessage: null,
  gameOverReason: null,
  reachedMandara: false,
  signalWarning: null,
  sirenActive: false,
  checkpointPrompt: null,
};

const CAMERA_LABELS: Record<CameraMode, string> = {
  hood: 'السائق POV',
  chase: 'خلفية',
  aerial: 'بانوراما',
};

const MODE_LABELS: Record<GameMode, string> = {
  taxi_classic: 'تاكسي الإسكندرية',
  mashrou3: 'مشروع (ميكروباص الكورنيش)',
  motorcycle: 'موتوسيكل وسكوتر (بطل الإسكندرية)',
  police_patrol: 'تاكسي الإسكندرية',
  race: 'تحدي الأبطال',
  traffic_officer: 'تاكسي الإسكندرية',
  superhero: 'بطل الإسكندرية (الشبح الكربوني)',
};

const VEHICLE_LABELS: Record<PlayerVehicleKind, string> = {
  vespa: 'موتوسيكل سبورت وسكوتر (POV)',
  black_supermoto: 'شبح الإسكندرية الكربوني',
  taxi: 'التاكسي الأصفر بالعداد',
  mashrou3: 'ميكروباص مشروع أبيض',
  police_car: 'التاكسي الأصفر بالعداد',
};

export default function App() {
  const [gameState, setGameState] = useState<GameState>('TITLE_MENU');
  const [activeTab, setActiveTab] = useState<ActiveTab>('play');
  // Real City uses Taxi / Mashrou3 while ALL Motorcycle & Vespa play lives inside Racing & Hero of Alexandria
  const [mode, setMode] = useState<GameMode>('taxi_classic');
  const [playerVehicleKind, setPlayerVehicleKind] = useState<PlayerVehicleKind>('taxi');
  const [streetModeChoice, setStreetModeChoice] = useState<{ mode: GameMode; vehicle: PlayerVehicleKind }>({
    mode: 'taxi_classic',
    vehicle: 'taxi',
  });
  const [riderModalOpen, setRiderModalOpen] = useState(false);

  const [cameraMode, setCameraMode] = useState<CameraMode>('hood');
  const [atmosphere, setAtmosphere] = useState<AtmosphereMode>('day');
  const [controls, setControls] = useState<ControlSettings>(() => loadControlSettings());
  const [raceConfig, setRaceConfig] = useState<RaceConfig>(() => loadRaceConfig());
  const [controlsModalOpen, setControlsModalOpen] = useState(false);

  const [runId, setRunId] = useState(1);
  const [muted, setMuted] = useState(false);
  const [portraitDismissed, setPortraitDismissed] = useState(false);
  const [isMobilePortrait, setIsMobilePortrait] = useState(false);

  const [progress, setProgress] = useState<PlayerProgress>(() => loadProgress());
  const [hud, setHud] = useState<HudSnapshot>(INITIAL_HUD);
  const [lastSummary, setLastSummary] = useState<RunSummary | null>(null);
  const [introHintVisible, setIntroHintVisible] = useState(false);
  const [rewardAdBusy, setRewardAdBusy] = useState(false);
  const [rewardQuota, setRewardQuota] = useState<RewardedAdQuotaStatus>(() => getRewardedAdQuotaStatus());
  const [billingMessage, setBillingMessage] = useState<string | null>(null);
  const billingToastTimerRef = useRef<number | null>(null);
  const creditedEarningsRef = useRef(0);
  const creditedTripsRef = useRef(0);

  // Real-time 2-Player / 4-Player Code Rooms + Live WebRTC Microphone State
  const [mpModalOpen, setMpModalOpen] = useState(false);
  const [mpInitialMode, setMpInitialMode] = useState<MultiplayerMode>('taxi_classic');
  const [mpRoom, setMpRoom] = useState<MultiplayerRoomState | null>(null);
  const [mpPlayerId, setMpPlayerId] = useState<string | null>(null);
  const [mpBusy, setMpBusy] = useState(false);
  const [mpError, setMpError] = useState<string | null>(null);
  const [mpNotice, setMpNotice] = useState<string | null>(null);
  const mpNoticeTimerRef = useRef<number | null>(null);
  const [blockedPlayerIds, setBlockedPlayerIds] = useState<string[]>([]);
  const [moderationTarget, setModerationTarget] = useState<{
    player: MultiplayerPlayerInfo;
    action: 'block' | 'report';
  } | null>(null);
  const [micEnabled, setMicEnabled] = useState(false);
  const [speakerMuted, setSpeakerMuted] = useState(false);
  const [micError, setMicError] = useState<string | null>(null);

  const showMpNotice = useCallback((msg: string) => {
    setMpNotice(msg);
    if (mpNoticeTimerRef.current !== null) {
      window.clearTimeout(mpNoticeTimerRef.current);
    }
    mpNoticeTimerRef.current = window.setTimeout(() => {
      setMpNotice(null);
    }, 5000);
  }, []);
  const remotePlayersRef = useRef<Map<string, MultiplayerRemoteTelemetry>>(new Map());
  const mpClientRef = useRef<MultiplayerClient | null>(null);
  const progressRef = useRef(progress);
  progressRef.current = progress;
  const raceConfigRef = useRef(raceConfig);
  raceConfigRef.current = raceConfig;

  const adsRemoved = Boolean(progress.adsRemoved);

  // Automatically silence background sea/ambient music during 2-player and 4-player multiplayer
  useEffect(() => {
    soundFX.setMultiplayerVoiceMode(Boolean(mpRoom));
  }, [mpRoom]);

  // Initialize persistent WebSocket + WebRTC Multiplayer Client once
  useEffect(() => {
    const client = new MultiplayerClient({
      onConnectionChange: (_connected, pid) => {
        if (pid) setMpPlayerId(pid);
      },
      onRoomUpdate: (room) => {
        setMpRoom(room);
        setMpBusy(false);
        if (room) {
          setMpError(null);
        } else {
          remotePlayersRef.current.clear();
        }
      },
      onMatchStarted: (room) => {
        remotePlayersRef.current.clear();
        client.unlockRemoteAudioPlayback();
        soundFX.setMultiplayerVoiceMode(true);
        creditedEarningsRef.current = 0;
        creditedTripsRef.current = 0;

        const curProgress = progressRef.current;
        const activeMoto = getMotoById(curProgress.selectedMotoId);
        setAtmosphere(room.atmosphere);

        if (room.mode === 'taxi_classic') {
          setMode('taxi_classic');
          setPlayerVehicleKind('taxi');
          setCameraMode('chase');
        } else if (room.mode === 'race') {
          const nextRaceCfg: RaceConfig = {
            ...raceConfigRef.current,
            trackId: room.trackId,
            subMode: 'race',
            bikeId: activeMoto.id,
          };
          setRaceConfig(nextRaceCfg);
          setMode('race');
          setPlayerVehicleKind(activeMoto.vehicleKind);
          setCameraMode('hood');
        } else {
          setMode('superhero');
          setPlayerVehicleKind(activeMoto.isVespa ? 'vespa' : 'black_supermoto');
          setCameraMode('hood');
        }

        setMpModalOpen(false);
        setControlsModalOpen(false);
        setRiderModalOpen(false);
        setActiveTab('play');
        setLastSummary(null);
        setHud(INITIAL_HUD);
        setRunId((n) => n + 1);
        setGameState('PLAYING');
      },
      onLobbyReturned: (room) => {
        setMpRoom(room);
        setGameState('TITLE_MENU');
        setActiveTab('play');
        setMpModalOpen(true);
      },
      onRemoteTelemetry: (telemetry) => {
        remotePlayersRef.current.set(telemetry.playerId, telemetry);
      },
      onPeerLeft: (leftId) => {
        remotePlayersRef.current.delete(leftId);
      },
      onError: (message) => {
        setMpBusy(false);
        setMpError(message);
      },
      onNotice: (message) => {
        showMpNotice(message);
      },
      onKicked: (reason) => {
        setMpRoom(null);
        setModerationTarget(null);
        setBlockedPlayerIds([]);
        remotePlayersRef.current.clear();
        setGameState('TITLE_MENU');
        setActiveTab('play');
        setMpError(reason);
        setMpModalOpen(true);
      },
      onBlockedChange: (ids) => {
        setBlockedPlayerIds(ids);
      },
      onVoiceStateChange: (voice) => {
        setMicEnabled(voice.micEnabled);
        setSpeakerMuted(voice.speakerMuted);
        setMicError(voice.micError);
      },
    });
    mpClientRef.current = client;
    return () => {
      if (mpNoticeTimerRef.current !== null) {
        window.clearTimeout(mpNoticeTimerRef.current);
      }
      client.dispose();
      mpClientRef.current = null;
      soundFX.setMultiplayerVoiceMode(false);
    };
  }, [showMpNotice]);

  const openMultiplayerModal = useCallback((preferredMode: MultiplayerMode = 'taxi_classic') => {
    setMpError(null);
    setMpInitialMode(preferredMode);
    setMpModalOpen(true);
  }, []);

  const handleCreateMpRoom = useCallback(
    async (opts: {
      playerName: string;
      maxPlayers: MultiplayerMaxPlayers;
      mode: MultiplayerMode;
      districtId: AlexDistrictId;
      trackId: RaceTrackId;
      atmosphere: AtmosphereMode;
    }) => {
      const client = mpClientRef.current;
      if (!client) return;
      setMpError(null);
      setMpBusy(true);
      const activeMoto = getMotoById(progress.selectedMotoId);
      const vehicleKind: PlayerVehicleKind =
        opts.mode === 'taxi_classic'
          ? 'taxi'
          : activeMoto.isVespa
            ? 'vespa'
            : 'black_supermoto';
      try {
        await client.createRoom({
          ...opts,
          vehicleKind,
          taxiLevel: progress.taxiLevel,
          motoId: activeMoto.id,
          bikePaintHex: activeMoto.paintHex,
        });
      } catch (err) {
        setMpBusy(false);
        setMpError(err instanceof Error ? err.message : 'تعذر إنشاء الغرفة');
      }
    },
    [progress.selectedMotoId, progress.taxiLevel],
  );

  const handleJoinMpRoom = useCallback(
    async (opts: { code: string; playerName: string }) => {
      const client = mpClientRef.current;
      if (!client) return;
      setMpError(null);
      setMpBusy(true);
      const activeMoto = getMotoById(progress.selectedMotoId);
      try {
        await client.joinRoom({
          code: opts.code,
          playerName: opts.playerName,
          vehicleKind: activeMoto.isVespa ? 'vespa' : 'black_supermoto',
          taxiLevel: progress.taxiLevel,
          motoId: activeMoto.id,
          bikePaintHex: activeMoto.paintHex,
        });
      } catch (err) {
        setMpBusy(false);
        setMpError(err instanceof Error ? err.message : 'تعذر الانضمام للغرفة');
      }
    },
    [progress.selectedMotoId, progress.taxiLevel],
  );

  const handleLeaveMpRoom = useCallback(() => {
    mpClientRef.current?.leaveRoom();
    remotePlayersRef.current.clear();
    setMpRoom(null);
    setMpError(null);
    if (gameState === 'PLAYING' || gameState === 'PAUSED' || gameState === 'GAME_OVER') {
      setGameState('TITLE_MENU');
      setActiveTab('play');
    }
  }, [gameState]);

  const handleToggleMic = useCallback(() => {
    const client = mpClientRef.current;
    if (!client) return;
    client.unlockRemoteAudioPlayback();
    void client.toggleMic();
  }, []);

  const handleToggleSpeaker = useCallback(() => {
    const client = mpClientRef.current;
    if (!client) return;
    client.unlockRemoteAudioPlayback();
    client.setSpeakerMuted(!speakerMuted);
  }, [speakerMuted]);

  const handleLocalMpTelemetry = useCallback(
    (telemetry: {
      z: number;
      laneOffset: number;
      speedKmh: number;
      yaw: number;
      travelDir: -1 | 1;
      points: number;
      earnings: number;
      distanceM: number;
      raceLap: number;
    }) => {
      mpClientRef.current?.sendTelemetry(telemetry);
    },
    [],
  );

  // Live 1-second ticker for global 10-minute cooldown & 24h daily limit across ALL sections
  useEffect(() => {
    const syncQuota = () => setRewardQuota(getRewardedAdQuotaStatus());
    window.addEventListener('focus', syncQuota);
    window.addEventListener('storage', syncQuota);
    const needsTick = rewardQuota.cooldownRemainingMs > 0 || rewardQuota.dailyResetRemainingMs > 0;
    const intervalId = needsTick ? window.setInterval(syncQuota, 1000) : null;
    return () => {
      window.removeEventListener('focus', syncQuota);
      window.removeEventListener('storage', syncQuota);
      if (intervalId !== null) window.clearInterval(intervalId);
    };
  }, [rewardQuota.cooldownRemainingMs > 0, rewardQuota.dailyResetRemainingMs > 0]);

  const showBillingMessage = useCallback((msg: string) => {
    setBillingMessage(msg);
    if (billingToastTimerRef.current) {
      window.clearTimeout(billingToastTimerRef.current);
    }
    billingToastTimerRef.current = window.setTimeout(() => {
      setBillingMessage(null);
    }, 5500);
  }, []);

  const inActiveRun = gameState === 'PLAYING' || gameState === 'PAUSED';
  useEffect(() => {
    if (!inActiveRun) {
      setIntroHintVisible(false);
      return;
    }
    setIntroHintVisible(true);
    const timer = window.setTimeout(() => setIntroHintVisible(false), 3000);
    return () => window.clearTimeout(timer);
  }, [runId, inActiveRun]);

  useEffect(() => {
    const checkOrient = () => {
      setIsMobilePortrait(window.innerWidth < 768 && window.innerHeight > window.innerWidth);
    };
    checkOrient();
    window.addEventListener('resize', checkOrient);
    return () => window.removeEventListener('resize', checkOrient);
  }, []);

  const updateProgress = useCallback((updater: (prev: PlayerProgress) => PlayerProgress) => {
    setProgress((prev) => {
      const next = updater(prev);
      saveProgress(next);
      return next;
    });
  }, []);

  // Keep DOM/wrapper ad-free flag synchronized, ensure bottom banner stays disabled, and init AdMob for Interstitial/Rewarded
  useEffect(() => {
    syncAdFreeDocumentFlag(adsRemoved);
    void hideBottomBannerAd();
    if (!adsRemoved) {
      void initializeAdMob(false);
    }
  }, [adsRemoved]);

  // Honor any previously verified remove_ads Google Play entitlement silently
  useEffect(() => {
    let active = true;
    (async () => {
      const entitlement = await checkRemoveAdsEntitlement();
      if (!active) return;
      if (entitlement.supported) {
        updateProgress((prev) =>
          Boolean(prev.adsRemoved) === entitlement.owned
            ? prev
            : { ...prev, adsRemoved: entitlement.owned },
        );
      }
    })();
    return () => {
      active = false;
      if (billingToastTimerRef.current) {
        window.clearTimeout(billingToastTimerRef.current);
      }
    };
  }, [updateProgress]);

  const handleChangeControls = (next: ControlSettings) => {
    setControls(next);
    saveControlSettings(next);
  };

  const handleChangeRaceConfig = (next: RaceConfig) => {
    setRaceConfig(next);
    saveRaceConfig(next);
  };

  const openSetupFor = (chosenMode: GameMode, chosenVehicle: PlayerVehicleKind) => {
    setMode(chosenMode);
    setPlayerVehicleKind(chosenVehicle);
    if (chosenVehicle === 'taxi') {
      setCameraMode('chase');
    }
    setControlsModalOpen(true);
  };

  const launchDrive = useCallback(() => {
    creditedEarningsRef.current = 0;
    creditedTripsRef.current = 0;
    setControlsModalOpen(false);
    setRiderModalOpen(false);
    if (!mpRoom) {
      soundFX.startSeaAmbience();
    }
    setActiveTab('play');
    setLastSummary(null);
    setHud(INITIAL_HUD);
    setRunId((n) => n + 1);
    setGameState('PLAYING');
  }, [mpRoom]);

  const launchConfiguredRace = useCallback(() => {
    const unlocked = progress.unlockedMotos ?? ['vespa_lv1'];
    const targetId = unlocked.includes(raceConfig.bikeId)
      ? raceConfig.bikeId
      : (progress.selectedMotoId ?? 'vespa_lv1');
    const chosenBike = getMotoById(targetId);
    if (targetId !== raceConfig.bikeId) {
      const nextCfg = { ...raceConfig, bikeId: targetId };
      setRaceConfig(nextCfg);
      saveRaceConfig(nextCfg);
    }
    setMode('race');
    setCameraMode('hood');
    setPlayerVehicleKind(chosenBike.vehicleKind);
    launchDrive();
  }, [launchDrive, progress.selectedMotoId, progress.unlockedMotos, raceConfig]);

  const handleSaveMotoTuning = useCallback(
    (nextTuning: MotoTuningConfig, newlyPurchasedKeys?: string[], totalCost = 0) => {
      updateProgress((prev) => {
        const nextOwned =
          newlyPurchasedKeys && newlyPurchasedKeys.length > 0
            ? Array.from(new Set([...(prev.ownedMotoParts ?? []), ...newlyPurchasedKeys]))
            : prev.ownedMotoParts;
        return {
          ...prev,
          wallet: Math.max(0, prev.wallet - totalCost),
          motoTuning: nextTuning,
          ownedMotoParts: nextOwned,
        };
      });
    },
    [updateProgress],
  );

  const launchTunedAreesMoto = useCallback(
    (tuning: MotoTuningConfig) => {
      const activeMoto = getMotoById(progress.selectedMotoId);
      setMode('superhero');
      setPlayerVehicleKind(
        activeMoto.isVespa || tuning.chassis === 'vespa' ? 'vespa' : 'black_supermoto',
      );
      setCameraMode('hood');
      launchDrive();
    },
    [launchDrive, progress.selectedMotoId],
  );

  const handleBackFromPlay = useCallback(() => {
    setControlsModalOpen(false);
    setActiveTab('play');
    if (mpRoom) {
      setGameState('TITLE_MENU');
      setMpModalOpen(true);
      return;
    }
    if (mode === 'race') {
      setGameState('RACE_SETUP');
    } else if (mode === 'superhero') {
      setGameState('MOTO_GARAGE');
    } else {
      setGameState('TITLE_MENU');
    }
  }, [mode, mpRoom]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (mpModalOpen) {
        setMpModalOpen(false);
        return;
      }
      if (controlsModalOpen) {
        setControlsModalOpen(false);
        return;
      }
      if (riderModalOpen) {
        setRiderModalOpen(false);
        return;
      }
      if (gameState === 'RACE_SETUP' || gameState === 'MOTO_GARAGE') {
        setActiveTab('play');
        setGameState('TITLE_MENU');
        return;
      }
      if (gameState === 'TITLE_MENU' && activeTab !== 'play') {
        setActiveTab('play');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeTab, controlsModalOpen, gameState, mpModalOpen, riderModalOpen]);

  const handleToggleMute = () => {
    const next = !muted;
    setMuted(next);
    soundFX.setMuted(next);
    if (!next && gameState === 'PLAYING' && !mpRoom) {
      soundFX.startSeaAmbience();
    }
  };

  const handleCycleCamera = useCallback(() => {
    setCameraMode((prev) =>
      prev === 'hood' ? 'chase' : prev === 'chase' ? 'aerial' : 'hood',
    );
  }, []);

  const handleInstantEarn = useCallback(
    (amount: number, tripCompleted = false) => {
      if (amount <= 0 && !tripCompleted) return;
      const safeAmt = Math.max(0, Math.round(amount));
      creditedEarningsRef.current += safeAmt;
      if (tripCompleted) creditedTripsRef.current += 1;
      const today = getTodayDateKey();
      updateProgress((prev) => {
        const sameDay = prev.dailyDate === today;
        return {
          ...prev,
          wallet: prev.wallet + safeAmt,
          dailyEarnings: (sameDay ? (prev.dailyEarnings ?? 0) : 0) + safeAmt,
          dailyTrips: (sameDay ? (prev.dailyTrips ?? 0) : 0) + (tripCompleted ? 1 : 0),
          dailyDate: today,
          totalTrips: prev.totalTrips + (tripCompleted ? 1 : 0),
        };
      });
    },
    [updateProgress],
  );

  const handleSpendMoney = useCallback(
    (amount: number) => {
      const safeAmt = Math.max(0, Math.round(amount));
      if (safeAmt <= 0) return;
      updateProgress((prev) => ({
        ...prev,
        wallet: Math.max(0, prev.wallet - safeAmt),
      }));
    },
    [updateProgress],
  );

  const handleWatchRewardedAd = useCallback(async () => {
    const latestQuota = getRewardedAdQuotaStatus();
    setRewardQuota(latestQuota);
    if (adsRemoved || rewardAdBusy) return;
    if (!latestQuota.canWatch) {
      showBillingMessage(
        latestQuota.reason === 'cooldown'
          ? `يرجى الانتظار ${latestQuota.formattedCooldown} قبل مشاهدة إعلان جديد.`
          : `تم استهلاك الحد الأقصى اليومي للمكافآت (${latestQuota.maxDailyUses}/${latestQuota.maxDailyUses}) — يتجدد تلقائياً خلال ${latestQuota.formattedDailyReset} ساعة.`,
      );
      return;
    }

    setRewardAdBusy(true);
    try {
      const outcome = await showRewardedAdForBonus(adsRemoved);
      setRewardQuota(outcome.quota);
      if (outcome.status === 'rewarded') {
        const bonus = outcome.amount;
        const today = getTodayDateKey();
        updateProgress((prev) => {
          const sameDay = prev.dailyDate === today;
          return {
            ...prev,
            wallet: prev.wallet + bonus,
            dailyEarnings: (sameDay ? (prev.dailyEarnings ?? 0) : 0) + bonus,
            dailyDate: today,
          };
        });
        soundFX.playDropoff();
        showBillingMessage(
          `🎉 مبروك! تمت إضافة +${formatEgp(bonus)} ج.م لرصيدك (متبقي اليوم: ${outcome.quota.remainingDailyUses}/${outcome.quota.maxDailyUses})`,
        );
      } else if (
        outcome.status === 'incomplete' ||
        outcome.status === 'cooldown' ||
        outcome.status === 'daily_limit' ||
        outcome.status === 'error'
      ) {
        showBillingMessage(outcome.message);
      }
    } finally {
      setRewardAdBusy(false);
    }
  }, [adsRemoved, rewardAdBusy, showBillingMessage, updateProgress]);

  const handleGameOver = useCallback(
    (summary: RunSummary) => {
      let isNewRecord = false;
      if (summary.raceTrackId && summary.raceTimeSec !== undefined && !summary.fellDuringStunt && summary.reachedMandara) {
        const prevBest = progress.bestRaceTimes?.[summary.raceTrackId];
        isNewRecord = prevBest === undefined || summary.raceTimeSec < prevBest;
      }
      setLastSummary({ ...summary, isNewRecord });
      setGameState('GAME_OVER');
      if (mpRoom) {
        mpClientRef.current?.sendFinish({
          points: summary.points,
          earnings: summary.earnings,
          distanceM: summary.distanceM,
          finishTimeSec: summary.raceTimeSec,
        });
      }
      const remainingEarnings = Math.max(0, summary.earnings - creditedEarningsRef.current);
      const remainingTrips = Math.max(0, summary.tripsCompleted - creditedTripsRef.current);
      const today = getTodayDateKey();
      updateProgress((prev) => {
        const nextBestTimes = { ...(prev.bestRaceTimes ?? {}) };
        if (summary.raceTrackId && summary.raceTimeSec !== undefined && !summary.fellDuringStunt && summary.reachedMandara) {
          const existing = nextBestTimes[summary.raceTrackId];
          if (existing === undefined || summary.raceTimeSec < existing) {
            nextBestTimes[summary.raceTrackId] = summary.raceTimeSec;
          }
        }
        const sameDay = prev.dailyDate === today;
        return {
          ...prev,
          wallet: prev.wallet + remainingEarnings,
          dailyEarnings: (sameDay ? (prev.dailyEarnings ?? 0) : 0) + remainingEarnings,
          dailyTrips: (sameDay ? (prev.dailyTrips ?? 0) : 0) + remainingTrips,
          dailyDate: today,
          totalPoints: prev.totalPoints + summary.points,
          bestEarnings: Math.max(prev.bestEarnings, summary.earnings),
          bestTrips: Math.max(prev.bestTrips, summary.tripsCompleted),
          totalTrips: prev.totalTrips + remainingTrips,
          mandaraCompletedCount:
            prev.mandaraCompletedCount + (summary.reachedMandara ? 1 : 0),
          bestRaceTimes: nextBestTimes,
        };
      });

      // Interstitial AdMob: triggers ONLY after round ends, every 3 completed taxi trips, max once per 90s, never if remove_ads owned
      if (!adsRemoved && (mode === 'taxi_classic' || playerVehicleKind === 'taxi')) {
        void maybeShowInterstitialAfterRound(summary.tripsCompleted, adsRemoved);
      }
    },
    [adsRemoved, mode, mpRoom, playerVehicleKind, progress.bestRaceTimes, updateProgress],
  );

  const handleSelectMoto = useCallback(
    (motoId: RaceBikeId) => {
      const moto = getMotoById(motoId);
      updateProgress((prev) => {
        if (!(prev.unlockedMotos ?? ['vespa_lv1']).includes(motoId)) return prev;
        return {
          ...prev,
          selectedMotoId: motoId,
          motoTuning: prev.motoTuning
            ? {
                ...prev.motoTuning,
                chassis: moto.isVespa ? 'vespa' : 'sport',
                engineSound: moto.engineSound,
              }
            : prev.motoTuning,
        };
      });
      setRaceConfig((prev) => {
        const next = { ...prev, bikeId: motoId };
        saveRaceConfig(next);
        return next;
      });
    },
    [updateProgress],
  );

  const handleBuyMoto = useCallback(
    (motoId: RaceBikeId, _price: number) => {
      const moto = getMotoById(motoId);
      const currentOwned = progress.unlockedMotos ?? ['vespa_lv1'];
      const { prereqMet } = getMotoPrereqStatus(motoId, currentOwned);
      if (!prereqMet || currentOwned.includes(motoId) || progress.wallet < moto.price) {
        return;
      }
      updateProgress((prev) => {
        const owned = prev.unlockedMotos ?? ['vespa_lv1'];
        if (!getMotoPrereqStatus(motoId, owned).prereqMet) return prev;
        if (prev.wallet < moto.price || owned.includes(motoId)) return prev;
        return {
          ...prev,
          wallet: prev.wallet - moto.price,
          unlockedMotos: [...owned, motoId],
          selectedMotoId: motoId,
          motoTuning: prev.motoTuning
            ? {
                ...prev.motoTuning,
                chassis: moto.isVespa ? 'vespa' : 'sport',
                bodyColor: moto.paintCss,
                engineSound: moto.engineSound,
              }
            : prev.motoTuning,
        };
      });
      setRaceConfig((prev) => {
        const next = { ...prev, bikeId: motoId };
        saveRaceConfig(next);
        return next;
      });
    },
    [progress.unlockedMotos, progress.wallet, updateProgress],
  );

  const handleUpgradeTaxi = () => {
    updateProgress((prev) => {
      const currentLv = Math.max(1, Math.min(TAXI_LEVELS.length, prev.taxiLevel ?? 1));
      if (currentLv >= TAXI_LEVELS.length) return prev;
      const nextDef = TAXI_LEVELS[currentLv];
      if (!nextDef || prev.wallet < nextDef.upgradeCost) return prev;
      return {
        ...prev,
        wallet: prev.wallet - nextDef.upgradeCost,
        taxiLevel: currentLv + 1,
      };
    });
  };

  const handleSelectDistrict = (districtId: AlexDistrictId) => {
    updateProgress((prev) => {
      const owned = prev.unlockedDistricts ?? ['corniche'];
      if (!owned.includes(districtId)) return prev;
      return { ...prev, selectedDistrictId: districtId };
    });
  };

  const handleBuyDistrict = (districtId: AlexDistrictId, _price: number) => {
    const targetDist = getAlexDistrictById(districtId);
    updateProgress((prev) => {
      const owned = prev.unlockedDistricts ?? ['corniche'];
      const { prereqMet } = getDistrictPrereqStatus(districtId, owned);
      if (!prereqMet || prev.wallet < targetDist.price || owned.includes(districtId)) return prev;
      return {
        ...prev,
        wallet: prev.wallet - targetDist.price,
        unlockedDistricts: [...owned, districtId],
        selectedDistrictId: districtId,
      };
    });
  };

  const handleBuyUpgrade = (key: keyof UpgradeLevels, _cost: number) => {
    const info = UPGRADE_INFO[key];
    updateProgress((prev) => {
      const currentLevel = prev.upgrades[key];
      if (currentLevel >= info.maxLevel) return prev;
      const stepCost = info.costs[currentLevel];
      if (stepCost === undefined || prev.wallet < stepCost) return prev;
      return {
        ...prev,
        wallet: prev.wallet - stepCost,
        upgrades: {
          ...prev.upgrades,
          [key]: currentLevel + 1,
        },
      };
    });
  };

  const isPlayingOrPaused =
    gameState === 'PLAYING' || gameState === 'PAUSED' || gameState === 'GAME_OVER';

  // Compute unlock progress bar toward next vehicle tier
  const nextTier =
    VEHICLE_UNLOCK_TIERS.find((t) => progress.totalPoints < t.requiredPoints) ??
    VEHICLE_UNLOCK_TIERS[VEHICLE_UNLOCK_TIERS.length - 1];
  const prevTierPoints =
    VEHICLE_UNLOCK_TIERS.filter((t) => progress.totalPoints >= t.requiredPoints).pop()
      ?.requiredPoints ?? 0;
  const tierSpan = Math.max(1, nextTier.requiredPoints - prevTierPoints);
  const unlockPct =
    progress.totalPoints >= nextTier.requiredPoints
      ? 100
      : Math.min(100, Math.round(((progress.totalPoints - prevTierPoints) / tierSpan) * 100));

  const cycleAtmosphere = () => {
    setAtmosphere((a) => (a === 'day' ? 'sunset' : a === 'sunset' ? 'night' : 'day'));
  };

  const currentTod = TIME_OF_DAY_OPTIONS.find((t) => t.id === atmosphere) ?? TIME_OF_DAY_OPTIONS[0];

  return (
    <div
      className="min-h-dvh w-full text-slate-100 flex flex-col overflow-x-hidden"
      style={{ background: 'transparent' }}
    >
      {/* Main Menu Screen ("ملك الكورنيش: إسكندرية 3D") */}
      {gameState === 'TITLE_MENU' && activeTab === 'play' && (
        <div
          id="main-menu"
          className="relative w-screen min-h-dvh overflow-y-auto flex flex-col justify-between p-4 sm:px-7 sm:py-5"
          style={{
            backgroundColor: '#090d16',
          }}
        >
          {/* Local Night Alexandria Coastal Backdrop Photo + Warm Amber Vignette (Zero External URLs) */}
          <img
            src={heroTaxiImage}
            alt=""
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-35"
          />
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 30%, rgba(255, 165, 0, 0.16), rgba(9, 13, 22, 0.92))',
            }}
          />

          {/* Portrait Rotation Recommendation Banner (dismissible so mobile portrait never locks) */}
          {isMobilePortrait && !portraitDismissed && (
            <div className="fixed inset-0 z-50 bg-[#090d16]/95 flex flex-col items-center justify-center text-center p-6 gap-4">
              <div className="text-4xl" aria-hidden="true">📱🔄</div>
              <div className="text-xl font-black text-[#ffd700]">من فضلك قم بتدوير الهاتف بالعرض</div>
              <p className="text-xs text-slate-300 max-w-xs">
                اللعبة مصممة لتجربة قيادة واقعية رائعة بالوضع الأفقي (Landscape)
              </p>
              <button
                type="button"
                onClick={() => setPortraitDismissed(true)}
                className="px-5 py-2.5 rounded-xl bg-white/10 hover:bg-white/20 border border-[#d4af37] text-sm font-bold text-white"
              >
                متابعة بالطول
              </button>
            </div>
          )}

          {/* Top Bar */}
          <header className="relative z-10 flex items-center justify-between gap-2 w-full">
            <div className="flex items-center gap-2 sm:gap-3 flex-wrap">
              <button
                type="button"
                onClick={() => setActiveTab('garage')}
                className="px-3.5 sm:px-4 py-2 rounded-xl bg-[#0f141e]/95 hover:bg-[#192334] border-[1.5px] border-[#d4af37] text-[#ffd700] font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all hover:scale-105 shadow-md"
              >
                <span aria-hidden="true">🔧</span>
                <span>الجراج (GARAGE)</span>
              </button>

              <button
                type="button"
                onClick={() => setRiderModalOpen(true)}
                className="px-3.5 sm:px-4 py-2 rounded-xl bg-[#0f141e]/95 hover:bg-[#192334] border-[1.5px] border-[#d4af37] text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all hover:scale-105 shadow-md"
              >
                <span aria-hidden="true">🚕</span>
                <span>التاكسي والمناطق</span>
              </button>

              <button
                type="button"
                onClick={() => openMultiplayerModal('taxi_classic')}
                className={`px-3.5 sm:px-4 py-2 rounded-xl border-[1.5px] font-black text-xs sm:text-sm flex items-center gap-1.5 transition-all hover:scale-105 shadow-md ${
                  mpRoom
                    ? 'bg-emerald-500/20 hover:bg-emerald-500/30 border-emerald-400 text-emerald-200'
                    : 'bg-[#172338]/95 hover:bg-[#1f314e] border-[#ffd700] text-[#ffd700]'
                }`}
              >
                <Users className="w-4 h-4 shrink-0" />
                <span>
                  {mpRoom
                    ? `غرفة ${mpRoom.code} (${mpRoom.players.length}/${mpRoom.maxPlayers})`
                    : 'غرفة لعب بكود'}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-2 sm:gap-3 flex-wrap justify-end">
              <div className="hidden sm:flex px-3 py-1.5 sm:py-2 rounded-xl bg-[#0f141e]/85 border-[1.5px] border-emerald-400/60 text-emerald-300 font-extrabold text-xs items-center gap-1.5 font-mono tabular-nums shadow-md">
                <TrendingUp className="w-3.5 h-3.5 text-emerald-400" />
                <span>إيراد اليوم: {formatEgp(progress.dailyEarnings ?? 0)} ج.م</span>
              </div>

              <div className="px-3.5 sm:px-4 py-1.5 sm:py-2 rounded-xl bg-[#0f141e]/85 border-[1.5px] border-[#ffd700] text-[#ffd700] font-extrabold text-xs sm:text-sm flex items-center gap-1.5 font-mono tabular-nums shadow-md">
                <span aria-hidden="true">💰</span>
                <span>{formatEgp(progress.wallet)} ج.م</span>
              </div>

              {!adsRemoved && (
                <button
                  type="button"
                  onClick={handleWatchRewardedAd}
                  disabled={rewardAdBusy || !rewardQuota.canWatch}
                  className="px-3 sm:px-3.5 py-1.5 sm:py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed border border-emerald-300 text-slate-950 font-black text-xs sm:text-sm flex items-center gap-1.5 transition-all hover:scale-105 disabled:hover:scale-100 shadow-md font-mono tabular-nums"
                >
                  <Gift className="w-3.5 h-3.5 shrink-0" />
                  <span>
                    {rewardAdBusy
                      ? 'جاري التحميل...'
                      : rewardQuota.reason === 'cooldown'
                        ? `انتظر ${rewardQuota.formattedCooldown}`
                        : rewardQuota.reason === 'daily_limit'
                          ? `الحد اليومي (${rewardQuota.claimsUsed}/${rewardQuota.maxDailyUses})`
                          : `فلوس مجانية +${formatEgp(ADMOB_CONFIG.rewardAmount)} ج.م (${rewardQuota.remainingDailyUses}/${rewardQuota.maxDailyUses})`}
                  </span>
                </button>
              )}

              <SeaSoundButton />

              <button
                type="button"
                onClick={() => setControlsModalOpen(true)}
                className="px-3.5 sm:px-4 py-2 rounded-xl bg-[#0f141e]/95 hover:bg-[#192334] border-[1.5px] border-[#d4af37] text-white font-bold text-xs sm:text-sm flex items-center gap-1.5 transition-all hover:scale-105 shadow-md"
              >
                <span aria-hidden="true">⚙️</span>
                <span>الإعدادات</span>
              </button>
            </div>
          </header>

          {billingMessage && !controlsModalOpen && (
            <div className="relative z-20 mx-auto max-w-md mt-2 px-4 py-2 rounded-xl bg-[#0f172a]/95 border border-amber-400/60 text-amber-200 text-xs font-bold text-center shadow-xl">
              {billingMessage}
            </div>
          )}

          {/* Center Title Section */}
          <div className="relative z-10 text-center my-auto py-2">
            <h1
              className="text-3xl sm:text-5xl font-black text-[#ffd700] tracking-tight leading-tight"
              style={{ textShadow: '0 4px 18px rgba(255, 215, 0, 0.45)' }}
            >
              ملك الكورنيش: إسكندرية 3D
            </h1>
            <p className="text-[11px] sm:text-sm font-bold text-[#a0b2c6] tracking-[0.18em] mt-1.5 uppercase">
              KING OF CORNICHE • ALEXANDRIA 3D
            </p>
            <div className="mt-2.5 flex items-center justify-center gap-2 text-[11px] text-slate-300">
              <span>{VEHICLE_LABELS[streetModeChoice.vehicle]}</span>
              <span className="text-white/25" aria-hidden="true">•</span>
              <button
                type="button"
                onClick={cycleAtmosphere}
                className="text-amber-300 hover:text-amber-200 font-bold underline underline-offset-4"
              >
                التوقيت: {currentTod.label} ({currentTod.badge})
              </button>
            </div>
          </div>

          {/* Bottom 3 Game Mode Cards Grid */}
          <div className="relative z-10 grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4 w-full max-w-4xl mx-auto">
            {/* 1. مشاوير تاكسي الإسكندرية -> opens Taxi Evolution (4 levels) & 4 Districts Hub */}
            <button
              type="button"
              onClick={() => {
                setStreetModeChoice({ mode: 'taxi_classic', vehicle: 'taxi' });
                setMode('taxi_classic');
                setPlayerVehicleKind('taxi');
                setCameraMode('chase');
                setRiderModalOpen(true);
              }}
              className="group rounded-2xl bg-[#121926]/94 hover:bg-[#1e293d]/98 border border-[#ffd700]/45 hover:border-[#ffd700] p-3.5 sm:p-5 text-center transition-all hover:-translate-y-1.5 shadow-xl cursor-pointer flex flex-col items-center justify-center gap-1"
            >
              <span className="text-3xl sm:text-4xl mb-1" aria-hidden="true">🚕</span>
              <div className="text-base sm:text-lg font-extrabold text-white group-hover:text-[#ffd700] transition-colors">
                مشاوير تاكسي الإسكندرية
              </div>
              <div className="text-[10px] sm:text-xs font-bold text-[#ffd700] tracking-wider uppercase">
                {getAlexDistrictById(progress.selectedDistrictId).name} · مستوى {progress.taxiLevel}
              </div>
            </button>

            {/* 2. تحدي الأبطال -> opens Champions Challenge Setup Screen */}
            <button
              type="button"
              onClick={() => {
                setMode('race');
                setCameraMode('hood');
                setActiveTab('play');
                setGameState('RACE_SETUP');
              }}
              className="group rounded-2xl bg-[#121926]/94 hover:bg-[#1e293d]/98 border border-white/15 hover:border-[#ffd700] p-3.5 sm:p-5 text-center transition-all hover:-translate-y-1.5 shadow-xl cursor-pointer flex flex-col items-center justify-center gap-1"
            >
              <span className="text-3xl sm:text-4xl mb-1" aria-hidden="true">🏆</span>
              <div className="text-base sm:text-lg font-extrabold text-white group-hover:text-[#ffd700] transition-colors">
                تحدي الأبطال
              </div>
              <div className="text-[10px] sm:text-xs font-bold text-[#94a3b8] tracking-wider uppercase">
                CHAMPIONS CHALLENGE
              </div>
            </button>

            {/* 3. بطل الإسكندرية -> opens 360° 3D Corniche Garage & Tuning System */}
            <button
              type="button"
              onClick={() => {
                setActiveTab('play');
                setGameState('MOTO_GARAGE');
              }}
              className="group rounded-2xl bg-[#121926]/94 hover:bg-[#1e293d]/98 border border-white/15 hover:border-[#ffd700] p-3.5 sm:p-5 text-center transition-all hover:-translate-y-1.5 shadow-xl cursor-pointer flex flex-col items-center justify-center gap-1"
            >
              <span className="text-3xl sm:text-4xl mb-1" aria-hidden="true">🏍️</span>
              <div className="text-base sm:text-lg font-extrabold text-white group-hover:text-[#ffd700] transition-colors">
                بطل الإسكندرية
              </div>
              <div className="text-[10px] sm:text-xs font-bold text-[#94a3b8] tracking-wider uppercase">
                ALEXANDRIA HERO
              </div>
            </button>
          </div>

          {/* Multiplayer Room Banner (2-Player / 4-Player with Code & Live Mic, No Music Interference) */}
          <div className="relative z-10 w-full max-w-4xl mx-auto mt-3">
            <button
              type="button"
              onClick={() => openMultiplayerModal('taxi_classic')}
              className="w-full rounded-2xl bg-gradient-to-l from-[#1a2c44]/95 via-[#121926]/95 to-[#16263b]/95 hover:from-[#223958] hover:to-[#1d324d] border border-[#ffd700]/55 hover:border-[#ffd700] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5 shadow-xl transition-all cursor-pointer"
            >
              <div className="flex items-center gap-2.5 text-right">
                <span className="w-9 h-9 rounded-xl bg-[#ffd700]/15 border border-[#ffd700]/45 flex items-center justify-center text-[#ffd700] shrink-0">
                  <Users className="w-5 h-5" />
                </span>
                <div>
                  <div className="text-xs sm:text-sm font-black text-[#ffd700]">
                    {mpRoom
                      ? `العودة لغرفة اللعب الجماعي — كود: ${mpRoom.code} (${mpRoom.players.length}/${mpRoom.maxPlayers})`
                      : 'لعب جماعي بكود (ثنائي 2 لاعبين / رباعي 4 لاعبين)'}
                  </div>
                  <div className="text-[10px] sm:text-xs text-slate-300 font-bold">
                    تاكسي · موتوسيكلات · سباق — مع ميكروفون مباشر أثناء اللعب وبدون تداخل الموسيقى
                  </div>
                </div>
              </div>
              <span className="px-3.5 py-1.5 rounded-xl bg-[#ffd700] text-slate-950 font-black text-xs flex items-center gap-1.5 shrink-0">
                <Mic className="w-3.5 h-3.5" />
                <span>{mpRoom ? 'فتح الغرفة' : 'أنشئ أو ادخل بكود'}</span>
              </span>
            </button>
          </div>

          {/* Bottom Copyright Footer */}
          <footer className="relative z-10 text-center text-[11px] sm:text-xs text-[#64748b] pt-2">
            إصدار الموبايل 1.0 • جميع الحقوق محفوظة
          </footer>
        </div>
      )}

      {/* Race Setup Screen ("إعداد السباق") */}
      {gameState === 'RACE_SETUP' && (
        <RaceSetupScreen
          config={raceConfig}
          progress={progress}
          riderStyle="green_tracksuit"
          atmosphere={atmosphere}
          graphicsMode={controls.graphicsMode}
          adsRemoved={adsRemoved}
          rewardAdBusy={rewardAdBusy}
          rewardQuota={rewardQuota}
          onWatchRewardedAd={handleWatchRewardedAd}
          onChangeAtmosphere={setAtmosphere}
          onChangeConfig={handleChangeRaceConfig}
          onSelectMoto={handleSelectMoto}
          onBuyMoto={handleBuyMoto}
          onOpenControls={() => setControlsModalOpen(true)}
          onOpenMultiplayer={() => openMultiplayerModal('race')}
          onBackToMenu={() => {
            setActiveTab('play');
            setGameState('TITLE_MENU');
          }}
          onStartRace={launchConfiguredRace}
        />
      )}

      {/* Hero of Alexandria 360° 3D Motorcycle & Vespa Garage & Tuning Screen */}
      {gameState === 'MOTO_GARAGE' && (
        <MotoGarageScreen
          progress={progress}
          atmosphere={atmosphere}
          graphicsMode={controls.graphicsMode}
          adsRemoved={adsRemoved}
          rewardAdBusy={rewardAdBusy}
          rewardQuota={rewardQuota}
          onWatchRewardedAd={handleWatchRewardedAd}
          onChangeAtmosphere={setAtmosphere}
          onSaveTuning={handleSaveMotoTuning}
          onSelectMoto={handleSelectMoto}
          onBuyMoto={handleBuyMoto}
          onBuyUpgrade={handleBuyUpgrade}
          onLaunchCorniche={launchTunedAreesMoto}
          onOpenMultiplayer={() => openMultiplayerModal('superhero')}
          onBackToMenu={() => {
            setActiveTab('play');
            setGameState('TITLE_MENU');
          }}
        />
      )}

      {/* Garage & Landmarks Sub-Views (reachable from Top Bar / Rider Modal) */}
      {!isPlayingOrPaused &&
        gameState !== 'RACE_SETUP' &&
        gameState !== 'MOTO_GARAGE' &&
        activeTab !== 'play' && (
        <div className="min-h-dvh flex flex-col bg-[#0B121C]">
          <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0D1623] px-4 sm:px-6 py-3 flex items-center justify-between gap-4">
            <button
              type="button"
              onClick={() => setActiveTab('play')}
              aria-label="رجوع للرئيسية"
              className="min-h-[42px] px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 border border-amber-400/40 text-white font-extrabold text-xs sm:text-sm flex items-center gap-2 shrink-0 transition-colors"
            >
              <ArrowRight className="w-4 h-4 text-amber-400" />
              <span>رجوع</span>
            </button>

            <div className="flex items-center gap-2 flex-wrap justify-end">
              <SeaSoundButton />
              <button
                type="button"
                onClick={() => setActiveTab('garage')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  activeTab === 'garage' ? 'bg-yellow-400 text-slate-950' : 'bg-white/5 text-slate-300'
                }`}
              >
                الجراج والتطوير
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('landmarks')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold ${
                  activeTab === 'landmarks' ? 'bg-yellow-400 text-slate-950' : 'bg-white/5 text-slate-300'
                }`}
              >
                معالم المنتزه ← قلعة قايتباي ({LANDMARKS.length})
              </button>
            </div>
          </header>

          {activeTab === 'garage' && (
            <main className="flex-1">
              <GarageView
                progress={progress}
                adsRemoved={adsRemoved}
                rewardAdBusy={rewardAdBusy}
                rewardQuota={rewardQuota}
                onWatchRewardedAd={handleWatchRewardedAd}
                onSelectMoto={handleSelectMoto}
                onBuyMoto={handleBuyMoto}
                onUpgradeTaxi={handleUpgradeTaxi}
                onSelectDistrict={handleSelectDistrict}
                onBuyDistrict={handleBuyDistrict}
                onBuyUpgrade={handleBuyUpgrade}
                onStartPlay={() => setControlsModalOpen(true)}
              />
            </main>
          )}

          {activeTab === 'landmarks' && (
            <main className="flex-1">
              <LandmarksView onStartPlay={() => setControlsModalOpen(true)} />
            </main>
          )}
        </div>
      )}

      {/* Alexandria Taxi City Hub Modal: Single 7-Level Self-Evolving Taxi + Alexandria Districts */}
      {riderModalOpen && (() => {
        const curTaxi = getTaxiLevelDef(progress.taxiLevel);
        const nextTaxi = progress.taxiLevel < TAXI_LEVELS.length ? TAXI_LEVELS[progress.taxiLevel] : null;
        const canUpgradeTaxi = Boolean(nextTaxi && progress.wallet >= nextTaxi.upgradeCost);
        const unlockedDistricts = progress.unlockedDistricts ?? ['corniche'];
        const activeDist = getAlexDistrictById(progress.selectedDistrictId);

        return (
          <div
            className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
            role="dialog"
            aria-modal="true"
          >
            <div className="w-full max-w-2xl rounded-2xl bg-[#0B111A] border-2 border-[#d4af37] shadow-2xl p-4 sm:p-6 space-y-4 my-auto max-h-[94dvh] overflow-y-auto">
              <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
                <div className="flex items-start gap-2.5">
                  <button
                    type="button"
                    onClick={() => setRiderModalOpen(false)}
                    aria-label="رجوع"
                    className="min-h-[40px] px-2.5 rounded-xl bg-white/10 hover:bg-white/15 border border-[#ffd700]/40 text-white font-extrabold text-xs flex items-center gap-1 shrink-0 transition-colors"
                  >
                    <ArrowRight className="w-4 h-4 text-[#ffd700]" />
                    <span>رجوع</span>
                  </button>
                  <div>
                    <h2 className="text-lg sm:text-2xl font-black text-[#ffd700] leading-tight">
                      مشاوير تاكسي الإسكندرية
                    </h2>
                    <p className="text-xs text-slate-300 mt-0.5">
                      طوّر تاكسي الإسكندرية (7 مستويات من سهل إلى أسطوري) وافتح المناطق الجديدة برصيد اللعبة!
                    </p>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap justify-end shrink-0">
                  <div className="px-2.5 py-1.5 rounded-lg bg-amber-400/15 border border-amber-400/40 text-amber-300 font-mono font-black text-xs tabular-nums">
                    💰 {formatEgp(progress.wallet)} ج.م
                  </div>
                  {!adsRemoved && (
                    <button
                      type="button"
                      onClick={handleWatchRewardedAd}
                      disabled={rewardAdBusy || !rewardQuota.canWatch}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed text-slate-950 font-black text-xs flex items-center gap-1 whitespace-nowrap transition-colors font-mono tabular-nums"
                    >
                      <Gift className="w-3.5 h-3.5 shrink-0" />
                      <span>
                        {rewardAdBusy
                          ? 'جاري...'
                          : rewardQuota.reason === 'cooldown'
                            ? rewardQuota.formattedCooldown
                            : rewardQuota.reason === 'daily_limit'
                              ? `الحد (${rewardQuota.claimsUsed}/${rewardQuota.maxDailyUses})`
                              : `+${formatEgp(ADMOB_CONFIG.rewardAmount)} ج.م (${rewardQuota.remainingDailyUses}/${rewardQuota.maxDailyUses})`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setRiderModalOpen(false)}
                    aria-label="إغلاق"
                    className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>

              {billingMessage && (
                <div className="px-3.5 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/45 text-emerald-200 text-xs font-bold text-center">
                  {billingMessage}
                </div>
              )}

              {/* 1. Single Self-Evolving Alexandria Taxi (7 Levels: Easy -> Legendary Hard) */}
              <div className="p-4 rounded-xl bg-[#131f30] border border-[#ffd700]/45 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-xs font-bold text-amber-300">
                      🚕 تاكسي الإسكندرية المتطور (المستوى {curTaxi.level} / {TAXI_LEVELS.length} · يتطور بالترتيب برصيد المشاوير)
                    </div>
                    <div className="text-sm sm:text-base font-black text-white mt-0.5">
                      {curTaxi.name} — صعوبة: {curTaxi.difficultyLabel}
                    </div>
                  </div>
                  <div className="text-xs font-mono font-bold text-emerald-300 tabular-nums">
                    {curTaxi.topSpeedKmh} كم/س · أجرة ×{curTaxi.fareMultiplier.toFixed(2)}
                  </div>
                </div>

                {/* 7 Progress Steps */}
                <div className="grid grid-cols-4 sm:grid-cols-7 gap-1.5">
                  {TAXI_LEVELS.map((lv) => {
                    const done = progress.taxiLevel >= lv.level;
                    const isCurrent = progress.taxiLevel === lv.level;
                    const isNext = progress.taxiLevel + 1 === lv.level;
                    return (
                      <div
                        key={lv.level}
                        className={`px-1.5 py-1.5 rounded-lg border text-center ${
                          isCurrent
                            ? 'bg-amber-400/25 border-amber-400 text-amber-200'
                            : done
                              ? 'bg-amber-400/15 border-amber-400/50 text-amber-200'
                              : isNext
                                ? 'bg-white/10 border-sky-400/50 text-sky-200'
                                : 'bg-white/5 border-white/10 text-slate-500'
                        }`}
                      >
                        <div className="text-[10px] font-black flex items-center justify-center gap-0.5">
                          {!done && !isNext && <Lock className="w-2.5 h-2.5 shrink-0" />}
                          <span>مستوى {lv.level}</span>
                        </div>
                        <div className="text-[9px] font-bold truncate">{lv.difficultyLabel}</div>
                        <div className="text-[9px] font-mono tabular-nums truncate">
                          {isCurrent
                            ? 'الحالي ✓'
                            : done
                              ? 'مفتوح ✓'
                              : `${formatEgp(lv.upgradeCost)} ج.م`}
                        </div>
                      </div>
                    );
                  })}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <div className="text-[11px] text-slate-300 space-y-0.5">
                    <div>{curTaxi.visualPerks.join(' · ')}</div>
                    {nextTaxi && (
                      <div className="text-amber-200/90 font-bold">
                        المستوى القادم ({nextTaxi.level}): {nextTaxi.name} · {nextTaxi.topSpeedKmh} كم/س · أجرة ×{nextTaxi.fareMultiplier.toFixed(2)} · {formatEgp(nextTaxi.upgradeCost)} ج.م
                      </div>
                    )}
                  </div>
                  {nextTaxi ? (
                    <button
                      type="button"
                      onClick={handleUpgradeTaxi}
                      disabled={!canUpgradeTaxi}
                      className={`px-4 py-2 rounded-xl text-xs font-black transition-colors whitespace-nowrap ${
                        canUpgradeTaxi
                          ? 'bg-amber-400 hover:bg-amber-300 text-slate-950'
                          : 'bg-white/5 text-slate-500 border border-white/10 cursor-not-allowed'
                      }`}
                    >
                      {canUpgradeTaxi
                        ? `⬆️ طوّر للمستوى ${nextTaxi.level} (${nextTaxi.difficultyLabel}) · ${formatEgp(nextTaxi.upgradeCost)} ج.م`
                        : `تحتاج ${formatEgp(nextTaxi.upgradeCost)} ج.م للمستوى ${nextTaxi.level}`}
                    </button>
                  ) : (
                    <span className="px-3 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/35 text-emerald-300 text-xs font-black">
                      ✓ أقصى مستوى أسطوري (7/7)
                    </span>
                  )}
                </div>
              </div>

              {/* 2. Choose or Unlock Alexandria Districts & Ultimate Connected City */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-slate-200">
                  اختر المنطقة أو افتح الطرق بالترتيب برصيد اللعبة — وعند فتح جميع المناطق الـ ٥ يمكنك ربط الإسكندرية كلها في مدينة واحدة!
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {ALEX_DISTRICTS.map((dist) => {
                    const owned = unlockedDistricts.includes(dist.id);
                    const active = activeDist.id === dist.id;
                    const baseDistricts = ALEX_DISTRICTS.filter((d) => !d.requiresAllOtherDistricts);
                    const ownedBaseCount = baseDistricts.filter((d) => unlockedDistricts.includes(d.id)).length;
                    const { prereqMet } = getDistrictPrereqStatus(dist.id, unlockedDistricts);
                    const canAfford = progress.wallet >= dist.price && prereqMet;
                    const isGrand = Boolean(dist.requiresAllOtherDistricts);
                    return (
                      <div
                        key={dist.id}
                        className={`p-3 rounded-xl border flex flex-col justify-between gap-2 transition-colors ${
                          isGrand ? 'sm:col-span-2' : ''
                        } ${
                          active
                            ? 'bg-[#1a2c44] border-[#ffd700]'
                            : isGrand
                              ? owned
                                ? 'bg-gradient-to-l from-amber-950/55 via-[#172133] to-slate-900 border-amber-400/50'
                                : 'bg-gradient-to-l from-amber-950/35 via-[#101827] to-[#0d1420] border-amber-500/35'
                              : owned
                                ? 'bg-[#121C29] border-white/15'
                                : 'bg-[#0e1522] border-white/10'
                        }`}
                      >
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-1.5">
                            <div className={`text-xs sm:text-sm font-black flex items-center gap-1.5 ${isGrand ? 'text-amber-300' : 'text-white'}`}>
                              <span aria-hidden="true">{dist.icon}</span>
                              <span>{dist.name}</span>
                            </div>
                            <span className="text-[10px] font-mono font-bold text-amber-300 shrink-0">
                              أجرة ×{dist.fareMultiplier.toFixed(2)}
                            </span>
                          </div>
                          <div className={`text-[10px] font-bold leading-snug ${isGrand ? 'text-amber-100/90' : 'text-sky-300'}`}>
                            {dist.featureHighlight}
                          </div>
                          {isGrand && !owned && (
                            <div className="text-[10px] font-black text-emerald-300 pt-0.5">
                              تقدم فتح المستويات والمناطق: {ownedBaseCount} / {baseDistricts.length} {prereqMet ? '✓ جاهز لربط المدينة كلها!' : '· افتح المستوى السابق أولاً'}
                            </div>
                          )}
                        </div>

                        {owned ? (
                          <button
                            type="button"
                            onClick={() => handleSelectDistrict(dist.id)}
                            className={`w-full py-1.5 rounded-lg text-xs font-black transition-colors ${
                              active
                                ? 'bg-[#ffd700] text-slate-950'
                                : 'bg-white/10 hover:bg-white/15 text-white'
                            }`}
                          >
                            {active ? (isGrand ? '👑 المدينة المترابطة المختارة ✓' : 'المنطقة المختارة ✓') : (isGrand ? '👑 اختر الإسكندرية الكاملة المترابطة' : 'اختيار المنطقة')}
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => handleBuyDistrict(dist.id, dist.price)}
                            disabled={!canAfford}
                            className={`w-full py-1.5 rounded-lg text-xs font-black transition-colors flex items-center justify-center gap-1.5 ${
                              canAfford
                                ? isGrand
                                  ? 'bg-[#ffd700] hover:bg-amber-300 text-slate-950'
                                  : 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                                : 'bg-white/5 text-slate-400 cursor-not-allowed'
                            }`}
                          >
                            {!canAfford && <Lock className="w-3.5 h-3.5 shrink-0" />}
                            <span>
                              {!prereqMet
                                ? isGrand
                                  ? `افتح جميع المناطق الـ ${baseDistricts.length} أولاً (${ownedBaseCount}/${baseDistricts.length}) · ${formatEgp(dist.price)} ج.م`
                                  : `افتح المستوى السابق أولاً · ${formatEgp(dist.price)} ج.م`
                                : canAfford
                                  ? isGrand
                                    ? `👑 اربط المدينة كلها الآن! (${formatEgp(dist.price)} ج.م)`
                                    : `🔓 افتح المنطقة الآن (${formatEgp(dist.price)} ج.م)`
                                  : `مقفولة · تُفتح بـ ${formatEgp(dist.price)} ج.م`}
                            </span>
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRiderModalOpen(false);
                      setActiveTab('landmarks');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 text-sky-300 text-xs font-bold flex items-center gap-1.5"
                  >
                    <MapPin className="w-3.5 h-3.5" />
                    <span>خريطة المعالم</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setRiderModalOpen(false);
                      openMultiplayerModal('taxi_classic');
                    }}
                    className="px-3.5 py-2 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-400/45 text-emerald-200 text-xs font-black flex items-center gap-1.5"
                  >
                    <Users className="w-3.5 h-3.5" />
                    <span>غرفة تاكسي بكود</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={() => {
                    setRiderModalOpen(false);
                    openSetupFor('taxi_classic', 'taxi');
                  }}
                  className="px-5 py-2.5 rounded-xl bg-[#ffd700] hover:bg-yellow-300 text-slate-950 font-extrabold text-sm flex items-center gap-1.5"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>انزل {activeDist.name}</span>
                </button>
              </div>
            </div>
          </div>
        );
      })()}

      {/* Pre-Play Control Settings Popup ("هتسوق إزاي؟") */}
      <ControlSettingsModal
        open={controlsModalOpen}
        controls={controls}
        atmosphere={atmosphere}
        modeTitle={MODE_LABELS[mode]}
        vehicleTitle={VEHICLE_LABELS[playerVehicleKind]}
        onChangeControls={handleChangeControls}
        onChangeAtmosphere={setAtmosphere}
        onStartGo={mode === 'race' ? launchConfiguredRace : launchDrive}
        onClose={() => setControlsModalOpen(false)}
      />

      {/* 2-Player / 4-Player Code Room & Live Voice Chat Modal */}
      <MultiplayerRoomModal
        open={mpModalOpen}
        room={mpRoom}
        localPlayerId={mpPlayerId}
        progress={progress}
        defaultAtmosphere={atmosphere}
        defaultTrackId={raceConfig.trackId}
        initialMode={mpInitialMode}
        micEnabled={micEnabled}
        speakerMuted={speakerMuted}
        micError={micError}
        roomError={mpError}
        noticeMessage={mpNotice}
        blockedPlayerIds={blockedPlayerIds}
        busy={mpBusy}
        onClose={() => setMpModalOpen(false)}
        onCreateRoom={handleCreateMpRoom}
        onJoinRoom={handleJoinMpRoom}
        onLeaveRoom={handleLeaveMpRoom}
        onUpdateRoomConfig={(cfg) => mpClientRef.current?.updateRoomConfig(cfg)}
        onToggleReady={(ready) => mpClientRef.current?.updateProfile({ ready })}
        onStartMatch={() => mpClientRef.current?.startMatch()}
        onToggleMic={handleToggleMic}
        onToggleSpeaker={handleToggleSpeaker}
        onModeratePlayer={(player, action) => setModerationTarget({ player, action })}
      />

      {/* Block / Ban / Report Player Modal (Available in Lobby, Live Gameplay, Pause & Results) */}
      <PlayerModerationModal
        target={moderationTarget?.player ?? null}
        initialAction={moderationTarget?.action ?? 'report'}
        isHost={Boolean(mpRoom && mpPlayerId && mpRoom.hostId === mpPlayerId)}
        isBlocked={Boolean(
          moderationTarget && blockedPlayerIds.includes(moderationTarget.player.id),
        )}
        onClose={() => setModerationTarget(null)}
        onBlock={(targetId) => mpClientRef.current?.blockPlayer(targetId)}
        onUnblock={(targetId) => mpClientRef.current?.unblockPlayer(targetId)}
        onBanFromRoom={(targetId) => mpClientRef.current?.banPlayerFromRoom(targetId)}
        onReport={(params: {
          targetId: string;
          reason: ReportReasonId;
          details: string;
          alsoBlock: boolean;
          alsoBan: boolean;
        }) => mpClientRef.current?.reportPlayer(params)}
      />

      {isPlayingOrPaused && (
        <main
          className="fixed inset-0 z-20 overflow-hidden m-0 p-0"
          style={{ top: 0, left: 0, right: 0, bottom: 0, width: '100%', height: '100%', background: 'transparent' }}
        >
          {/* Full-Screen 3D Game Canvas starting strictly at y = 0 */}
          <div
            className="absolute inset-0 m-0 p-0"
            style={{ top: 0, left: 0, width: '100%', height: '100%', background: 'transparent' }}
          >
            <GameScene3D
              gameState={gameState}
              mode={mode}
              playerVehicleKind={playerVehicleKind}
              cameraMode={cameraMode}
              atmosphere={atmosphere}
              controlSettings={controls}
              progress={
                mpRoom
                  ? { ...progress, selectedDistrictId: mpRoom.districtId }
                  : progress
              }
              raceConfig={
                mpRoom && mpRoom.mode === 'race'
                  ? { ...raceConfig, trackId: mpRoom.trackId, subMode: 'race' }
                  : raceConfig
              }
              runId={runId}
              multiplayerRoom={mpRoom}
              localPlayerId={mpPlayerId}
              remotePlayersRef={remotePlayersRef}
              onLocalMultiplayerState={handleLocalMpTelemetry}
              onHudUpdate={setHud}
              onInstantEarn={handleInstantEarn}
              onSpendMoney={handleSpendMoney}
              onGameOver={handleGameOver}
              onCycleCamera={handleCycleCamera}
            />
          </div>

          {/* Direct Floating Transparent Overlay at position: absolute, top: 10px — Works cleanly in Portrait & Landscape with ZERO black box */}
          <div
            className="pointer-events-auto flex flex-nowrap items-center justify-between gap-2 overflow-x-auto no-scrollbar text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.92)]"
            style={{
              position: 'absolute',
              top: 'max(10px, env(safe-area-inset-top))',
              left: 'max(10px, env(safe-area-inset-left))',
              right: 'max(10px, env(safe-area-inset-right))',
              zIndex: 30,
              background: 'transparent',
            }}
          >
            {/* Right side (RTL start): Back + Speed + Money + Points + Fuel */}
            <div className="flex items-center gap-2 sm:gap-2.5 flex-nowrap shrink-0" style={{ background: 'transparent' }}>
              <button
                type="button"
                onClick={handleBackFromPlay}
                aria-label="رجوع"
                className="border-0 p-0 text-white font-extrabold text-[11px] flex items-center gap-0.5 whitespace-nowrap active:opacity-60"
                style={{ background: 'transparent' }}
              >
                <ArrowRight className="w-3.5 h-3.5 text-white" />
                <span>رجوع</span>
              </button>

              <span className="text-[11px] font-extrabold text-white font-mono tabular-nums whitespace-nowrap">
                {hud.points}
              </span>

              {mode === 'race' ? (
                <>
                  <span className="flex items-center gap-0.5 text-[11px] font-extrabold text-white whitespace-nowrap">
                    <Flag className="w-3 h-3" />
                    <span>{hud.raceLap ?? 1}/{hud.raceTotalLaps ?? 1}</span>
                  </span>
                  <span className="text-[11px] font-extrabold font-mono tabular-nums text-white whitespace-nowrap">
                    {formatRaceTime(hud.raceTimeSec ?? 0)}
                  </span>
                  {raceConfig.subMode === 'race' && (
                    <span className="flex items-center gap-0.5 text-[11px] font-extrabold text-white whitespace-nowrap">
                      <Trophy className="w-3 h-3" />
                      <span>#{hud.racePosition ?? 1}</span>
                    </span>
                  )}
                </>
              ) : mode === 'mashrou3' ? (
                <span className="flex items-center gap-0.5 text-[11px] font-extrabold text-white whitespace-nowrap">
                  <Users className="w-3 h-3" />
                  <span>{hud.passengersLoaded}/14</span>
                </span>
              ) : (
                <span className="text-[11px] font-extrabold text-white font-mono tabular-nums whitespace-nowrap">
                  {hud.earnings}ج
                </span>
              )}

              <span className="text-[11px] font-mono font-extrabold text-white whitespace-nowrap">
                {hud.speedKmh} كم/س
              </span>

              <span className="flex items-center gap-0.5 text-[10px] font-mono font-bold text-white/95 whitespace-nowrap">
                <Fuel className="w-2.5 h-2.5 text-white" />
                <span>{Math.round((hud.fuel / hud.maxFuel) * 100)}%</span>
              </span>

              {hud.timeLeftSec !== null && (
                <span className="text-white font-mono text-[11px] font-extrabold whitespace-nowrap">
                  {hud.timeLeftSec}ث
                </span>
              )}

              {hud.passenger && (
                <span className="text-[10px] font-extrabold text-white whitespace-nowrap">
                  ← {hud.passenger.destinationName} ({Math.max(0, Math.round(hud.passenger.destinationDistM))}م)
                </span>
              )}
            </div>

            {/* Left side (RTL end): Transparent Borderless Floating Action Buttons — ZERO black background */}
            <div className="flex items-center gap-2 sm:gap-2.5 flex-nowrap shrink-0" style={{ background: 'transparent' }}>
              <button
                type="button"
                onClick={cycleAtmosphere}
                aria-label="تبديل النهار والغروب والليل"
                className="border-0 p-0 text-white font-bold text-[10px] flex items-center gap-0.5 whitespace-nowrap active:opacity-60"
                style={{ background: 'transparent' }}
              >
                {atmosphere === 'day' ? (
                  <Sun className="w-3.5 h-3.5 text-yellow-300" />
                ) : atmosphere === 'sunset' ? (
                  <Sunset className="w-3.5 h-3.5 text-orange-300" />
                ) : (
                  <Moon className="w-3.5 h-3.5 text-sky-300" />
                )}
                <span>{atmosphere === 'day' ? 'نهار' : atmosphere === 'sunset' ? 'غروب' : 'ليل'}</span>
              </button>

              <button
                type="button"
                onClick={handleCycleCamera}
                aria-label="تبديل الكاميرا"
                className="border-0 p-0 text-white font-bold text-[10px] flex items-center gap-0.5 whitespace-nowrap active:opacity-60"
                style={{ background: 'transparent' }}
              >
                <Camera className="w-3.5 h-3.5" />
                <span className="hidden lg:inline landscape-hide-label">تبديل الكاميرا</span>
              </button>

              <button
                type="button"
                onClick={() => setControlsModalOpen(true)}
                aria-label="الإعدادات"
                className="border-0 p-0 text-white font-bold text-[10px] flex items-center gap-0.5 whitespace-nowrap active:opacity-60"
                style={{ background: 'transparent' }}
              >
                <SlidersHorizontal className="w-3.5 h-3.5" />
                <span className="hidden lg:inline landscape-hide-label">الإعدادات</span>
              </button>

              {mpRoom && (
                <>
                  <button
                    type="button"
                    onClick={handleToggleMic}
                    aria-label={micEnabled ? 'كتم المايك' : 'تشغيل المايك'}
                    className={`px-2 py-0.5 rounded-lg border font-black text-[10px] flex items-center gap-1 whitespace-nowrap active:opacity-75 ${
                      micEnabled
                        ? 'bg-emerald-500/90 border-emerald-200 text-slate-950'
                        : 'bg-rose-500/75 border-rose-200/70 text-white'
                    }`}
                  >
                    {micEnabled ? <Mic className="w-3 h-3" /> : <MicOff className="w-3 h-3" />}
                    <span>{micEnabled ? 'المايك شغال' : 'تشغيل المايك'}</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleToggleSpeaker}
                    aria-label={speakerMuted ? 'فتح سماع الأصدقاء' : 'كتم سماع الأصدقاء'}
                    className="border-0 p-0 text-white font-bold text-[10px] flex items-center gap-0.5 whitespace-nowrap active:opacity-60"
                    style={{ background: 'transparent' }}
                  >
                    {speakerMuted ? (
                      <HeadphoneOff className="w-3.5 h-3.5 text-amber-300" />
                    ) : (
                      <Headphones className="w-3.5 h-3.5 text-emerald-300" />
                    )}
                  </button>
                </>
              )}

              <SeaSoundButton compact />

              <button
                type="button"
                onClick={handleToggleMute}
                aria-label={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
                className="border-0 p-0 text-white font-bold text-[10px] flex items-center gap-0.5 whitespace-nowrap active:opacity-60"
                style={{ background: 'transparent' }}
              >
                {muted ? <VolumeX className="w-3.5 h-3.5" /> : <Volume2 className="w-3.5 h-3.5" />}
                <span className="hidden lg:inline landscape-hide-label">الصوت</span>
              </button>

              <button
                type="button"
                onClick={() => setGameState((s) => (s === 'PLAYING' ? 'PAUSED' : 'PLAYING'))}
                aria-label={gameState === 'PAUSED' ? 'كمل' : 'إيقاف'}
                className="border-0 p-0 text-white font-extrabold text-[11px] flex items-center gap-0.5 whitespace-nowrap active:opacity-60"
                style={{ background: 'transparent' }}
              >
                {gameState === 'PAUSED' ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
                <span>{gameState === 'PAUSED' ? 'كمل' : 'إيقاف'}</span>
              </button>
            </div>
          </div>

          {/* Live Multiplayer Room Roster & Voice Strip during 2-Player / 4-Player Gameplay (Tap any peer to Block / Report) */}
          {mpRoom && gameState === 'PLAYING' && (
            <div
              className="pointer-events-auto flex items-center gap-1.5 flex-wrap"
              style={{
                position: 'absolute',
                top: 'calc(max(10px, env(safe-area-inset-top)) + 26px)',
                right: 'max(10px, env(safe-area-inset-right))',
                zIndex: 29,
              }}
            >
              <span className="px-2 py-0.5 rounded-md bg-black/55 border border-[#ffd700]/45 text-[#ffd700] font-mono text-[10px] font-black">
                غرفة {mpRoom.code}
              </span>
              {mpRoom.players.map((p) => {
                const isMe = p.id === mpPlayerId;
                const isBlocked = blockedPlayerIds.includes(p.id);
                if (isMe) {
                  return (
                    <span
                      key={p.id}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 border ${
                        p.speaking
                          ? 'bg-emerald-500/85 border-emerald-200 text-slate-950'
                          : 'bg-black/50 border-[#ffd700]/40 text-white'
                      }`}
                    >
                      {p.micEnabled ? (
                        <Mic className="w-2.5 h-2.5 shrink-0" />
                      ) : (
                        <MicOff className="w-2.5 h-2.5 shrink-0 opacity-60" />
                      )}
                      <span className="max-w-[78px] truncate">{p.name}</span>
                    </span>
                  );
                }
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => setModerationTarget({ player: p, action: 'report' })}
                    title="اضغط لحظره أو الإبلاغ عنه"
                    className={`px-2 py-0.5 rounded-md text-[10px] font-bold flex items-center gap-1 border active:scale-95 transition-transform ${
                      isBlocked
                        ? 'bg-rose-900/75 border-rose-400/70 text-rose-200'
                        : p.speaking
                          ? 'bg-emerald-500/85 border-emerald-200 text-slate-950'
                          : 'bg-black/55 hover:bg-black/75 border-white/20 text-white'
                    }`}
                  >
                    {isBlocked ? (
                      <Ban className="w-2.5 h-2.5 shrink-0 text-rose-300" />
                    ) : p.micEnabled ? (
                      <Mic className="w-2.5 h-2.5 shrink-0" />
                    ) : (
                      <MicOff className="w-2.5 h-2.5 shrink-0 opacity-60" />
                    )}
                    <span className="max-w-[78px] truncate">{p.name}</span>
                    <Flag className="w-2.5 h-2.5 shrink-0 text-amber-300 opacity-85" />
                  </button>
                );
              })}
            </div>
          )}

          {/* Live Moderation Confirmation Toast during Gameplay */}
          {mpNotice && gameState === 'PLAYING' && (
            <div
              className="pointer-events-none px-3.5 py-1.5 rounded-xl bg-[#0B111A]/92 border border-emerald-400/60 text-emerald-200 text-xs font-black shadow-xl text-center"
              style={{
                position: 'absolute',
                top: 'calc(max(10px, env(safe-area-inset-top)) + 56px)',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 35,
              }}
            >
              {mpNotice}
            </div>
          )}

          {/* 3-Second Transparent Intro Hint Only (المنتزه - بحري · ملف دوران · لف وارجع) — Auto-unmounts after 3 seconds, zero background */}
          {introHintVisible && gameState === 'PLAYING' && (
            <div
              className="pointer-events-none flex items-center justify-center gap-2 text-[10px] font-bold text-white/95 whitespace-nowrap [text-shadow:0_1px_3px_rgba(0,0,0,0.92)]"
              style={{
                position: 'absolute',
                top: 'calc(max(10px, env(safe-area-inset-top)) + 22px)',
                left: '50%',
                transform: 'translateX(-50%)',
                zIndex: 30,
                background: 'transparent',
              }}
            >
              <span>{hud.travelDir === 1 ? 'بحري ← المنتزه' : 'المنتزه ← بحري'}</span>
              <span>·</span>
              <span>ملف دوران · لف وارجع</span>
            </div>
          )}

          {gameState === 'PAUSED' && (
            <div className="absolute inset-0 bg-[#0B121C]/65 flex items-center justify-center p-4 z-40 overflow-y-auto">
                <div className="w-full max-w-sm rounded-2xl bg-[#090B10] border-2 border-yellow-400 p-6 text-center space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={handleBackFromPlay}
                      aria-label="رجوع"
                      className="min-h-[36px] px-3 rounded-xl bg-white/10 hover:bg-white/15 border border-amber-400/40 text-white font-bold text-xs flex items-center gap-1"
                    >
                      <ArrowRight className="w-4 h-4 text-amber-400" />
                      <span>رجوع</span>
                    </button>
                    <h2 className="text-xl font-extrabold text-yellow-400">استراحة على الكورنيش</h2>
                    <span className="w-12" aria-hidden="true" />
                  </div>
                  <p className="text-sm text-slate-300">
                    النقاط: <strong className="text-yellow-400 font-mono">{hud.points}</strong> · المسافة:{' '}
                    <strong className="text-sky-300 font-mono">{(hud.distanceM / 1000).toFixed(2)} كم</strong>
                  </p>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={handleCycleCamera}
                      className="py-2 px-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex flex-col items-center gap-1"
                    >
                      <Camera className="w-4 h-4 text-sky-300" />
                      <span>{CAMERA_LABELS[cameraMode]}</span>
                    </button>
                    <button
                      type="button"
                      onClick={cycleAtmosphere}
                      className="py-2 px-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex flex-col items-center gap-1"
                    >
                      {atmosphere === 'day' ? (
                        <Sun className="w-4 h-4 text-yellow-300" />
                      ) : atmosphere === 'sunset' ? (
                        <Sunset className="w-4 h-4 text-orange-300" />
                      ) : (
                        <Moon className="w-4 h-4 text-sky-300" />
                      )}
                      <span>{currentTod.badge}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => setControlsModalOpen(true)}
                      className="py-2 px-2 rounded-xl bg-white/10 hover:bg-white/15 text-white font-bold text-xs flex flex-col items-center gap-1"
                    >
                      <SlidersHorizontal className="w-4 h-4 text-amber-300" />
                      <span>التحكم</span>
                    </button>
                  </div>
                  <div className="flex flex-col gap-2.5">
                    {mpRoom && (
                      <>
                        <button
                          type="button"
                          onClick={handleToggleMic}
                          className={`w-full py-2.5 rounded-xl border font-black text-sm flex items-center justify-center gap-2 ${
                            micEnabled
                              ? 'bg-emerald-500 border-emerald-300 text-slate-950'
                              : 'bg-rose-500/20 border-rose-400/50 text-rose-200'
                          }`}
                        >
                          {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                          <span>{micEnabled ? 'المايك مفتوح (اضغط للكتم)' : 'تشغيل المايك أثناء اللعب'}</span>
                        </button>

                        {mpRoom.players.some((p) => p.id !== mpPlayerId) && (
                          <div className="p-2.5 rounded-xl bg-white/[0.04] border border-white/10 space-y-1.5 text-right">
                            <div className="text-[11px] font-black text-slate-300">
                              إدارة اللاعبين (حظر / إبلاغ)
                            </div>
                            {mpRoom.players
                              .filter((p) => p.id !== mpPlayerId)
                              .map((p) => {
                                const isBlocked = blockedPlayerIds.includes(p.id);
                                return (
                                  <div
                                    key={p.id}
                                    className="flex items-center justify-between gap-2 text-xs py-1"
                                  >
                                    <span className="font-bold text-white truncate">
                                      {p.name} {isBlocked ? '(محظور)' : ''}
                                    </span>
                                    <div className="flex items-center gap-1 shrink-0">
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setModerationTarget({ player: p, action: 'block' })
                                        }
                                        className="px-2 py-1 rounded-lg bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/50 text-rose-200 text-[10px] font-black flex items-center gap-1"
                                      >
                                        <Ban className="w-3 h-3" />
                                        <span>{isBlocked ? 'إلغاء' : 'حظر'}</span>
                                      </button>
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setModerationTarget({ player: p, action: 'report' })
                                        }
                                        className="px-2 py-1 rounded-lg bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/50 text-amber-200 text-[10px] font-black flex items-center gap-1"
                                      >
                                        <Flag className="w-3 h-3" />
                                        <span>إبلاغ</span>
                                      </button>
                                    </div>
                                  </div>
                                );
                              })}
                          </div>
                        )}
                      </>
                    )}
                    <SeaSoundButton fullWidth />
                    <button
                      type="button"
                      onClick={() => setGameState('PLAYING')}
                      className="w-full py-2.5 rounded-xl bg-yellow-400 text-slate-950 font-extrabold text-sm"
                    >
                      استئناف اللعب
                    </button>
                    {!mpRoom && (
                      <button
                        type="button"
                        onClick={launchDrive}
                        className="w-full py-2.5 rounded-xl bg-white/10 text-white font-bold text-sm"
                      >
                        إعادة الجولة
                      </button>
                    )}
                    {mpRoom ? (
                      <button
                        type="button"
                        onClick={handleLeaveMpRoom}
                        className="w-full py-2.5 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 text-sm font-bold"
                      >
                        مغادرة الغرفة الجماعية
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('play');
                          setGameState('TITLE_MENU');
                        }}
                        className="w-full py-2.5 rounded-xl bg-white/5 hover:bg-white/10 text-slate-200 hover:text-white text-sm font-bold flex items-center justify-center gap-1.5"
                      >
                        <ArrowRight className="w-4 h-4 text-amber-400" />
                        <span>القائمة الرئيسية</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* End Results & Crash Screen ("شاشة النهاية والإحصائيات / وقعت!") — Black Card with Yellow Border */}
            {gameState === 'GAME_OVER' && lastSummary && (
              <div className="absolute inset-0 bg-black/88 flex items-center justify-center p-3 sm:p-5 z-30 overflow-y-auto">
                <div className="w-full max-w-md rounded-2xl bg-[#07090D] border-2 border-yellow-400 p-5 sm:p-6 space-y-5 shadow-2xl my-auto">
                  <div className="flex items-start gap-3">
                    {lastSummary.fellDuringStunt ? (
                      <AlertTriangle className="w-8 h-8 text-yellow-400 shrink-0 mt-0.5" />
                    ) : lastSummary.reachedMandara ? (
                      <Trophy className="w-8 h-8 text-yellow-400 shrink-0 mt-0.5" />
                    ) : (
                      <Flag className="w-7 h-7 text-yellow-400 shrink-0 mt-0.5" />
                    )}
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-black text-yellow-400">
                        {lastSummary.fellDuringStunt
                          ? 'وقعت!'
                          : lastSummary.raceTrackId
                            ? lastSummary.raceSubMode === 'practice'
                              ? 'انتهى التمرين الحر!'
                              : lastSummary.racePosition === 1
                                ? 'بطل تحدي الأبطال! المركز الأول!'
                                : 'نتيجة تحدي الأبطال'
                            : lastSummary.reachedMandara
                              ? 'وصلت قلعة قايتباي ببحري بالسلامة!'
                              : 'نتائج الجولة'}
                      </h2>
                      <p className="text-xs sm:text-sm text-slate-200 mt-1">{lastSummary.reason}</p>
                      {lastSummary.isNewRecord && (
                        <span className="inline-block mt-1.5 px-2.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-400/50 text-emerald-300 text-xs font-extrabold">
                          رقم قياسي جديد على هذا المسار!
                        </span>
                      )}
                    </div>
                  </div>

                  {/* Stats Grid */}
                  <div className="grid grid-cols-2 gap-3 py-3.5 border-y border-yellow-400/25 text-center">
                    {lastSummary.raceTimeSec !== undefined ? (
                      <>
                        <div className="p-2.5 rounded-xl bg-white/5">
                          <div className="text-[11px] text-slate-400">الوقت المسجل</div>
                          <div className="text-xl font-black text-yellow-400 font-mono tabular-nums mt-0.5">
                            {formatRaceTime(lastSummary.raceTimeSec)}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white/5">
                          <div className="text-[11px] text-slate-400">
                            {lastSummary.raceSubMode === 'practice' ? 'وضع التدريب' : 'الترتيب النهائي'}
                          </div>
                          <div className="text-xl font-black text-sky-400 font-mono tabular-nums mt-0.5">
                            {lastSummary.raceSubMode === 'practice'
                              ? 'تمرين حر'
                              : `${lastSummary.racePosition ?? 1} / 5`}
                          </div>
                        </div>
                      </>
                    ) : (
                      <>
                        <div className="p-2.5 rounded-xl bg-white/5">
                          <div className="text-[11px] text-slate-400">إجمالي النقاط</div>
                          <div className="text-xl font-black text-yellow-400 font-mono tabular-nums mt-0.5">
                            {lastSummary.points}
                          </div>
                        </div>
                        <div className="p-2.5 rounded-xl bg-white/5">
                          <div className="text-[11px] text-slate-400">المسافة المقطوعة</div>
                          <div className="text-xl font-black text-sky-400 font-mono tabular-nums mt-0.5">
                            {(lastSummary.distanceM / 1000).toFixed(2)} كم
                          </div>
                        </div>
                      </>
                    )}
                    <div className="p-2.5 rounded-xl bg-white/5">
                      <div className="text-[11px] text-slate-400">أعلى سرعة</div>
                      <div className="text-xl font-black text-emerald-400 font-mono tabular-nums mt-0.5">
                        {lastSummary.topSpeedKmh} كم/س
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-white/5">
                      <div className="text-[11px] text-slate-400">
                        {lastSummary.raceTrackId ? 'إجمالي النقاط' : 'المرات القريبة (التغريز)'}
                      </div>
                      <div className="text-xl font-black text-white font-mono tabular-nums mt-0.5">
                        {lastSummary.raceTrackId ? lastSummary.points : lastSummary.nearMisses}
                      </div>
                    </div>
                  </div>

                  {/* Vehicle Unlock Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between text-xs font-bold">
                      <span className="text-slate-300">تقدم فتح: {nextTier.name}</span>
                      <span className="text-yellow-400 font-mono">
                        {progress.totalPoints} / {nextTier.requiredPoints}
                      </span>
                    </div>
                    <div className="h-3 w-full rounded-full bg-white/10 overflow-hidden border border-yellow-400/30">
                      <div
                        className="h-full bg-yellow-400 transition-all duration-300"
                        style={{ width: `${unlockPct}%` }}
                      />
                    </div>
                  </div>

                  {!adsRemoved && (
                    <div className="space-y-2">
                      <button
                        type="button"
                        onClick={handleWatchRewardedAd}
                        disabled={rewardAdBusy || !rewardQuota.canWatch}
                        className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 disabled:cursor-not-allowed border border-emerald-300 text-slate-950 font-black text-xs sm:text-sm flex items-center justify-center gap-2 shadow-lg transition-colors font-mono tabular-nums"
                      >
                        <Gift className="w-4 h-4 shrink-0" />
                        <span>
                          {rewardAdBusy
                            ? 'جاري تحميل الإعلان...'
                            : rewardQuota.reason === 'cooldown'
                              ? `انتظر ${rewardQuota.formattedCooldown} للمكافأة القادمة`
                              : rewardQuota.reason === 'daily_limit'
                                ? `تم استهلاك الحد اليومي (${rewardQuota.claimsUsed}/${rewardQuota.maxDailyUses})`
                                : `شاهد إعلان وخد مكافأة (+${formatEgp(ADMOB_CONFIG.rewardAmount)} ج.م · متبقي ${rewardQuota.remainingDailyUses}/${rewardQuota.maxDailyUses})`}
                        </span>
                      </button>
                      {billingMessage && (
                        <div className="px-3 py-2 rounded-xl bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-xs font-bold text-center">
                          {billingMessage}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Multiplayer Room Standings (2-Player / 4-Player) */}
                  {mpRoom && (
                    <div className="p-3 rounded-xl bg-[#111927] border border-[#ffd700]/40 space-y-2">
                      <div className="flex items-center justify-between text-xs font-black text-[#ffd700]">
                        <span>ترتيب الغرفة ({mpRoom.code})</span>
                        <span>{mpRoom.maxPlayers === 2 ? 'ثنائي' : 'رباعي'}</span>
                      </div>
                      <div className="space-y-1.5">
                        {[...mpRoom.players]
                          .sort((a, b) => {
                            if (a.finishRank && b.finishRank) return a.finishRank - b.finishRank;
                            if (a.finishRank) return -1;
                            if (b.finishRank) return 1;
                            return b.points - a.points || b.distanceM - a.distanceM;
                          })
                          .map((p, idx) => (
                            <div
                              key={p.id}
                              className="px-2.5 py-1.5 rounded-lg bg-white/5 flex items-center justify-between gap-2 text-xs"
                            >
                              <span className="font-bold text-white truncate">
                                #{idx + 1} {p.name} {p.id === mpPlayerId ? '(أنت)' : ''}
                              </span>
                              <div className="flex items-center gap-1.5 shrink-0">
                                <span className="font-mono text-amber-300 font-bold">
                                  {p.points} نقطة · {(p.distanceM / 1000).toFixed(2)} كم
                                </span>
                                {p.id !== mpPlayerId && (
                                  <>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setModerationTarget({ player: p, action: 'block' })
                                      }
                                      aria-label={`حظر ${p.name}`}
                                      title="حظر اللاعب"
                                      className="p-1 rounded-md bg-rose-500/20 hover:bg-rose-500/35 border border-rose-400/45 text-rose-200"
                                    >
                                      <Ban className="w-3 h-3" />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setModerationTarget({ player: p, action: 'report' })
                                      }
                                      aria-label={`إبلاغ عن ${p.name}`}
                                      title="إبلاغ عن اللاعب"
                                      className="p-1 rounded-md bg-amber-500/20 hover:bg-amber-500/35 border border-amber-400/45 text-amber-200"
                                    >
                                      <Flag className="w-3 h-3" />
                                    </button>
                                  </>
                                )}
                              </div>
                            </div>
                          ))}
                      </div>
                      {mpNotice && (
                        <div className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-400/40 text-emerald-200 text-[11px] font-bold text-center">
                          {mpNotice}
                        </div>
                      )}
                    </div>
                  )}

                  {mpRoom ? (
                    <div className="grid grid-cols-2 gap-2.5">
                      <button
                        type="button"
                        onClick={() => {
                          if (mpRoom.hostId === mpPlayerId) {
                            mpClientRef.current?.returnToLobby();
                          } else {
                            setGameState('TITLE_MENU');
                            setActiveTab('play');
                            setMpModalOpen(true);
                          }
                        }}
                        className="py-3 px-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5"
                      >
                        <Users className="w-4 h-4" />
                        <span>العودة للغرفة</span>
                      </button>
                      <button
                        type="button"
                        onClick={handleLeaveMpRoom}
                        className="py-3 px-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/40 text-rose-200 font-extrabold text-xs sm:text-sm"
                      >
                        مغادرة الغرفة
                      </button>
                    </div>
                  ) : (
                    <div
                      className={`grid gap-2.5 ${
                        lastSummary.raceTrackId || mode === 'superhero' ? 'grid-cols-3' : 'grid-cols-2'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={lastSummary.raceTrackId ? launchConfiguredRace : launchDrive}
                        className="py-3 px-3 rounded-xl bg-yellow-400 hover:bg-yellow-300 text-slate-950 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1.5"
                      >
                        <RotateCcw className="w-4 h-4" />
                        <span>العب تاني</span>
                      </button>
                      {lastSummary.raceTrackId && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('play');
                            setGameState('RACE_SETUP');
                          }}
                          className="py-3 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-300 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1"
                        >
                          <ArrowRight className="w-4 h-4" />
                          <span>إعداد تحدي الأبطال</span>
                        </button>
                      )}
                      {!lastSummary.raceTrackId && mode === 'superhero' && (
                        <button
                          type="button"
                          onClick={() => {
                            setActiveTab('play');
                            setGameState('MOTO_GARAGE');
                          }}
                          className="py-3 px-3 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/50 text-amber-300 font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1"
                        >
                          <ArrowRight className="w-4 h-4" />
                          <span>الجراج</span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          setActiveTab('play');
                          setGameState('TITLE_MENU');
                        }}
                        className="py-3 px-3 rounded-xl bg-white/10 hover:bg-white/15 text-white font-extrabold text-xs sm:text-sm flex items-center justify-center gap-1"
                      >
                        <ArrowRight className="w-4 h-4 text-amber-400" />
                        <span>الرئيسية</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>
            )}
        </main>
      )}
    </div>
  );
}
