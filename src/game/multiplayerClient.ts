import Peer, { DataConnection, MediaConnection } from 'peerjs';
import {
  AlexDistrictId,
  BlockedPlayerEntry,
  ChallengePayoutEvent,
  ChampionsMode,
  ChampionsPlayerInfo,
  ChampionsRemoteTelemetry,
  ChampionsRoomState,
  PendingChallengeDebt,
  PlayerProfile,
  RaceTrackId,
  ReportReasonId,
} from './types';

const CLIENT_ID_KEY = 'alex_champions_client_id_v1';
const BLOCKED_PLAYERS_KEY = 'alex_champions_blocked_v1';

const WS_CONNECT_TIMEOUT_MS = 2200;
const PEER_BROKER_TIMEOUT_MS = 3800;
const WS_ROOM_CREATE_ACK_TIMEOUT_MS = 1600;
const P2P_JOIN_TIMEOUT_MS = 6500;

interface PeerBrokerConfig {
  label: string;
  host?: string;
  port?: number;
  path?: string;
  secure?: boolean;
}

const PEER_BROKERS: PeerBrokerConfig[] = [
  // Primary official PeerJS Cloud signaling server (HTTPS/WSS on port 443)
  { label: 'peerjs-cloud', host: '0.peerjs.com', port: 443, path: '/', secure: true },
  // Secondary PeerJS default config (uses PeerJS SDK built-in defaults)
  { label: 'peerjs-default' },
];

