import Peer, { MediaConnection } from 'peerjs';
import {
  AlexDistrictId,
  BlockedPlayerEntry,
  ChallengePayoutEvent,
  ChampionsMode,
  ChampionsRemoteTelemetry,
  ChampionsRoomState,
  PendingChallengeDebt,
  PlayerProfile,
  RaceTrackId,
  ReportReasonId,
} from './types';

const CLIENT_ID_KEY = 'alex_champions_client_id_v1';
const BLOCKED_PLAYERS_KEY = 'alex_champions_blocked_v1';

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

export class ChampionsMultiplayerClient {
  public readonly playerId: string;
  private ws: WebSocket | null = null;
  private callbacks: ChampionsClientCallbacks;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private disposed = false;

  private room: ChampionsRoomState | null = null;
  private pendingAction: Record<string, unknown> | null = null;

  // Optional WebRTC Voice Chat state (permission NEVER requested until user clicks mic button!)
  private iceServers: RTCIceServer[] = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];
  private turnConfigured = false;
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

  private voiceState: VoiceUiState = {
    micEnabled: false,
    micBusy: false,
    speakerMuted: false,
    remoteConnected: false,
    turnActive: false,
    error: null,
  };

  constructor(callbacks: ChampionsClientCallbacks) {
    this.playerId = getLocalPlayerId();
    this.callbacks = callbacks;
    for (const b of loadBlockedPlayers()) {
      this.blockedIds.add(b.playerId);
    }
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

  private emitVoiceState(patch: Partial<VoiceUiState>) {
    this.voiceState = { ...this.voiceState, ...patch };
    this.callbacks.onVoiceStateChange?.({ ...this.voiceState });
  }

  private async ensureIceServers(): Promise<RTCIceServer[]> {
    if (this.iceFetched) return this.iceServers;
    try {
      const resp = await fetch('/api/mp/ice-servers', { cache: 'no-store' });
      if (resp.ok) {
        const data = (await resp.json()) as {
          iceServers?: RTCIceServer[];
          turnConfigured?: boolean;
        };
        if (Array.isArray(data.iceServers) && data.iceServers.length > 0) {
          this.iceServers = data.iceServers;
          this.turnConfigured = Boolean(data.turnConfigured);
          this.iceFetched = true;
          this.emitVoiceState({ turnActive: this.turnConfigured });
        }
      }
    } catch {
      // Fall back to default public STUN servers
    }
    return this.iceServers;
  }

  public connect(): void {
    if (this.disposed) return;
    if (this.ws && (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING)) {
      return;
    }

    const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${protocol}//${window.location.host}/ws`;
    this.callbacks.onConnectionChange?.('connecting');

    try {
      const ws = new WebSocket(url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.disposed) {
          ws.close();
          return;
        }
        this.callbacks.onConnectionChange?.('connected');
        this.send({ type: 'client:hello', playerId: this.playerId });
        if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
        this.pingTimer = window.setInterval(() => {
          this.send({ type: 'ping' });
        }, 18_000);

        if (this.pendingAction) {
          const action = this.pendingAction;
          this.pendingAction = null;
          this.send(action);
        } else if (this.room) {
          // Auto-rejoin active room seamlessly after network blip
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
        // Handled on close
      };

      ws.onclose = () => {
        if (this.ws === ws) this.ws = null;
        if (this.pingTimer !== null) {
          window.clearInterval(this.pingTimer);
          this.pingTimer = null;
        }
        this.callbacks.onConnectionChange?.('disconnected');
        if (!this.disposed && (this.room || this.pendingAction)) {
          if (this.reconnectTimer !== null) window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = window.setTimeout(() => {
            this.connect();
          }, 1800);
        }
      };
    } catch {
      this.callbacks.onConnectionChange?.('disconnected');
      this.callbacks.onError?.('تعذر الاتصال بخادم تحدي الأبطال — حاول مرة أخرى.');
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

  private sendOrQueue(payload: Record<string, unknown>): void {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.send(payload);
    } else {
      this.pendingAction = payload;
      this.connect();
    }
  }

  public createRoom(params: {
    mode: ChampionsMode;
    districtId: AlexDistrictId;
    raceTrackId: RaceTrackId;
    durationSec: number;
    profile: PlayerProfile;
    vehicleKind: string;
  }): void {
    void this.ensureIceServers();
    this.sendOrQueue({
      type: 'room:create',
      mode: params.mode,
      districtId: params.districtId,
      raceTrackId: params.raceTrackId,
      durationSec: params.durationSec,
      playerId: this.playerId,
      nickname: params.profile.nickname,
      badge: params.profile.badge,
      vehicleKind: params.vehicleKind,
    });
  }

  public joinRoom(params: {
    code: string;
    profile: PlayerProfile;
    vehicleKind: string;
  }): void {
    const cleanCode = params.code.replace(/\D/g, '').slice(0, 4);
    if (cleanCode.length !== 4) {
      this.callbacks.onError?.('أدخل كود الغرفة المكون من ٤ أرقام فقط.');
      return;
    }
    void this.ensureIceServers();
    this.sendOrQueue({
      type: 'room:join',
      code: cleanCode,
      playerId: this.playerId,
      nickname: params.profile.nickname,
      badge: params.profile.badge,
      vehicleKind: params.vehicleKind,
    });
  }

  public updateProfile(profile: PlayerProfile): void {
    if (!this.room) return;
    this.send({
      type: 'room:profile',
      nickname: profile.nickname,
      badge: profile.badge,
    });
  }

  public updateDuration(durationSec: number): void {
    if (!this.room) return;
    this.send({ type: 'room:settings', durationSec });
  }

  public startMatch(): void {
    if (!this.room) return;
    this.send({ type: 'room:start' });
  }

  public requestRematch(): void {
    if (!this.room) return;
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
    this.send({
      type: 'game:telemetry',
      ...data,
    });
  }

  public leaveRoom(): void {
    this.pendingAction = null;
    this.send({ type: 'room:leave' });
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
      return { ok: false, error: 'تعذر إرسال البلاغ، تحقق من الاتصال.' };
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
      this.callbacks.onError?.(String(msg.message ?? 'حدث خطأ في الغرفة.'));
      return;
    }

    if (type === 'room:joined' || type === 'room:state') {
      const nextRoom = msg.room as ChampionsRoomState;
      if (!nextRoom) return;
      this.room = nextRoom;
      this.callbacks.onRoomUpdate?.(nextRoom);
      this.syncPeerConnectionForRoom(nextRoom);
      return;
    }

    if (type === 'match:start') {
      const nextRoom = msg.room as ChampionsRoomState;
      if (!nextRoom) return;
      this.room = nextRoom;
      this.callbacks.onRoomUpdate?.(nextRoom);
      this.callbacks.onMatchStart?.(nextRoom);
      this.syncPeerConnectionForRoom(nextRoom);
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
      // Keep opponent earnings & trips fresh on the room state immediately without waiting for 1s tick
      if (this.room) {
        const opp = this.room.players.find((p) => p.id === pid);
        if (opp && (opp.earnings !== liveEarnings || opp.tripsCompleted !== liveTrips)) {
          this.room = {
            ...this.room,
            players: this.room.players.map((p) =>
              p.id === pid
                ? { ...p, earnings: liveEarnings, tripsCompleted: liveTrips, points: livePoints, distanceM: Math.round(liveDist) }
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

  private placePeerVoiceCall(): void {
    if (!this.peer || this.peer.destroyed || !this.peer.open || !this.remoteVoicePeerId) return;
    if (this.peerCall && this.peerCall.open) return;

    const outgoingStream = this.localStream ?? this.getOrCreateSilentStream();
    try {
      const call = this.peer.call(this.remoteVoicePeerId, outgoingStream);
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
      const peer = new Peer(this.localVoicePeerId, {
        config: {
          iceServers: servers,
          iceCandidatePoolSize: 4,
        },
        debug: 0,
      });
      this.peer = peer;

      peer.on('open', () => {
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
        // Fallback seamlessly to server WS signaling with the exact same Metered TURN iceServers if PeerJS broker is blocked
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

  private async replaceOutgoingAudioTrack(newTrack: MediaStreamTrack | null): Promise<void> {
    const activePc = this.peerCall?.peerConnection ?? this.pc;
    if (!activePc) return;
    const sender = activePc.getSenders().find((s) => s.track?.kind === 'audio' || !s.track);
    if (sender) {
      try {
        await sender.replaceTrack(newTrack);
        return;
      } catch {
        // Fall through
      }
    }
    if (newTrack && this.localStream && this.pc && activePc === this.pc) {
      this.pc.addTrack(newTrack, this.localStream);
      await this.createAndSendOffer();
    }
  }

  /** Optional microphone toggle (audio-only, zero camera) — requests mic permission ONLY when player chooses to unmute */
  public async toggleMicrophone(): Promise<boolean> {
    if (this.voiceState.micBusy) return this.voiceState.micEnabled;

    // Muting / Turning OFF
    if (this.voiceState.micEnabled) {
      this.stopLocalMicStream();
      const silentTrack = this.getOrCreateSilentStream().getAudioTracks()[0] ?? null;
      await this.replaceOutgoingAudioTrack(silentTrack);
      this.emitVoiceState({ micEnabled: false, error: null });
      this.send({ type: 'voice:status', micEnabled: false });
      return false;
    }

    // Unmuting / Turning ON — audio-only permission requested ONLY here
    if (
      typeof navigator === 'undefined' ||
      !navigator.mediaDevices ||
      typeof navigator.mediaDevices.getUserMedia !== 'function'
    ) {
      this.emitVoiceState({
        micEnabled: false,
        error: 'الميكروفون غير متاح في هذا المتصفح — يمكنك اللعب بدونه بشكل طبيعي.',
      });
      return false;
    }

    this.emitVoiceState({ micBusy: true, error: null });
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });
      this.localStream = stream;
      const audioTrack = stream.getAudioTracks()[0] ?? null;

      if (this.peerCall?.peerConnection && audioTrack) {
        await this.replaceOutgoingAudioTrack(audioTrack);
      } else if (this.peer && this.peer.open && this.remoteVoicePeerId) {
        this.placePeerVoiceCall();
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

      if (this.audioEl) {
        void this.audioEl.play().catch(() => {});
      }

      this.emitVoiceState({ micEnabled: true, micBusy: false, error: null });
      this.send({ type: 'voice:status', micEnabled: true });
      return true;
    } catch {
      this.stopLocalMicStream();
      this.emitVoiceState({
        micEnabled: false,
        micBusy: false,
        error: 'لم يتم منح إذن الميكروفون — الإذن اختياري ويمكنك إكمال التحدي بدونه.',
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
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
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