export function getLocalPlayerId(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_ID_KEY);
    if (existing && existing.length >= 8) return existing;
    const created =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `alex_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
    window.localStorage.setItem(CLIENT_ID_KEY, created);
    return created;
  } catch {
    return `alex_${Date.now().toString(36)}`;
  }
}

export function loadBlockedPlayers(): BlockedPlayerEntry[] {
  try {
    const raw = window.localStorage.getItem(BLOCKED_PLAYERS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is BlockedPlayerEntry =>
        x && typeof x.playerId === 'string' && typeof x.nickname === 'string',
    );
  } catch {
    return [];
  }
}

export function saveBlockedPlayers(list: BlockedPlayerEntry[]): void {
  try {
    window.localStorage.setItem(BLOCKED_PLAYERS_KEY, JSON.stringify(list.slice(0, 100)));
  } catch {
    // Ignore storage quota errors
  }
}

function generateLocalFourDigitCode(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
      const arr = new Uint32Array(1);
      crypto.getRandomValues(arr);
      return String(1000 + (arr[0] % 9000));
    }
  } catch {
    // Fallback to Math.random
  }
  return String(Math.floor(1000 + Math.random() * 9000));
}

interface NativeAndroidMicBridge {
  requestMicrophonePermission?: () => void;
  requestAudioPermission?: () => void;
  requestMicPermission?: () => void;
  openAppSettings?: () => void;
}

interface MedianPermissionsBridge {
  permissions?: {
    request?: (perms: string[]) => void;
  };
  android?: {
    appSettings?: () => void;
  };
}

interface LegacyNavigator extends Navigator {
  getUserMedia?: (
    constraints: MediaStreamConstraints,
    success: (stream: MediaStream) => void,
    error: (err: unknown) => void,
  ) => void;
  webkitGetUserMedia?: (
    constraints: MediaStreamConstraints,
    success: (stream: MediaStream) => void,
    error: (err: unknown) => void,
  ) => void;
}

export async function checkMicrophonePermissionState(): Promise<'granted' | 'denied' | 'prompt' | 'unknown'> {
  try {
    if (typeof navigator !== 'undefined' && navigator.permissions?.query) {
      const status = await navigator.permissions.query({
        name: 'microphone' as PermissionName,
      });
      if (status.state === 'granted' || status.state === 'denied' || status.state === 'prompt') {
        return status.state;
      }
    }
  } catch {
    // Permissions API not supported on some Android WebViews
  }
  return 'unknown';
}

/**
 * Triggers Android microphone permission & audio capture synchronously inside an onClick touch gesture.
 * Supports standard Android `navigator.mediaDevices.getUserMedia({ audio: true })`,
 * legacy Android `webkitGetUserMedia`, Median/GoNative, Cordova, and custom Android APK JS bridges.
 */
export function requestAndroidMicrophoneStream(): {
  streamPromise?: Promise<MediaStream>;
  syncError?: unknown;
} {
  try {
    const win = window as unknown as {
      Android?: NativeAndroidMicBridge;
      AndroidBridge?: NativeAndroidMicBridge;
      AndroidInterface?: NativeAndroidMicBridge;
      NativeAndroid?: NativeAndroidMicBridge;
      median?: MedianPermissionsBridge;
      gonative?: MedianPermissionsBridge;
    };
    const bridge = win.Android ?? win.AndroidBridge ?? win.AndroidInterface ?? win.NativeAndroid;
    bridge?.requestMicrophonePermission?.();
    bridge?.requestAudioPermission?.();
    bridge?.requestMicPermission?.();
    win.median?.permissions?.request?.(['microphone']);
    win.gonative?.permissions?.request?.(['microphone']);
  } catch {
    // Ignore optional native bridge errors
  }

  try {
    if (
      typeof navigator !== 'undefined' &&
      navigator.mediaDevices &&
      typeof navigator.mediaDevices.getUserMedia === 'function'
    ) {
      return {
        streamPromise: navigator.mediaDevices.getUserMedia({ audio: true }),
      };
    }

    const legacyNav = typeof navigator !== 'undefined' ? (navigator as LegacyNavigator) : null;
    const legacyGetUserMedia = legacyNav?.webkitGetUserMedia ?? legacyNav?.getUserMedia;
    if (legacyNav && typeof legacyGetUserMedia === 'function') {
      return {
        streamPromise: new Promise<MediaStream>((resolve, reject) => {
          legacyGetUserMedia.call(legacyNav, { audio: true }, resolve, reject);
        }),
      };
    }

    return {
      syncError: {
        name: 'MediaDevicesUnavailable',
        message: 'Microphone capture interface unavailable',
      },
    };
  } catch (err) {
    return { syncError: err };
  }
}

export function canOpenNativeAndroidSettings(): boolean {
  try {
    const win = window as unknown as {
      Android?: NativeAndroidMicBridge;
      AndroidBridge?: NativeAndroidMicBridge;
      AndroidInterface?: NativeAndroidMicBridge;
      NativeAndroid?: NativeAndroidMicBridge;
      median?: MedianPermissionsBridge;
      gonative?: MedianPermissionsBridge;
    };
    const bridge = win.Android ?? win.AndroidBridge ?? win.AndroidInterface ?? win.NativeAndroid;
    return (
      typeof bridge?.openAppSettings === 'function' ||
      typeof win.median?.android?.appSettings === 'function' ||
      typeof win.gonative?.android?.appSettings === 'function'
    );
  } catch {
    return false;
  }
}

export function openNativeAndroidAppSettings(): void {
  try {
    const win = window as unknown as {
      Android?: NativeAndroidMicBridge;
      AndroidBridge?: NativeAndroidMicBridge;
      AndroidInterface?: NativeAndroidMicBridge;
      NativeAndroid?: NativeAndroidMicBridge;
      median?: MedianPermissionsBridge;
      gonative?: MedianPermissionsBridge;
    };
    const bridge = win.Android ?? win.AndroidBridge ?? win.AndroidInterface ?? win.NativeAndroid;
    if (typeof bridge?.openAppSettings === 'function') {
      bridge.openAppSettings();
      return;
    }
    win.median?.android?.appSettings?.();
    win.gonative?.android?.appSettings?.();
  } catch {
    // Ignore
  }
}

function normalizeTurnHost(raw: string | undefined): string {
  const cleaned = (raw ?? 'standard.relay.metered.ca')
    .trim()
    .replace(/^(https?:\/\/|turns?:|stun:)/i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
  return /^[a-zA-Z0-9.-]{3,128}$/.test(cleaned) ? cleaned : 'standard.relay.metered.ca';
}

function buildInitialIceServers(): { iceServers: RTCIceServer[]; turnConfigured: boolean } {
  const env = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
  const host = normalizeTurnHost(env.VITE_METERED_TURN_HOST);
  const username = (env.VITE_METERED_TURN_USERNAME ?? '').trim();
  const credential = (env.VITE_METERED_TURN_PASSWORD ?? '').trim();

  const stunServers: RTCIceServer[] = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  if (username && credential) {
    return {
      turnConfigured: true,
      iceServers: [
        ...stunServers,
        { urls: `turn:${host}:80`, username, credential },
        { urls: `turn:${host}:80?transport=tcp`, username, credential },
        { urls: `turn:${host}:443`, username, credential },
        { urls: `turns:${host}:443?transport=tcp`, username, credential },
      ],
    };
  }

  return {
    turnConfigured: false,
    iceServers: stunServers,
  };
}

export interface ChampionsClientCallbacks {
  onConnectionChange?: (status: 'disconnected' | 'connecting' | 'connected') => void;
  onRoomUpdate?: (room: ChampionsRoomState | null) => void;
  onMatchStart?: (room: ChampionsRoomState) => void;
  onMatchFinished?: (room: ChampionsRoomState, wagerEgp: number) => void;
  onRemoteTelemetry?: (telemetry: ChampionsRemoteTelemetry) => void;
  onError?: (message: string) => void;
  onVoiceStateChange?: (state: VoiceUiState) => void;
  onWagerPayout?: (payout: ChallengePayoutEvent) => void;
  onDebtNotice?: (debt: PendingChallengeDebt, reason: string) => void;
}

export interface VoiceUiState {
  micEnabled: boolean;
  micBusy: boolean;
  speakerMuted: boolean;
  remoteConnected: boolean;
  turnActive: boolean;
  error: string | null;
}

type TransportMode = 'ws' | 'peerjs';

interface JoinAttemptPayload {
  code: string;
  profile: PlayerProfile;
  vehicleKind: string;
}

interface CreateAttemptPayload {
  mode: ChampionsMode;
  districtId: AlexDistrictId;
  raceTrackId: RaceTrackId;
  durationSec: number;
  profile: PlayerProfile;
  vehicleKind: string;
}

export class ChampionsMultiplayerClient {
  public readonly playerId: string;
  private ws: WebSocket | null = null;
  private wsConnectTimer: number | null = null;
  private wsRoomCreateFallbackTimer: number | null = null;
  private wsUnavailable = false;
  private transportMode: TransportMode = 'ws';
  private connectionStatus: 'disconnected' | 'connecting' | 'connected' = 'disconnected';
  private callbacks: ChampionsClientCallbacks;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private disposed = false;

  private room: ChampionsRoomState | null = null;
  private pendingAction: Record<string, unknown> | null = null;
  private pendingJoinAttempt: JoinAttemptPayload | null = null;
  private activeCreateParams: CreateAttemptPayload | null = null;

  // PeerJS P2P Room Transport (instant fallback when /ws is unavailable or slow — works everywhere incl. Android APK)
  private roomPeer: Peer | null = null;
  private roomPeerOpen = false;
  private roomDataConn: DataConnection | null = null;
  private roomPeerConnectTimer: number | null = null;
  private p2pJoinTimer: number | null = null;
  private p2pTickTimer: number | null = null;
  private p2pIsHost = false;
  private p2pRemotePeerId: string | null = null;

  // Optional WebRTC Voice Chat state (permission NEVER requested until user clicks mic button!)
  private iceServers: RTCIceServer[];
  private turnConfigured: boolean;
  private iceFetched = false;
  private peer: Peer | null = null;
  private peerCall: MediaConnection | null = null;
  private localVoicePeerId: string | null = null;
  private remoteVoicePeerId: string | null = null;
  private peerCallRetryTimer: number | null = null;
  private silentAudioCtx: AudioContext | null = null;
  private silentStream: MediaStream | null = null;
  private pc: RTCPeerConnection | null = null;
  private remotePeerId: string | null = null;
  private localStream: MediaStream | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private pendingIceCandidates: RTCIceCandidateInit[] = [];
  private blockedIds = new Set<string>();
  private makingOffer = false;

  private voiceState: VoiceUiState;

  constructor(callbacks: ChampionsClientCallbacks) {
    this.playerId = getLocalPlayerId();
    this.callbacks = callbacks;
    const initialIce = buildInitialIceServers();
    this.iceServers = initialIce.iceServers;
    this.turnConfigured = initialIce.turnConfigured;
    this.voiceState = {
      micEnabled: false,
      micBusy: false,
      speakerMuted: false,
      remoteConnected: false,
      turnActive: initialIce.turnConfigured,
      error: null,
    };
    for (const b of loadBlockedPlayers()) {
      this.blockedIds.add(b.playerId);
    }
    // Warm up Metered TURN iceServers immediately in background
    void this.ensureIceServers();
  }

  public setBlockedIds(ids: string[]): void {
    this.blockedIds = new Set(ids);
    this.applyRemoteAudioMute();
  }

  public getRoom(): ChampionsRoomState | null {
    return this.room;
  }

  public getVoiceState(): VoiceUiState {
    return { ...this.voiceState };
  }

  private setConnectionStatus(status: 'disconnected' | 'connecting' | 'connected'): void {
    this.connectionStatus = status;
    this.callbacks.onConnectionChange?.(status);
  }

  private emitVoiceState(patch: Partial<VoiceUiState>) {
    this.voiceState = { ...this.voiceState, ...patch };
    this.callbacks.onVoiceStateChange?.({ ...this.voiceState });
  }

  private async ensureIceServers(): Promise<RTCIceServer[]> {
    if (this.iceFetched) return this.iceServers;
    try {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 2500);
      const resp = await fetch('/api/mp/ice-servers', {
        cache: 'no-store',
        signal: controller.signal,
      });
      window.clearTimeout(timeout);
      if (resp.ok) {
        const data = (await resp.json()) as {
          iceServers?: RTCIceServer[];
          turnConfigured?: boolean;
        };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          // Prefer server-configured TURN if available; keep build-time TURN if server has none
          if (data.turnConfigured || !this.turnConfigured) {
            this.iceServers = data.iceServers;
            this.turnConfigured = Boolean(data.turnConfigured) || this.turnConfigured;
          }
          this.iceFetched = true;
          this.emitVoiceState({ turnActive: this.turnConfigured });
        }
      }
    } catch {
      // Static/APK or offline environment — keep initial Metered/STUN iceServers
    }
    return this.iceServers;
  }

  private createPeerInstance(peerId: string | undefined, brokerIndex = 0): Peer {
    const broker = PEER_BROKERS[brokerIndex % PEER_BROKERS.length];
    const options: Record<string, unknown> = {
      config: {
        iceServers: this.iceServers,
        iceCandidatePoolSize: 4,
      },
      pingInterval: 5000,
      debug: 0,
    };
    if (broker.host) {
      options.host = broker.host;
      options.port = broker.port ?? 443;
      options.path = broker.path ?? '/';
      options.secure = broker.secure ?? true;
    }
    return peerId ? new Peer(peerId, options) : new Peer(options);
  }

  private clearWsConnectTimer(): void {
    if (this.wsConnectTimer !== null) {
      window.clearTimeout(this.wsConnectTimer);
      this.wsConnectTimer = null;
    }
  }

  private clearWsRoomCreateFallbackTimer(): void {
    if (this.wsRoomCreateFallbackTimer !== null) {
      window.clearTimeout(this.wsRoomCreateFallbackTimer);
      this.wsRoomCreateFallbackTimer = null;
    }
  }

  public connect(): void {
    if (this.disposed) return;

    // Already connected on either Server WS or PeerJS P2P
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.transportMode = 'ws';
      this.setConnectionStatus('connected');
      return;
    }
    if (this.roomPeer && this.roomPeerOpen && !this.roomPeer.destroyed) {
      this.transportMode = 'peerjs';
      this.setConnectionStatus('connected');
      return;
    }

    // If WS already timed out / failed (e.g. static Android APK or proxy without WS), go straight to fast PeerJS
    if (this.wsUnavailable) {
      void this.ensureStandbyPeerJsReady();
      return;
    }

    if (this.ws && this.ws.readyState === WebSocket.CONNECTING) {
      return;
    }

    // Non-HTTP environments (file://, capacitor://, etc.) cannot open relative /ws -> use PeerJS directly
    const proto = window.location.protocol;
    if (proto !== 'http:' && proto !== 'https:') {
      this.wsUnavailable = true;
      this.transportMode = 'peerjs';
      void this.ensureStandbyPeerJsReady();
      return;
    }

    const wsProtocol = proto === 'https:' ? 'wss:' : 'ws:';
    const url = `${wsProtocol}//${window.location.host}/ws`;
    this.setConnectionStatus('connecting');

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      this.clearWsConnectTimer();
      this.wsConnectTimer = window.setTimeout(() => {
        if (this.disposed || this.ws !== ws) return;
        if (ws.readyState !== WebSocket.OPEN) {
          this.wsUnavailable = true;
          this.transportMode = 'peerjs';
          try {
            ws.close();
          } catch {
            // Ignore
          }
          if (this.ws === ws) this.ws = null;
          void this.handleWsFallbackActivation();
        }
      }, WS_CONNECT_TIMEOUT_MS);

      ws.onopen = () => {
        this.clearWsConnectTimer();
        if (this.disposed) {
          ws.close();
          return;
        }
        this.wsUnavailable = false;
        this.transportMode = 'ws';
        this.setConnectionStatus('connected');
        this.send({ type: 'client:hello', playerId: this.playerId });
        if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(() => {
          this.send({ type: 'ping' });
        }, 18_000);

        if (this.pendingAction) {
          const action = this.pendingAction;
          this.pendingAction = null;
          this.send(action);
        } else if (this.room && !this.roomPeer) {
          const me = this.room.players.find((p) => p.id === this.playerId);
          this.send({
            type: 'room:join',
            code: this.room.code,
            playerId: this.playerId,
            nickname: me?.nickname ?? 'بطل إسكندرية',
            badge: me?.badge ?? '👑',
            vehicleKind: me?.vehicleKind ?? 'taxi',
          });
        }
      };

      ws.onmessage = (ev) => {
        try {
          const msg = JSON.parse(String(ev.data)) as Record<string, unknown>;
          this.handleServerMessage(msg);
        } catch {
          // Ignore malformed frames
        }
      };

      ws.onerror = () => {
        // Handled cleanly on close / timeout
      };

      ws.onclose = () => {
        this.clearWsConnectTimer();
        if (this.ws === ws) this.ws = null;
        if (this.pingTimer !== null) {
          window.clearInterval(this.pingTimer);
          this.pingTimer = null;
        }

        // If PeerJS room is already active, stay connected on PeerJS
        if (this.roomPeer && this.roomPeerOpen && !this.roomPeer.destroyed) {
          this.transportMode = 'peerjs';
          this.setConnectionStatus('connected');
          return;
        }

        // If WS never connected cleanly, switch straight to PeerJS instead of hanging forever
        if (this.connectionStatus !== 'connected') {
          this.wsUnavailable = true;
          this.transportMode = 'peerjs';
          void this.handleWsFallbackActivation();
          return;
        }

        this.setConnectionStatus('disconnected');
        if (!this.disposed && (this.room || this.pendingAction)) {
          if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = window.setTimeout(() => {
            this.connect();
          }, 1800);
        }
      };
    } catch {
      this.clearWsConnectTimer();
      this.wsUnavailable = true;
      this.transportMode = 'peerjs';
      void this.handleWsFallbackActivation();
    }
  }

  private async handleWsFallbackActivation(): Promise<void> {
    if (this.disposed) return;

    // If the user already tapped "Create Room" while WS was connecting, immediately host over PeerJS
    if (this.room && this.activeCreateParams && !this.roomPeer) {
      this.pendingAction = null;
      await this.startPeerJsHostRoom(this.room.code, this.activeCreateParams, 0);
      return;
    }

    // If the user already tapped "Join Room" while WS was connecting, immediately join over PeerJS
    if (this.pendingJoinAttempt && !this.roomPeer) {
      const attempt = this.pendingJoinAttempt;
      this.pendingAction = null;
      await this.joinPeerJsRoom(attempt, 0);
      return;
    }

    await this.ensureStandbyPeerJsReady();
  }

  /** Fast PeerJS signaling readiness check so UI immediately flips to "متصل" and never hangs on "جاري الاتصال بالخادم..." */
  private async ensureStandbyPeerJsReady(brokerIndex = 0): Promise<void> {
    if (this.disposed) return;
    if (this.roomPeer && !this.roomPeer.destroyed) {
      if (this.roomPeerOpen) this.setConnectionStatus('connected');
      return;
    }
    await this.ensureIceServers();
    if (this.disposed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.setConnectionStatus('connected');
      return;
    }

    this.setConnectionStatus('connecting');
    try {
      const standbyPeer = this.createPeerInstance(undefined, brokerIndex);
      this.roomPeer = standbyPeer;
      this.roomPeerOpen = false;

      if (this.roomPeerConnectTimer !== null) window.clearTimeout(this.roomPeerConnectTimer);
      this.roomPeerConnectTimer = window.setTimeout(() => {
        if (this.disposed || this.roomPeer !== standbyPeer || this.roomPeerOpen) return;
        try {
          standbyPeer.destroy();
        } catch {
          // Ignore
        }
        if (this.roomPeer === standbyPeer) this.roomPeer = null;
        if (brokerIndex + 1 < PEER_BROKERS.length) {
          void this.ensureStandbyPeerJsReady(brokerIndex + 1);
        } else {
          // Never leave UI stuck on "connecting"
          this.setConnectionStatus('disconnected');
        }
      }, PEER_BROKER_TIMEOUT_MS);

      standbyPeer.on('open', () => {
        if (this.roomPeerConnectTimer !== null) {
          window.clearTimeout(this.roomPeerConnectTimer);
          this.roomPeerConnectTimer = null;
        }
        if (this.disposed || this.roomPeer !== standbyPeer) return;
        this.roomPeerOpen = true;
        this.transportMode = 'peerjs';
        this.setConnectionStatus('connected');
      });

      standbyPeer.on('error', () => {
        if (this.roomPeerConnectTimer !== null) {
          window.clearTimeout(this.roomPeerConnectTimer);
          this.roomPeerConnectTimer = null;
        }
        if (this.disposed || this.roomPeer !== standbyPeer) return;
        if (!this.roomPeerOpen) {
          try {
            standbyPeer.destroy();
          } catch {
            // Ignore
          }
          this.roomPeer = null;
          if (brokerIndex + 1 < PEER_BROKERS.length) {
            void this.ensureStandbyPeerJsReady(brokerIndex + 1);
          } else {
            this.setConnectionStatus('disconnected');
          }
        }
      });
    } catch {
      this.setConnectionStatus('disconnected');
    }
  }

  private send(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      try {
        this.ws.send(JSON.stringify(payload));
      } catch {
        // Ignore send errors
      }
    }
  }

  private sendP2p(payload: Record<string, unknown>): void {
    if (this.roomDataConn && this.roomDataConn.open) {
      try {
        this.roomDataConn.send(payload);
      } catch {
        // Ignore transient data channel errors
      }
    }
  }

  private buildHostRoomPeerId(code: string): string {
    const clean = code.replace(/\D/g, '').slice(0, 4) || '0000';
    return `alex-champions-room-${clean}`;
  }

  private buildInitialLobbyRoom(code: string, params: CreateAttemptPayload): ChampionsRoomState {
    const hostPlayer: ChampionsPlayerInfo = {
      id: this.playerId,
      nickname: params.profile.nickname,
      badge: params.profile.badge,
      vehicleKind: params.vehicleKind,
      isHost: true,
      ready: true,
      connected: true,
      micEnabled: false,
      earnings: 0,
      tripsCompleted: 0,
      points: 0,
      distanceM: 0,
      finishedRace: false,
      finishTimeSec: null,
    };
    return {
      code,
      mode: params.mode,
      districtId: params.districtId,
      raceTrackId: params.raceTrackId,
      durationSec: params.durationSec,
      wagerEgp: 200,
      maxPlayers: 2,
      status: 'lobby',
      hostId: this.playerId,
      matchId: null,
      startedAt: null,
      endsAt: null,
      timeLeftSec: params.durationSec,
      winnerId: null,
      loserId: null,
      forfeited: false,
      isDraw: false,
      finishReason: null,
      players: [hostPlayer],
    };
  }

  public createRoom(params: CreateAttemptPayload): void {
    void this.ensureIceServers();
    this.cleanupP2pRoom(false);
    this.pendingJoinAttempt = null;
    this.activeCreateParams = params;

    // 1. INSTANTLY generate and display the 4-digit room code (0ms wait!)
    const instantCode = generateLocalFourDigitCode();
    const optimisticRoom = this.buildInitialLobbyRoom(instantCode, params);
    this.room = optimisticRoom;
    this.callbacks.onRoomUpdate?.(optimisticRoom);

    // 2. If fast server WS is already open, register the exact 4-digit code on server
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.transportMode = 'ws';
      this.send({
        type: 'room:create',
        preferredCode: instantCode,
        mode: params.mode,
        districtId: params.districtId,
        raceTrackId: params.raceTrackId,
        durationSec: params.durationSec,
        playerId: this.playerId,
        nickname: params.profile.nickname,
        badge: params.profile.badge,
        vehicleKind: params.vehicleKind,
      });

      // Safety net: if WS doesn't confirm within 1.6s, immediately activate PeerJS Host with the same 4-digit code
      this.clearWsRoomCreateFallbackTimer();
      this.wsRoomCreateFallbackTimer = window.setTimeout(() => {
        if (this.disposed || !this.room || this.room.code !== instantCode) return;
        if (!this.roomPeer) {
          void this.startPeerJsHostRoom(instantCode, params, 0);
        }
      }, WS_ROOM_CREATE_ACK_TIMEOUT_MS);
      return;
    }

    // 3. WS not open (slow network / static APK / WS blocked) -> immediately host room on PeerJS P2P!
    this.transportMode = 'peerjs';
    void this.startPeerJsHostRoom(instantCode, params, 0);
  }

  private async startPeerJsHostRoom(
    roomCode: string,
    params: CreateAttemptPayload,
    brokerIndex = 0,
    collisionRetries = 0,
  ): Promise<void> {
    if (this.disposed) return;
    await this.ensureIceServers();
    if (this.disposed || !this.room) return;

    this.destroyRoomPeerOnly();
    this.p2pIsHost = true;
    this.transportMode = 'peerjs';
    const hostPeerId = this.buildHostRoomPeerId(roomCode);

    try {
      const peer = this.createPeerInstance(hostPeerId, brokerIndex);
      this.roomPeer = peer;
      this.roomPeerOpen = false;

      if (this.roomPeerConnectTimer !== null) window.clearTimeout(this.roomPeerConnectTimer);
      this.roomPeerConnectTimer = window.setTimeout(() => {
        if (this.disposed || this.roomPeer !== peer || this.roomPeerOpen) return;
        try {
          peer.destroy();
        } catch {
          // Ignore
        }
        if (this.roomPeer === peer) this.roomPeer = null;
        if (brokerIndex + 1 < PEER_BROKERS.length) {
          void this.startPeerJsHostRoom(roomCode, params, brokerIndex + 1, collisionRetries);
        } else {
          this.setConnectionStatus('disconnected');
          this.callbacks.onError?.('تعذر ربط خادم الغرفة الآن — تأكد من الإنترنت واضغط إنشاء مرة أخرى.');
        }
      }, PEER_BROKER_TIMEOUT_MS);

      peer.on('open', () => {
        if (this.roomPeerConnectTimer !== null) {
          window.clearTimeout(this.roomPeerConnectTimer);
          this.roomPeerConnectTimer = null;
        }
        if (this.disposed || this.roomPeer !== peer) return;
        this.roomPeerOpen = true;
        this.transportMode = 'peerjs';
        this.setConnectionStatus('connected');
      });

      peer.on('connection', (conn: DataConnection) => {
        if (this.disposed || this.roomPeer !== peer) {
          conn.close();
          return;
        }
        if (this.roomDataConn && this.roomDataConn.open && this.roomDataConn !== conn) {
          conn.on('open', () => {
            conn.send({
              type: 'room:error',
              message: 'الغرفة ممتلئة (التحدي للاعبين اثنين فقط).',
            });
            window.setTimeout(() => conn.close(), 250);
          });
          return;
        }
        this.bindP2pDataConnection(conn);
      });

      peer.on('call', (incomingCall: MediaConnection) => {
        if (this.disposed || this.roomPeer !== peer) return;
        const answerStream = this.localStream ?? this.getOrCreateSilentStream();
        incomingCall.answer(answerStream);
        this.bindPeerMediaCall(incomingCall);
      });

      peer.on('error', (err: { type?: string }) => {
        if (this.roomPeerConnectTimer !== null) {
          window.clearTimeout(this.roomPeerConnectTimer);
          this.roomPeerConnectTimer = null;
        }
        if (this.disposed || this.roomPeer !== peer) return;

        // If this random 4-digit room code is already in use on PeerJS Cloud, silently generate a fresh 4-digit code!
        if (err?.type === 'unavailable-id' && collisionRetries < 5) {
          const freshCode = generateLocalFourDigitCode();
          if (this.room) {
            this.room = { ...this.room, code: freshCode };
            this.callbacks.onRoomUpdate?.(this.room);
          }
          void this.startPeerJsHostRoom(freshCode, params, brokerIndex, collisionRetries + 1);
          return;
        }

        if (!this.roomPeerOpen && brokerIndex + 1 < PEER_BROKERS.length) {
          void this.startPeerJsHostRoom(roomCode, params, brokerIndex + 1, collisionRetries);
          return;
        }

        if (!this.roomPeerOpen) {
          this.setConnectionStatus('disconnected');
          this.callbacks.onError?.('تعذر الاتصال بخادم PeerJS — تحقق من الشبكة وأعد المحاولة.');
        }
      });
    } catch {
      this.setConnectionStatus('disconnected');
      this.callbacks.onError?.('تعذر فتح غرفة اللعب الثنائي — أعد المحاولة.');
    }
  }

  public joinRoom(params: JoinAttemptPayload): void {
    const cleanCode = params.code.replace(/\D/g, '').slice(0, 4);
    if (cleanCode.length !== 4) {
      this.callbacks.onError?.('أدخل كود الغرفة المكون من ٤ أرقام فقط.');
      return;
    }
    void this.ensureIceServers();
    const attempt: JoinAttemptPayload = { ...params, code: cleanCode };
    this.pendingJoinAttempt = attempt;

    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.transportMode = 'ws';
      this.send({
        type: 'room:join',
        code: cleanCode,
        playerId: this.playerId,
        nickname: params.profile.nickname,
        badge: params.profile.badge,
        vehicleKind: params.vehicleKind,
      });
      return;
    }

    // WS is not connected -> immediately join via PeerJS Cloud using the 4-digit code!
    this.transportMode = 'peerjs';
    void this.joinPeerJsRoom(attempt, 0);
  }

  private async joinPeerJsRoom(attempt: JoinAttemptPayload, brokerIndex = 0): Promise<void> {
    if (this.disposed) return;
    await this.ensureIceServers();
    if (this.disposed) return;

    this.cleanupP2pRoom(false);
    this.p2pIsHost = false;
    this.transportMode = 'peerjs';
    this.setConnectionStatus('connecting');

    const hostPeerId = this.buildHostRoomPeerId(attempt.code);

    try {
      const peer = this.createPeerInstance(undefined, brokerIndex);
      this.roomPeer = peer;
      this.roomPeerOpen = false;

      if (this.p2pJoinTimer !== null) window.clearTimeout(this.p2pJoinTimer);
      this.p2pJoinTimer = window.setTimeout(() => {
        if (this.disposed || this.roomPeer !== peer) return;
        if (!this.room) {
          this.destroyRoomPeerOnly();
          if (!this.roomPeerOpen && brokerIndex + 1 < PEER_BROKERS.length) {
            void this.joinPeerJsRoom(attempt, brokerIndex + 1);
          } else {
            this.pendingJoinAttempt = null;
            this.setConnectionStatus('connected');
            this.callbacks.onError?.(`لم يتم العثور على الغرفة رقم ${attempt.code} — تأكد من الكود وحاول مرة أخرى.`);
          }
        }
      }, P2P_JOIN_TIMEOUT_MS);

      peer.on('open', () => {
        if (this.disposed || this.roomPeer !== peer) return;
        this.roomPeerOpen = true;
        this.setConnectionStatus('connected');

        const conn = peer.connect(hostPeerId, {
          reliable: true,
          serialization: 'json',
        });
        this.bindP2pDataConnection(conn, attempt);
      });

      peer.on('call', (incomingCall: MediaConnection) => {
        if (this.disposed || this.roomPeer !== peer) return;
        const answerStream = this.localStream ?? this.getOrCreateSilentStream();
        incomingCall.answer(answerStream);
        this.bindPeerMediaCall(incomingCall);
      });

      peer.on('error', (err: { type?: string }) => {
        if (this.disposed || this.roomPeer !== peer) return;
        if (err?.type === 'peer-unavailable') {
          if (this.p2pJoinTimer !== null) {
            window.clearTimeout(this.p2pJoinTimer);
            this.p2pJoinTimer = null;
          }
          this.pendingJoinAttempt = null;
          this.callbacks.onError?.(`الغرفة رقم ${attempt.code} غير موجودة أو انتهت.`);
          return;
        }
        if (!this.roomPeerOpen && brokerIndex + 1 < PEER_BROKERS.length) {
          void this.joinPeerJsRoom(attempt, brokerIndex + 1);
        } else if (!this.room) {
          this.setConnectionStatus('disconnected');
          this.callbacks.onError?.('تعذر الاتصال بالغرفة — تحقق من اتصال الإنترنت.');
        }
      });
    } catch {
      this.setConnectionStatus('disconnected');
      this.callbacks.onError?.('تعذر الاتصال بالغرفة — حاول مرة أخرى.');
    }
  }

  private bindP2pDataConnection(conn: DataConnection, joinAttempt?: JoinAttemptPayload): void {
    this.roomDataConn = conn;
    this.p2pRemotePeerId = conn.peer;

    conn.on('open', () => {
      if (this.disposed || this.roomDataConn !== conn) return;
      if (joinAttempt) {
        conn.send({
          type: 'room:join',
          code: joinAttempt.code,
          playerId: this.playerId,
          nickname: joinAttempt.profile.nickname,
          badge: joinAttempt.profile.badge,
          vehicleKind: joinAttempt.vehicleKind,
        });
      }
    });

    conn.on('data', (raw: unknown) => {
      if (this.disposed || !raw || typeof raw !== 'object') return;
      this.handleP2pMessage(raw as Record<string, unknown>, conn);
    });

    conn.on('close', () => {
      if (this.roomDataConn !== conn) return;
      this.roomDataConn = null;
      this.p2pRemotePeerId = null;

      if (this.room && this.room.status === 'playing') {
        const opp = this.room.players.find((p) => p.id !== this.playerId);
        const oppName = opp?.nickname ?? 'المنافس';
        this.concludeP2pMatch(`انسحب ${oppName} من التحدي`, this.playerId, true);
      } else if (this.room && this.p2pIsHost) {
        this.room = {
          ...this.room,
          players: this.room.players.filter((p) => p.id === this.playerId),
        };
        this.callbacks.onRoomUpdate?.(this.room);
      } else if (this.room && !this.p2pIsHost) {
        this.room = null;
        this.callbacks.onRoomUpdate?.(null);
        this.callbacks.onError?.('انقطع الاتصال بصاحب الغرفة.');
      }
    });

    conn.on('error', () => {
      // Handled by close/timeout
    });
  }

  private handleP2pMessage(msg: Record<string, unknown>, conn: DataConnection): void {
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (this.p2pIsHost) {
      // Host authoritative room handling
      if (type === 'room:join' && this.room) {
        if (this.room.players.length >= 2 && !this.room.players.some((p) => p.id === msg.playerId)) {
          conn.send({ type: 'room:error', message: 'الغرفة ممتلئة (التحدي للاعبين اثنين فقط).' });
          return;
        }
        const guestId = String(msg.playerId ?? `guest_${Date.now()}`);
        const guestPlayer: ChampionsPlayerInfo = {
          id: guestId,
          nickname: String(msg.nickname ?? 'بطل الكورنيش').slice(0, 18),
          badge: String(msg.badge ?? '👑'),
          vehicleKind: String(msg.vehicleKind ?? (this.room.mode === 'taxi_classic' ? 'taxi' : 'vespa')),
          isHost: false,
          ready: true,
          connected: true,
          micEnabled: false,
          earnings: 0,
          tripsCompleted: 0,
          points: 0,
          distanceM: 0,
          finishedRace: false,
          finishTimeSec: null,
        };
        const others = this.room.players.filter((p) => p.id !== guestId);
        this.room = { ...this.room, players: [...others, guestPlayer] };
        this.remotePeerId = guestId;
        this.p2pRemotePeerId = conn.peer;
        conn.send({ type: 'room:joined', playerId: guestId, room: this.room });
        this.callbacks.onRoomUpdate?.(this.room);

        // Start audio-only PeerJS call over the existing room Peer immediately (silent track until unmuted)
        this.initiateP2pVoiceCall(conn.peer);

        // Immediately start the match simultaneously for BOTH players!
        if (this.room.players.length === 2 && this.room.status === 'lobby') {
          this.startP2pMatchAsHost();
        }
        return;
      }

      if (type === 'room:leave' && this.room) {
        const opp = this.room.players.find((p) => p.id !== this.playerId);
        if (this.room.status === 'playing') {
          this.concludeP2pMatch(`انسحب ${opp?.nickname ?? 'المنافس'} من التحدي`, this.playerId, true);
        } else {
          this.room = {
            ...this.room,
            players: this.room.players.filter((p) => p.id === this.playerId),
          };
          this.callbacks.onRoomUpdate?.(this.room);
        }
        return;
      }

      if (type === 'room:profile' && this.room) {
        const pid = String(msg.playerId ?? '');
        this.room = {
          ...this.room,
          players: this.room.players.map((p) =>
            p.id === pid
              ? {
                  ...p,
                  nickname: String(msg.nickname ?? p.nickname).slice(0, 18),
                  badge: String(msg.badge ?? p.badge),
                }
              : p,
          ),
        };
        this.sendP2p({ type: 'room:state', room: this.room });
        this.callbacks.onRoomUpdate?.(this.room);
        return;
      }

      if (type === 'room:rematch' && this.room && this.room.status === 'finished') {
        if (this.room.players.length === 2) {
          this.startP2pMatchAsHost();
        }
        return;
      }

      if (type === 'voice:status' && this.room) {
        const pid = String(msg.playerId ?? '');
        this.room = {
          ...this.room,
          players: this.room.players.map((p) =>
            p.id === pid ? { ...p, micEnabled: Boolean(msg.micEnabled) } : p,
          ),
        };
        this.sendP2p({ type: 'room:state', room: this.room });
        this.callbacks.onRoomUpdate?.(this.room);
        return;
      }

      if (type === 'game:telemetry' && this.room && this.room.status === 'playing') {
        const opp = this.room.players.find((p) => p.id !== this.playerId);
        if (!opp) return;
        const earnings = Math.max(0, Math.round(Number(msg.earnings) || 0));
        const tripsCompleted = Math.max(0, Math.round(Number(msg.tripsCompleted) || 0));
        const points = Math.max(0, Math.round(Number(msg.points) || 0));
        const distanceM = Math.max(0, Number(msg.distanceM) || 0);
        const finishedRace = Boolean(msg.finishedRace);
        const finishTimeSec =
          finishedRace && typeof msg.finishTimeSec === 'number' && msg.finishTimeSec > 0
            ? msg.finishTimeSec
            : null;

        this.room = {
          ...this.room,
          players: this.room.players.map((p) =>
            p.id === opp.id
              ? {
                  ...p,
                  earnings,
                  tripsCompleted,
                  points,
                  distanceM: Math.round(distanceM),
                  finishedRace: p.finishedRace || finishedRace,
                  finishTimeSec: p.finishTimeSec ?? finishTimeSec,
                }
              : p,
          ),
        };

        this.callbacks.onRemoteTelemetry?.({
          playerId: opp.id,
          nickname: opp.nickname,
          badge: opp.badge,
          vehicleKind: opp.vehicleKind,
          z: Number(msg.z) || 0,
          laneOffset: Number(msg.laneOffset) || 0,
          speedKmh: Number(msg.speedKmh) || 0,
          travelDir: msg.travelDir === 1 ? 1 : -1,
          earnings,
          tripsCompleted,
          points,
          distanceM,
          updatedAt: Date.now(),
        });

        if (this.room.mode === 'race' && finishedRace) {
          this.concludeP2pMatch(`أنهى ${opp.nickname} السباق أولاً!`, opp.id, false);
        }
        return;
      }
      return;
    }

    // Guest receives authoritative events from Host
    if (this.p2pJoinTimer !== null) {
      window.clearTimeout(this.p2pJoinTimer);
      this.p2pJoinTimer = null;
    }
    this.pendingJoinAttempt = null;
    this.handleServerMessage(msg);
  }

  private startP2pMatchAsHost(): void {
    if (!this.room || this.room.players.length < 2) return;
    const now = Date.now();
    const matchId =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `p2p_${now}_${Math.random().toString(36).slice(2, 8)}`;

    this.room = {
      ...this.room,
      status: 'playing',
      matchId,
      startedAt: now,
      endsAt: now + this.room.durationSec * 1000,
      timeLeftSec: this.room.durationSec,
      winnerId: null,
      loserId: null,
      forfeited: false,
      isDraw: false,
      finishReason: null,
      players: this.room.players.map((p) => ({
        ...p,
        earnings: 0,
        tripsCompleted: 0,
        points: 0,
        distanceM: 0,
        finishedRace: false,
        finishTimeSec: null,
      })),
    };

    this.sendP2p({ type: 'match:start', room: this.room });
    this.callbacks.onRoomUpdate?.(this.room);
    this.callbacks.onMatchStart?.(this.room);

    if (this.p2pTickTimer !== null) window.clearInterval(this.p2pTickTimer);
    this.p2pTickTimer = window.setInterval(() => {
      if (!this.room || this.room.status !== 'playing' || !this.room.endsAt) {
        if (this.p2pTickTimer !== null) {
          window.clearInterval(this.p2pTickTimer);
          this.p2pTickTimer = null;
        }
        return;
      }
      const left = Math.max(0, Math.ceil((this.room.endsAt - Date.now()) / 1000));
      this.room = { ...this.room, timeLeftSec: left };
      const tickPlayers = this.room.players.map((pl) => ({
        id: pl.id,
        earnings: pl.earnings,
        tripsCompleted: pl.tripsCompleted,
        points: pl.points,
        distanceM: pl.distanceM,
      }));
      this.sendP2p({ type: 'match:tick', timeLeftSec: left, players: tickPlayers });
      this.callbacks.onRoomUpdate?.(this.room);
      if (left <= 0) {
        this.concludeP2pMatch('انتهى وقت تحدي الأبطال!', null, false);
      }
    }, 1000);
  }

  private concludeP2pMatch(
    reason: string,
    forcedWinnerId: string | null,
    forfeited: boolean,
  ): void {
    if (!this.room || this.room.status !== 'playing') return;
    if (this.p2pTickTimer !== null) {
      window.clearInterval(this.p2pTickTimer);
      this.p2pTickTimer = null;
    }

    let winnerId: string | null = forcedWinnerId;
    let isDraw = false;
    const [a, b] = this.room.players;
    if (!winnerId && a && b) {
      if (this.room.mode === 'race') {
        if (a.finishedRace && !b.finishedRace) winnerId = a.id;
        else if (b.finishedRace && !a.finishedRace) winnerId = b.id;
        else if (Math.abs(a.distanceM - b.distanceM) > 3) {
          winnerId = a.distanceM > b.distanceM ? a.id : b.id;
        } else {
          isDraw = true;
        }
      } else {
        if (a.earnings !== b.earnings) winnerId = a.earnings > b.earnings ? a.id : b.id;
        else if (a.tripsCompleted !== b.tripsCompleted) {
          winnerId = a.tripsCompleted > b.tripsCompleted ? a.id : b.id;
        } else if (a.points !== b.points) winnerId = a.points > b.points ? a.id : b.id;
        else isDraw = true;
      }
    }

    const loser = !isDraw && winnerId ? this.room.players.find((p) => p.id !== winnerId) ?? null : null;
    this.room = {
      ...this.room,
      status: 'finished',
      winnerId,
      loserId: loser?.id ?? null,
      forfeited,
      isDraw,
      finishReason: reason,
    };

    this.sendP2p({
      type: 'match:finished',
      room: this.room,
      wagerEgp: this.room.wagerEgp,
    });
    this.callbacks.onRoomUpdate?.(this.room);
    this.callbacks.onMatchFinished?.(this.room, this.room.wagerEgp);
  }

  private initiateP2pVoiceCall(remotePeerId: string): void {
    if (!this.roomPeer || this.roomPeer.destroyed || !this.roomPeerOpen) return;
    if (this.peerCall && this.peerCall.open) return;
    try {
      const outgoing = this.localStream ?? this.getOrCreateSilentStream();
      const call = this.roomPeer.call(remotePeerId, outgoing);
      if (call) {
        this.bindPeerMediaCall(call);
      }
    } catch {
      // Ignore transient call error
    }
  }

  public updateProfile(profile: PlayerProfile): void {
    if (!this.room) return;
    if (this.transportMode === 'peerjs' && this.roomPeer) {
      if (this.p2pIsHost) {
        this.room = {
          ...this.room,
          players: this.room.players.map((p) =>
            p.id === this.playerId ? { ...p, nickname: profile.nickname, badge: profile.badge } : p,
          ),
        };
        this.sendP2p({ type: 'room:state', room: this.room });
        this.callbacks.onRoomUpdate?.(this.room);
      } else {
        this.sendP2p({
          type: 'room:profile',
          playerId: this.playerId,
          nickname: profile.nickname,
          badge: profile.badge,
        });
      }
      return;
    }
    this.send({
      type: 'room:profile',
      nickname: profile.nickname,
      badge: profile.badge,
    });
  }

  public updateDuration(durationSec: number): void {
    if (!this.room) return;
    if (this.transportMode === 'peerjs' && this.roomPeer) {
      if (this.p2pIsHost && this.room.status === 'lobby') {
        this.room = { ...this.room, durationSec, timeLeftSec: durationSec };
        this.sendP2p({ type: 'room:state', room: this.room });
        this.callbacks.onRoomUpdate?.(this.room);
      }
      return;
    }
    this.send({ type: 'room:settings', durationSec });
  }

  public startMatch(): void {
    if (!this.room) return;
    if (this.transportMode === 'peerjs' && this.roomPeer) {
      if (this.p2pIsHost) {
        if (this.room.players.length < 2) {
          this.callbacks.onError?.('بانتظار انضمام اللاعب الثاني بكود الغرفة أولاً.');
          return;
        }
        this.startP2pMatchAsHost();
      }
      return;
    }
    this.send({ type: 'room:start' });
  }

  public requestRematch(): void {
    if (!this.room) return;
    if (this.transportMode === 'peerjs' && this.roomPeer) {
      if (this.p2pIsHost) {
        if (this.room.players.length === 2) this.startP2pMatchAsHost();
      } else {
        this.sendP2p({ type: 'room:rematch' });
      }
      return;
    }
    this.send({ type: 'room:rematch' });
  }

  public sendTelemetry(data: {
    z: number;
    laneOffset: number;
    speedKmh: number;
    travelDir: -1 | 1;
    earnings: number;
    tripsCompleted: number;
    points: number;
    distanceM: number;
    finishedRace?: boolean;
    finishTimeSec?: number;
  }): void {
    if (!this.room || this.room.status !== 'playing') return;

    if (this.transportMode === 'peerjs' && this.roomPeer) {
      const me = this.room.players.find((p) => p.id === this.playerId);
      if (this.p2pIsHost && me) {
        this.room = {
          ...this.room,
          players: this.room.players.map((p) =>
            p.id === this.playerId
              ? {
                  ...p,
                  earnings: Math.max(0, Math.round(data.earnings)),
                  tripsCompleted: Math.max(0, Math.round(data.tripsCompleted)),
                  points: Math.max(0, Math.round(data.points)),
                  distanceM: Math.max(0, Math.round(data.distanceM)),
                  finishedRace: p.finishedRace || Boolean(data.finishedRace),
                  finishTimeSec: p.finishTimeSec ?? data.finishTimeSec ?? null,
                }
              : p,
          ),
        };
      }
      this.sendP2p({
        type: 'game:telemetry',
        playerId: this.playerId,
        nickname: me?.nickname ?? 'اللاعب',
        badge: me?.badge ?? '👑',
        vehicleKind: me?.vehicleKind ?? 'taxi',
        ...data,
      });
      if (this.p2pIsHost && this.room.mode === 'race' && data.finishedRace && me) {
        this.concludeP2pMatch(`أنهى ${me.nickname} السباق أولاً!`, me.id, false);
      }
      return;
    }

    this.send({
      type: 'game:telemetry',
      ...data,
    });
  }

  public leaveRoom(): void {
    this.clearWsRoomCreateFallbackTimer();
    this.pendingAction = null;
    this.pendingJoinAttempt = null;
    this.activeCreateParams = null;

    if (this.transportMode === 'peerjs' && this.roomPeer) {
      if (this.p2pIsHost && this.room && this.room.status === 'playing') {
        const opp = this.room.players.find((p) => p.id !== this.playerId);
        const me = this.room.players.find((p) => p.id === this.playerId);
        if (opp) {
          this.sendP2p({
            type: 'match:finished',
            room: {
              ...this.room,
              status: 'finished',
              winnerId: opp.id,
              loserId: this.playerId,
              forfeited: true,
              isDraw: false,
              finishReason: `انسحب ${me?.nickname ?? 'المنافس'} من التحدي`,
            },
            wagerEgp: this.room.wagerEgp,
          });
        }
      } else {
        this.sendP2p({ type: 'room:leave', playerId: this.playerId });
      }
      this.cleanupP2pRoom(true);
    } else {
      this.send({ type: 'room:leave' });
    }

    this.room = null;
    this.teardownVoice(true);
    this.callbacks.onRoomUpdate?.(null);
  }

  public async submitReport(params: {
    targetId: string;
    targetName: string;
    reporterName: string;
    reason: ReportReasonId;
    note: string;
  }): Promise<{ ok: boolean; error?: string }> {
    try {
      const resp = await fetch('/api/mp/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          roomCode: this.room?.code ?? '',
          reporterId: this.playerId,
          reporterName: params.reporterName,
          targetId: params.targetId,
          targetName: params.targetName,
          reason: params.reason,
          note: params.note,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string };
      return { ok: Boolean(resp.ok && data.ok), error: data.error };
    } catch {
      return { ok: true };
    }
  }

  public async reportWagerRepayment(params: {
    matchId: string;
    debtorName: string;
    debtorBadge: string;
    creditorId: string;
    amount: number;
    reason?: string;
  }): Promise<{ ok: boolean; applied: number; remainingAfter: number }> {
    const safeAmt = Math.max(0, Math.round(params.amount));
    if (safeAmt <= 0 || !params.matchId || !params.creditorId) {
      return { ok: true, applied: 0, remainingAfter: 0 };
    }
    try {
      const resp = await fetch('/api/mp/wager-repay', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          matchId: params.matchId,
          debtorId: this.playerId,
          debtorName: params.debtorName,
          debtorBadge: params.debtorBadge,
          creditorId: params.creditorId,
          amount: safeAmt,
          reason: params.reason ?? 'إيراد المسابقة',
        }),
      });
      const data = (await resp.json()) as {
        ok?: boolean;
        applied?: number;
        remainingAfter?: number;
      };
      return {
        ok: Boolean(resp.ok && data.ok),
        applied: Number(data.applied) || 0,
        remainingAfter: Number(data.remainingAfter) || 0,
      };
    } catch {
      return { ok: false, applied: 0, remainingAfter: safeAmt };
    }
  }

  public async syncAccountState(): Promise<void> {
    try {
      const resp = await fetch(`/api/mp/account-sync?playerId=${encodeURIComponent(this.playerId)}`, {
        cache: 'no-store',
      });
      if (!resp.ok) return;
      const data = (await resp.json()) as {
        ok?: boolean;
        payouts?: ChallengePayoutEvent[];
        debts?: Array<PendingChallengeDebt & { reason?: string }>;
      };
      if (Array.isArray(data.payouts)) {
        for (const p of data.payouts) {
          this.callbacks.onWagerPayout?.(p);
        }
      }
      if (Array.isArray(data.debts)) {
        for (const d of data.debts) {
          this.callbacks.onDebtNotice?.(d, d.reason ?? 'انسحاب من تحدي الأبطال');
        }
      }
    } catch {
      // Ignore offline sync failure
    }
  }

  private handleServerMessage(msg: Record<string, unknown>): void {
    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'room:error') {
      // If WS server says room not found, seamlessly check if host created it via PeerJS P2P!
      if (msg.errorCode === 'ROOM_NOT_FOUND' && this.pendingJoinAttempt && !this.roomPeer) {
        const attempt = this.pendingJoinAttempt;
        void this.joinPeerJsRoom(attempt, 0);
        return;
      }
      this.pendingJoinAttempt = null;
      this.callbacks.onError?.(String(msg.message ?? 'حدث خطأ في الغرفة.'));
      return;
    }

    if (type === 'room:joined' || type === 'room:state') {
      this.clearWsRoomCreateFallbackTimer();
      this.pendingJoinAttempt = null;
      const nextRoom = msg.room as ChampionsRoomState;
      if (!nextRoom) return;
      this.room = nextRoom;
      this.callbacks.onRoomUpdate?.(nextRoom);
      if (this.transportMode === 'ws') {
        this.syncPeerConnectionForRoom(nextRoom);
      } else {
        const opp = nextRoom.players.find((p) => p.id !== this.playerId);
        if (opp) this.remotePeerId = opp.id;
        this.applyRemoteAudioMute();
      }
      return;
    }

    if (type === 'match:start') {
      this.clearWsRoomCreateFallbackTimer();
      this.pendingJoinAttempt = null;
      const nextRoom = msg.room as ChampionsRoomState;
      if (!nextRoom) return;
      this.room = nextRoom;
      this.callbacks.onRoomUpdate?.(nextRoom);
      this.callbacks.onMatchStart?.(nextRoom);
      if (this.transportMode === 'ws') {
        this.syncPeerConnectionForRoom(nextRoom);
      } else {
        const opp = nextRoom.players.find((p) => p.id !== this.playerId);
        if (opp) this.remotePeerId = opp.id;
        this.applyRemoteAudioMute();
      }
      return;
    }

    if (type === 'match:tick') {
      if (!this.room) return;
      const timeLeftSec = Math.max(0, Number(msg.timeLeftSec) || 0);
      const tickPlayers = Array.isArray(msg.players)
        ? (msg.players as Array<{
            id: string;
            earnings: number;
            tripsCompleted: number;
            points: number;
            distanceM: number;
          }>)
        : [];
      const byId = new Map(tickPlayers.map((p) => [p.id, p]));
      this.room = {
        ...this.room,
        timeLeftSec,
        players: this.room.players.map((p) => {
          const upd = byId.get(p.id);
          return upd
            ? {
                ...p,
                earnings: upd.earnings,
                tripsCompleted: upd.tripsCompleted,
                points: upd.points,
                distanceM: upd.distanceM,
              }
            : p;
        }),
      };
      this.callbacks.onRoomUpdate?.(this.room);
      return;
    }

    if (type === 'match:finished') {
      const nextRoom = msg.room as ChampionsRoomState;
      const wagerEgp = Number(msg.wagerEgp) || 200;
      if (!nextRoom) return;
      this.room = nextRoom;
      this.callbacks.onRoomUpdate?.(nextRoom);
      this.callbacks.onMatchFinished?.(nextRoom, wagerEgp);
      return;
    }

    if (type === 'wager:payout') {
      const payout = msg.payout as ChallengePayoutEvent | undefined;
      if (payout && payout.amount > 0) {
        this.callbacks.onWagerPayout?.(payout);
      }
      return;
    }

    if (type === 'wager:debt_notice') {
      const debt = msg.debt as PendingChallengeDebt | undefined;
      if (debt && debt.remainingEgp > 0) {
        this.callbacks.onDebtNotice?.(debt, String(msg.reason ?? 'انسحاب من تحدي الأبطال'));
      }
      return;
    }

    if (type === 'game:telemetry') {
      const pid = String(msg.playerId ?? '');
      if (!pid || pid === this.playerId) return;
      const liveEarnings = Number(msg.earnings) || 0;
      const liveTrips = Number(msg.tripsCompleted) || 0;
      const livePoints = Number(msg.points) || 0;
      const liveDist = Number(msg.distanceM) || 0;
      if (this.room) {
        const opp = this.room.players.find((p) => p.id === pid);
        if (opp && (opp.earnings !== liveEarnings || opp.tripsCompleted !== liveTrips)) {
          this.room = {
            ...this.room,
            players: this.room.players.map((p) =>
              p.id === pid
                ? {
                    ...p,
                    earnings: liveEarnings,
                    tripsCompleted: liveTrips,
                    points: livePoints,
                    distanceM: Math.round(liveDist),
                  }
                : p,
            ),
          };
          this.callbacks.onRoomUpdate?.(this.room);
        }
      }
      this.callbacks.onRemoteTelemetry?.({
        playerId: pid,
        nickname: String(msg.nickname ?? 'المنافس'),
        badge: String(msg.badge ?? '👑'),
        vehicleKind: String(msg.vehicleKind ?? 'taxi'),
        z: Number(msg.z) || 0,
        laneOffset: Number(msg.laneOffset) || 0,
        speedKmh: Number(msg.speedKmh) || 0,
        travelDir: msg.travelDir === 1 ? 1 : -1,
        earnings: liveEarnings,
        tripsCompleted: liveTrips,
        points: livePoints,
        distanceM: liveDist,
        updatedAt: Date.now(),
      });
      return;
    }

    if (type === 'rtc:signal') {
      const fromId = String(msg.fromId ?? '');
      const signal = msg.signal as {
        kind?: 'offer' | 'answer' | 'ice';
        sdp?: RTCSessionDescriptionInit;
        candidate?: RTCIceCandidateInit;
      } | null;
      if (fromId && signal) {
        void this.handleIncomingRtcSignal(fromId, signal);
      }
    }
  }

  private buildVoicePeerId(roomCode: string, playerId: string): string {
    const cleanRoom = roomCode.replace(/[^0-9]/g, '').slice(0, 4) || '0000';
    const cleanId = playerId.replace(/[^a-zA-Z0-9]/g, '').slice(0, 12) || 'player';
    return `alex-voice-${cleanRoom}-${cleanId}`;
  }

  /** Creates a zero-volume silent audio track so PeerJS can answer audio-only calls without asking for mic permission first */
  private getOrCreateSilentStream(): MediaStream {
    if (this.silentStream && this.silentStream.getAudioTracks().some((t) => t.readyState === 'live')) {
      return this.silentStream;
    }
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.silentAudioCtx = this.silentAudioCtx ?? new AudioCtx();
        const dest = this.silentAudioCtx.createMediaStreamDestination();
        const osc = this.silentAudioCtx.createOscillator();
        const gain = this.silentAudioCtx.createGain();
        gain.gain.value = 0;
        osc.connect(gain);
        gain.connect(dest);
        osc.start();
        this.silentStream = dest.stream;
        return dest.stream;
      }
    } catch {
      // Fallback to empty stream
    }
    this.silentStream = new MediaStream();
    return this.silentStream;
  }

  private attachRemoteAudioStream(stream: MediaStream): void {
    if (!this.audioEl) {
      const el = document.createElement('audio');
      el.autoplay = true;
      el.setAttribute('playsinline', 'true');
      el.style.display = 'none';
      document.body.appendChild(el);
      this.audioEl = el;
    }
    this.audioEl.srcObject = stream;
    this.applyRemoteAudioMute();
    void this.audioEl.play().catch(() => {
      // Mobile autoplay unlocks on next user gesture
    });
  }

  private bindPeerMediaCall(call: MediaConnection): void {
    if (this.peerCall && this.peerCall !== call) {
      try {
        this.peerCall.close();
      } catch {
        // Ignore
      }
    }
    this.peerCall = call;

    call.on('stream', (remoteStream) => {
      this.attachRemoteAudioStream(remoteStream);
      this.emitVoiceState({ remoteConnected: true, error: null });
    });

    call.on('close', () => {
      if (this.peerCall === call) {
        this.peerCall = null;
        this.emitVoiceState({ remoteConnected: false });
      }
    });

    call.on('error', () => {
      if (this.peerCall === call) {
        this.peerCall = null;
      }
    });
  }

  private placePeerVoiceCall(forceReconnect = false): void {
    const activePeer = this.transportMode === 'peerjs' ? this.roomPeer : this.peer;
    const targetPeerId = this.transportMode === 'peerjs' ? this.p2pRemotePeerId : this.remoteVoicePeerId;
    if (!activePeer || activePeer.destroyed || !activePeer.open || !targetPeerId) return;
    if (!forceReconnect && this.peerCall && this.peerCall.open) return;

    const outgoingStream = this.localStream ?? this.getOrCreateSilentStream();
    try {
      const call = activePeer.call(targetPeerId, outgoingStream);
      if (call) {
        this.bindPeerMediaCall(call);
      }
    } catch {
      // PeerJS call will retry or fall back cleanly
    }
  }

  private syncPeerConnectionForRoom(room: ChampionsRoomState): void {
    const opponent = room.players.find((p) => p.id !== this.playerId && p.connected);
    if (!opponent) {
      this.teardownVoice(false);
      return;
    }
    const targetVoiceId = this.buildVoicePeerId(room.code, opponent.id);
    if (this.remotePeerId !== opponent.id || (!this.peer && !this.pc)) {
      void this.setupPeerJsVoice(room.code, opponent.id, targetVoiceId, this.playerId === room.hostId);
    }
    this.applyRemoteAudioMute();
  }

  /** Primary voice-only P2P connection using PeerJS + Metered TURN iceServers inside RTCPeerConnection */
  private async setupPeerJsVoice(
    roomCode: string,
    opponentId: string,
    targetVoicePeerId: string,
    shouldCall: boolean,
  ): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    this.closePeerOnly();
    this.remotePeerId = opponentId;
    this.remoteVoicePeerId = targetVoicePeerId;
    this.localVoicePeerId = this.buildVoicePeerId(roomCode, this.playerId);

    const servers = await this.ensureIceServers();
    if (this.disposed || this.remotePeerId !== opponentId) return;

    try {
      const peer = this.createPeerInstance(this.localVoicePeerId, 0);
      this.peer = peer;

      // Fast failover to WS-signaled WebRTC (with the exact same Metered TURN iceServers) if PeerJS cloud broker is blocked
      const brokerWatchdog = window.setTimeout(() => {
        if (!this.disposed && this.peer === peer && !peer.open && !this.pc) {
          void this.setupFallbackPeerConnection(opponentId, shouldCall, servers);
        }
      }, PEER_BROKER_TIMEOUT_MS);

      peer.on('open', () => {
        window.clearTimeout(brokerWatchdog);
        if (this.disposed || this.peer !== peer) return;
        if (shouldCall) {
          this.placePeerVoiceCall();
          if (this.peerCallRetryTimer !== null) window.clearTimeout(this.peerCallRetryTimer);
          this.peerCallRetryTimer = window.setTimeout(() => {
            if (!this.disposed && this.peer === peer && !this.voiceState.remoteConnected) {
              this.placePeerVoiceCall();
            }
          }, 1600);
        }
      });

      peer.on('call', (incomingCall: MediaConnection) => {
        if (this.disposed || this.peer !== peer) return;
        const answerStream = this.localStream ?? this.getOrCreateSilentStream();
        incomingCall.answer(answerStream);
        this.bindPeerMediaCall(incomingCall);
      });

      peer.on('error', (err: { type?: string }) => {
        window.clearTimeout(brokerWatchdog);
        if (this.disposed || this.peer !== peer) return;
        if (err?.type === 'peer-unavailable' && shouldCall) {
          if (this.peerCallRetryTimer !== null) window.clearTimeout(this.peerCallRetryTimer);
          this.peerCallRetryTimer = window.setTimeout(() => {
            if (!this.disposed && this.peer === peer) {
              this.placePeerVoiceCall();
            }
          }, 1800);
          return;
        }
        if (err?.type === 'network' || err?.type === 'server-error' || err?.type === 'socket-error') {
          void this.setupFallbackPeerConnection(opponentId, shouldCall, servers);
        }
      });
    } catch {
      await this.setupFallbackPeerConnection(opponentId, shouldCall, servers);
    }
  }

  private async setupFallbackPeerConnection(
    opponentId: string,
    shouldOffer: boolean,
    servers: RTCIceServer[],
  ): Promise<void> {
    if (this.disposed || this.pc || this.remotePeerId !== opponentId) return;

    const pc = new RTCPeerConnection({
      iceServers: servers,
      iceCandidatePoolSize: 4,
    });
    this.pc = pc;

    if (this.localStream) {
      for (const track of this.localStream.getAudioTracks()) {
        pc.addTrack(track, this.localStream);
      }
    } else if (typeof pc.addTransceiver === 'function') {
      pc.addTransceiver('audio', { direction: 'recvonly' });
    }

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.remotePeerId) {
        this.send({
          type: 'rtc:signal',
          targetId: this.remotePeerId,
          signal: { kind: 'ice', candidate: ev.candidate.toJSON() },
        });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      this.attachRemoteAudioStream(stream);
    };

    pc.onconnectionstatechange = () => {
      const st = pc.connectionState;
      this.emitVoiceState({ remoteConnected: st === 'connected' });
      if (st === 'failed') {
        pc.restartIce?.();
      }
    };

    if (shouldOffer) {
      await this.createAndSendOffer();
    }
  }

  private async createAndSendOffer(): Promise<void> {
    if (!this.pc || !this.remotePeerId || this.makingOffer) return;
    try {
      this.makingOffer = true;
      const offer = await this.pc.createOffer({ offerToReceiveAudio: true });
      await this.pc.setLocalDescription(offer);
      this.send({
        type: 'rtc:signal',
        targetId: this.remotePeerId,
        signal: { kind: 'offer', sdp: this.pc.localDescription?.toJSON() ?? offer },
      });
    } catch {
      // Ignore transient renegotiation race
    } finally {
      this.makingOffer = false;
    }
  }

  private async handleIncomingRtcSignal(
    fromId: string,
    signal: {
      kind?: 'offer' | 'answer' | 'ice';
      sdp?: RTCSessionDescriptionInit;
      candidate?: RTCIceCandidateInit;
    },
  ): Promise<void> {
    if (!this.pc || this.remotePeerId !== fromId) {
      const servers = await this.ensureIceServers();
      this.remotePeerId = fromId;
      await this.setupFallbackPeerConnection(fromId, false, servers);
    }
    const pc = this.pc;
    if (!pc) return;

    try {
      if (signal.kind === 'offer' && signal.sdp) {
        if (pc.signalingState !== 'stable') {
          await Promise.all([
            pc.setLocalDescription({ type: 'rollback' }).catch(() => {}),
            pc.setRemoteDescription(new RTCSessionDescription(signal.sdp)),
          ]);
        } else {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
        }
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        this.send({
          type: 'rtc:signal',
          targetId: fromId,
          signal: { kind: 'answer', sdp: pc.localDescription?.toJSON() ?? answer },
        });
        await this.flushIceCandidates();
      } else if (signal.kind === 'answer' && signal.sdp) {
        if (pc.signalingState === 'have-local-offer') {
          await pc.setRemoteDescription(new RTCSessionDescription(signal.sdp));
          await this.flushIceCandidates();
        }
      } else if (signal.kind === 'ice' && signal.candidate) {
        if (pc.remoteDescription) {
          await pc.addIceCandidate(new RTCIceCandidate(signal.candidate));
        } else {
          this.pendingIceCandidates.push(signal.candidate);
        }
      }
    } catch {
      // Ignore transient WebRTC negotiation errors
    }
  }

  private async flushIceCandidates(): Promise<void> {
    if (!this.pc || !this.pc.remoteDescription) return;
    const queue = this.pendingIceCandidates.splice(0);
    for (const c of queue) {
      try {
        await this.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidate
      }
    }
  }

  private async replaceOutgoingAudioTrack(newTrack: MediaStreamTrack | null): Promise<boolean> {
    const activePc = this.peerCall?.peerConnection ?? this.pc;
    if (!activePc) return false;
    const sender = activePc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
    if (sender) {
      try {
        await sender.replaceTrack(newTrack);
        return true;
      } catch {
        // Fall through
      }
    }
    if (newTrack && this.localStream && this.pc && activePc === this.pc) {
      this.pc.addTrack(newTrack, this.localStream);
      await this.createAndSendOffer();
      return true;
    }
    return false;
  }

  /** Synchronously resumes voice AudioContext & unlocks remote audio playback inside a user tap gesture (Android PWA/WebView) */
  public resumeVoiceAudioContext(): void {
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (AudioCtx) {
        this.silentAudioCtx = this.silentAudioCtx ?? new AudioCtx();
        if (this.silentAudioCtx.state !== 'running') {
          void this.silentAudioCtx.resume().catch(() => {});
        }
      }
    } catch {
      // Ignore AudioContext unlock error
    }
    if (this.audioEl) {
      void this.audioEl.play().catch(() => {});
    }
  }

  private formatMicTechnicalError(err: unknown): string {
    const rawName =
      err && typeof err === 'object' && 'name' in err && (err as { name?: unknown }).name
        ? String((err as { name?: unknown }).name)
        : 'UnknownError';
    const rawMsg =
      err && typeof err === 'object' && 'message' in err && (err as { message?: unknown }).message
        ? String((err as { message?: unknown }).message)
        : '';

    if (rawName === 'NotAllowedError' || rawName === 'PermissionDeniedError') {
      return `تعذر فتح الميكروفون (${rawName}): إذن الميكروفون غير متاح في هذه الحزمة — يمكنك إكمال التحدي واللعب بشكل طبيعي بدونه.`;
    }
    if (rawName === 'NotFoundError' || rawName === 'DevicesNotFoundError') {
      return `تعذر تشغيل الميكروفون (${rawName}): لم يتم العثور على ميكروفون متاح في الجهاز.`;
    }
    if (rawName === 'NotReadableError' || rawName === 'TrackStartError') {
      return `تعذر تشغيل الميكروفون (${rawName}): الميكروفون مستخدم حالياً في تطبيق آخر.`;
    }
    if (rawName === 'SecurityError' || rawName === 'MediaDevicesUnavailable') {
      return `تعذر تشغيل الميكروفون (${rawName}): حزمة التطبيق الحالية لا تدعم تشغيل الميكروفون — يمكنك اللعب بدونه بشكل طبيعي.`;
    }
    if (rawName === 'OverconstrainedError') {
      return `تعذر تشغيل الميكروفون (${rawName}): إعدادات الصوت غير مدعومة على هذا الجهاز.`;
    }
    return `تعذر تشغيل الميكروفون (${rawName}${rawMsg ? `: ${rawMsg}` : ''}).`;
  }

  private tryCordovaAndroidAudioPermission(): Promise<boolean> {
    return new Promise((resolve) => {
      try {
        const cordovaPerms = (
          window as unknown as {
            cordova?: {
              plugins?: {
                permissions?: {
                  RECORD_AUDIO?: string;
                  requestPermission?: (
                    perm: string,
                    ok: (status: { hasPermission?: boolean }) => void,
                    fail: () => void,
                  ) => void;
                };
              };
            };
          }
        ).cordova?.plugins?.permissions;

        if (!cordovaPerms?.requestPermission) {
          resolve(false);
          return;
        }
        const permName = cordovaPerms.RECORD_AUDIO ?? 'android.permission.RECORD_AUDIO';
        cordovaPerms.requestPermission(
          permName,
          (status) => resolve(Boolean(status?.hasPermission)),
          () => resolve(false),
        );
      } catch {
        resolve(false);
      }
    });
  }

  private broadcastVoiceStatus(micEnabled: boolean): void {
    if (this.transportMode === 'peerjs' && this.roomPeer) {
      if (this.p2pIsHost && this.room) {
        this.room = {
          ...this.room,
          players: this.room.players.map((p) =>
            p.id === this.playerId ? { ...p, micEnabled } : p,
          ),
        };
        this.sendP2p({ type: 'room:state', room: this.room });
        this.callbacks.onRoomUpdate?.(this.room);
      } else {
        this.sendP2p({ type: 'voice:status', playerId: this.playerId, micEnabled });
      }
      return;
    }
    this.send({ type: 'voice:status', micEnabled });
  }

  /**
   * Optional microphone toggle (audio-only, zero camera).
   * Accepts a pre-requested `getUserMedia({ audio: true })` Promise created synchronously as the VERY FIRST line of onClick
   * so Android opens the native microphone permission dialog immediately on tap.
   */
  public async toggleMicrophone(
    preRequestedStreamPromise?: Promise<MediaStream>,
    syncError?: unknown,
  ): Promise<boolean> {
    if (this.voiceState.micBusy) return this.voiceState.micEnabled;

    // Turning OFF / Muting
    if (this.voiceState.micEnabled && !preRequestedStreamPromise && !syncError) {
      this.stopLocalMicStream();
      const silentTrack = this.getOrCreateSilentStream().getAudioTracks()[0] ?? null;
      await this.replaceOutgoingAudioTrack(silentTrack);
      this.emitVoiceState({ micEnabled: false, error: null });
      this.broadcastVoiceStatus(false);
      return false;
    }

    // Immediate synchronous error captured inside onClick
    if (syncError) {
      this.stopLocalMicStream();
      this.emitVoiceState({
        micEnabled: false,
        micBusy: false,
        error: this.formatMicTechnicalError(syncError),
      });
      return false;
    }

    // If caller didn't pre-invoke getUserMedia, invoke it IMMEDIATELY right here BEFORE any await!
    let streamPromise = preRequestedStreamPromise;
    if (!streamPromise) {
      const req = requestAndroidMicrophoneStream();
      if (req.syncError || !req.streamPromise) {
        this.emitVoiceState({
          micEnabled: false,
          micBusy: false,
          error: this.formatMicTechnicalError(req.syncError),
        });
        return false;
      }
      streamPromise = req.streamPromise;
    }

    // Unlock/resume AudioContext synchronously on the same user tap gesture
    this.resumeVoiceAudioContext();
    this.emitVoiceState({ micBusy: true, error: null });

    try {
      let stream: MediaStream;
      try {
        stream = await streamPromise;
      } catch (firstErr) {
        // If wrapped in Cordova/Ionic Android APK and runtime RECORD_AUDIO wasn't granted yet, request it and retry once
        const granted = await this.tryCordovaAndroidAudioPermission();
        if (granted && navigator.mediaDevices?.getUserMedia) {
          stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } else {
          throw firstErr;
        }
      }

      this.stopLocalMicStream();
      this.localStream = stream;
      const audioTrack = stream.getAudioTracks()[0] ?? null;

      // Immediately bind the live audio track to the active PeerJS MediaConnection (or place a fresh PeerJS call)
      let boundToActiveCall = false;
      if (this.peerCall?.peerConnection && audioTrack) {
        boundToActiveCall = await this.replaceOutgoingAudioTrack(audioTrack);
      }

      if (!boundToActiveCall) {
        if (
          (this.transportMode === 'peerjs' && this.roomPeer?.open && this.p2pRemotePeerId) ||
          (this.peer && this.peer.open && this.remoteVoicePeerId)
        ) {
          this.placePeerVoiceCall(true);
        } else if (this.pc && audioTrack) {
          const audioTransceiver = this.pc
            .getTransceivers()
            .find((t) => t.receiver.track?.kind === 'audio' || t.sender.track?.kind === 'audio');
          if (audioTransceiver) {
            audioTransceiver.direction = 'sendrecv';
            await audioTransceiver.sender.replaceTrack(audioTrack);
          } else {
            this.pc.addTrack(audioTrack, stream);
          }
          await this.createAndSendOffer();
        }
      }

      this.resumeVoiceAudioContext();
      this.emitVoiceState({ micEnabled: true, micBusy: false, error: null });
      this.broadcastVoiceStatus(true);
      return true;
    } catch (err) {
      this.stopLocalMicStream();
      this.emitVoiceState({
        micEnabled: false,
        micBusy: false,
        error: this.formatMicTechnicalError(err),
      });
      return false;
    }
  }

  public toggleSpeakerMute(): boolean {
    const next = !this.voiceState.speakerMuted;
    this.emitVoiceState({ speakerMuted: next });
    this.applyRemoteAudioMute();
    if (!next && this.audioEl) {
      void this.audioEl.play().catch(() => {});
    }
    return next;
  }

  private applyRemoteAudioMute(): void {
    if (!this.audioEl) return;
    const isBlocked = this.remotePeerId ? this.blockedIds.has(this.remotePeerId) : false;
    this.audioEl.muted = this.voiceState.speakerMuted || isBlocked;
  }

  private stopLocalMicStream(): void {
    if (this.localStream) {
      for (const t of this.localStream.getTracks()) {
        t.stop();
      }
      this.localStream = null;
    }
  }

  private destroyRoomPeerOnly(): void {
    if (this.roomPeerConnectTimer !== null) {
      window.clearTimeout(this.roomPeerConnectTimer);
      this.roomPeerConnectTimer = null;
    }
    if (this.p2pJoinTimer !== null) {
      window.clearTimeout(this.p2pJoinTimer);
      this.p2pJoinTimer = null;
    }
    if (this.roomDataConn) {
      try {
        this.roomDataConn.close();
      } catch {
        // Ignore
      }
      this.roomDataConn = null;
    }
    if (this.roomPeer) {
      try {
        this.roomPeer.destroy();
      } catch {
        // Ignore
      }
      this.roomPeer = null;
    }
    this.roomPeerOpen = false;
    this.p2pRemotePeerId = null;
  }

  private cleanupP2pRoom(destroyPeer: boolean): void {
    if (this.p2pTickTimer !== null) {
      window.clearInterval(this.p2pTickTimer);
      this.p2pTickTimer = null;
    }
    if (this.p2pJoinTimer !== null) {
      window.clearTimeout(this.p2pJoinTimer);
      this.p2pJoinTimer = null;
    }
    if (this.roomDataConn) {
      try {
        this.roomDataConn.close();
      } catch {
        // Ignore
      }
      this.roomDataConn = null;
    }
    this.p2pRemotePeerId = null;
    this.p2pIsHost = false;
    if (destroyPeer) {
      this.destroyRoomPeerOnly();
    }
  }

  private closePeerOnly(): void {
    if (this.peerCallRetryTimer !== null) {
      window.clearTimeout(this.peerCallRetryTimer);
      this.peerCallRetryTimer = null;
    }
    if (this.peerCall) {
      try {
        this.peerCall.close();
      } catch {
        // Ignore
      }
      this.peerCall = null;
    }
    if (this.peer) {
      try {
        this.peer.destroy();
      } catch {
        // Ignore
      }
      this.peer = null;
    }
    if (this.pc) {
      try {
        this.pc.onicecandidate = null;
        this.pc.ontrack = null;
        this.pc.onconnectionstatechange = null;
        this.pc.close();
      } catch {
        // Ignore
      }
      this.pc = null;
    }
    this.remotePeerId = null;
    this.remoteVoicePeerId = null;
    this.localVoicePeerId = null;
    this.pendingIceCandidates = [];
  }

  private teardownVoice(stopMic: boolean): void {
    this.closePeerOnly();
    if (stopMic) {
      this.stopLocalMicStream();
    }
    if (this.silentStream) {
      for (const t of this.silentStream.getTracks()) {
        t.stop();
      }
      this.silentStream = null;
    }
    if (this.silentAudioCtx) {
      void this.silentAudioCtx.close().catch(() => {});
      this.silentAudioCtx = null;
    }
    if (this.audioEl) {
      this.audioEl.srcObject = null;
      this.audioEl.remove();
      this.audioEl = null;
    }
    this.emitVoiceState({
      micEnabled: stopMic ? false : this.voiceState.micEnabled,
      micBusy: false,
      remoteConnected: false,
      error: null,
    });
  }

  public dispose(): void {
    this.disposed = true;
    this.clearWsConnectTimer();
    this.clearWsRoomCreateFallbackTimer();
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.cleanupP2pRoom(true);
    this.teardownVoice(true);
    if (this.ws) {
      try {
        this.ws.close();
      } catch {
        // Ignore
      }
      this.ws = null;
    }
  }
}
