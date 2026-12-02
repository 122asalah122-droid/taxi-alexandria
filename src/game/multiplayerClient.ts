import {
  AlexDistrictId,
  AtmosphereMode,
  MultiplayerMaxPlayers,
  MultiplayerMode,
  MultiplayerRemoteTelemetry,
  MultiplayerRoomState,
  PlayerVehicleKind,
  RaceBikeId,
  RaceTrackId,
  ReportReasonId,
} from './types';

const CLIENT_UID_STORAGE_KEY = 'alex_mp_client_uid_v1';

function getOrCreateClientUid(): string {
  try {
    const existing = window.localStorage.getItem(CLIENT_UID_STORAGE_KEY);
    if (existing && /^[a-zA-Z0-9_-]{8,48}$/.test(existing)) return existing;
    const arr = new Uint8Array(12);
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      crypto.getRandomValues(arr);
    } else {
      for (let i = 0; i < arr.length; i++) arr[i] = Math.floor(Math.random() * 256);
    }
    const uid = Array.from(arr)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
    window.localStorage.setItem(CLIENT_UID_STORAGE_KEY, uid);
    return uid;
  } catch {
    return `u_${Math.random().toString(36).slice(2, 14)}`;
  }
}

export interface MultiplayerClientCallbacks {
  onConnectionChange?: (connected: boolean, playerId: string | null) => void;
  onRoomUpdate?: (room: MultiplayerRoomState | null) => void;
  onMatchStarted?: (room: MultiplayerRoomState) => void;
  onLobbyReturned?: (room: MultiplayerRoomState) => void;
  onRemoteTelemetry?: (telemetry: MultiplayerRemoteTelemetry) => void;
  onPeerLeft?: (playerId: string) => void;
  onError?: (message: string) => void;
  onNotice?: (message: string) => void;
  onKicked?: (reason: string) => void;
  onBlockedChange?: (blockedIds: string[]) => void;
  onVoiceStateChange?: (state: {
    micEnabled: boolean;
    speakerMuted: boolean;
    localSpeaking: boolean;
    micError: string | null;
  }) => void;
}

interface PeerVoiceConnection {
  pc: RTCPeerConnection;
  audioSender: RTCRtpSender | null;
  audioEl: HTMLAudioElement | null;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
}

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ],
};

function getWebSocketUrl(): string {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/ws`;
}

export class MultiplayerClient {
  private ws: WebSocket | null = null;
  private connectPromise: Promise<void> | null = null;
  private reconnectTimer: number | null = null;
  private pingTimer: number | null = null;
  private disposed = false;

  private playerId: string | null = null;
  private currentRoom: MultiplayerRoomState | null = null;
  private callbacks: MultiplayerClientCallbacks;

  // WebRTC Voice Mesh & Moderation state
  private peers = new Map<string, PeerVoiceConnection>();
  private blockedPeerIds = new Set<string>();
  private clientUid = getOrCreateClientUid();
  private localStream: MediaStream | null = null;
  private micEnabled = false;
  private speakerMuted = false;
  private localSpeaking = false;
  private micError: string | null = null;
  private meterCtx: AudioContext | null = null;
  private meterSource: MediaStreamAudioSourceNode | null = null;
  private meterAnalyser: AnalyserNode | null = null;
  private meterInterval: number | null = null;

  constructor(callbacks: MultiplayerClientCallbacks) {
    this.callbacks = callbacks;
  }

  public getPlayerId(): string | null {
    return this.playerId;
  }

  public getRoom(): MultiplayerRoomState | null {
    return this.currentRoom;
  }

  public isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN;
  }

  public async ensureConnected(): Promise<void> {
    if (this.disposed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) return;
    if (this.connectPromise) return this.connectPromise;

    this.connectPromise = new Promise<void>((resolve, reject) => {
      try {
        const ws = new WebSocket(getWebSocketUrl());
        this.ws = ws;

        let settled = false;
        const timeout = window.setTimeout(() => {
          if (!settled) {
            settled = true;
            this.connectPromise = null;
            reject(new Error('انتهى وقت الاتصال بخادم اللعب الجماعي'));
          }
        }, 7000);

        ws.onopen = () => {
          window.clearTimeout(timeout);
          if (!settled) {
            settled = true;
            this.connectPromise = null;
            resolve();
          }
          this.startKeepalive();
        };

        ws.onmessage = (ev) => {
          if (typeof ev.data !== 'string') return;
          this.handleServerMessage(ev.data);
        };

        ws.onerror = () => {
          if (!settled) {
            settled = true;
            window.clearTimeout(timeout);
            this.connectPromise = null;
            reject(new Error('تعذر الاتصال بخادم اللعب الجماعي'));
          }
        };

        ws.onclose = () => {
          window.clearTimeout(timeout);
          this.stopKeepalive();
          this.ws = null;
          this.connectPromise = null;
          this.callbacks.onConnectionChange?.(false, this.playerId);

          if (this.currentRoom) {
            this.cleanupAllVoicePeers();
            this.currentRoom = null;
            this.callbacks.onRoomUpdate?.(null);
            this.callbacks.onError?.('انقطع الاتصال بالغرفة، يمكنك إعادة الدخول بالكود.');
          }
        };
      } catch (err) {
        this.connectPromise = null;
        reject(err instanceof Error ? err : new Error('تعذر فتح اتصال WebSocket'));
      }
    });

    return this.connectPromise;
  }

  private startKeepalive(): void {
    this.stopKeepalive();
    this.pingTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.sendRaw({ type: 'ping' });
      }
    }, 20_000);
  }

  private stopKeepalive(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  private sendRaw(payload: Record<string, unknown>): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(payload));
    } catch {
      // Ignore send errors on closing socket
    }
  }

  private emitVoiceState(): void {
    this.callbacks.onVoiceStateChange?.({
      micEnabled: this.micEnabled,
      speakerMuted: this.speakerMuted,
      localSpeaking: this.localSpeaking,
      micError: this.micError,
    });
  }

  private handleServerMessage(raw: string): void {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    const type = typeof msg.type === 'string' ? msg.type : '';

    if (type === 'connected') {
      this.playerId = typeof msg.playerId === 'string' ? msg.playerId : null;
      this.callbacks.onConnectionChange?.(true, this.playerId);
      return;
    }

    if (type === 'room:error') {
      const message = typeof msg.message === 'string' ? msg.message : 'حدث خطأ في الغرفة';
      this.callbacks.onError?.(message);
      return;
    }

    if (type === 'room:joined' || type === 'room:state') {
      if (typeof msg.playerId === 'string') {
        this.playerId = msg.playerId;
      }
      const room = msg.room as MultiplayerRoomState | undefined;
      if (room) {
        this.currentRoom = room;
        this.callbacks.onRoomUpdate?.(room);
        this.syncVoiceMeshWithRoom(room);
      }
      return;
    }

    if (type === 'room:left') {
      this.cleanupVoiceCompletely();
      this.currentRoom = null;
      this.callbacks.onRoomUpdate?.(null);
      return;
    }

    if (type === 'match:started') {
      const room = msg.room as MultiplayerRoomState | undefined;
      if (room) {
        this.currentRoom = room;
        this.callbacks.onRoomUpdate?.(room);
        this.callbacks.onMatchStarted?.(room);
        this.syncVoiceMeshWithRoom(room);
      }
      return;
    }

    if (type === 'room:lobby_returned') {
      const room = msg.room as MultiplayerRoomState | undefined;
      if (room) {
        this.currentRoom = room;
        this.callbacks.onRoomUpdate?.(room);
        this.callbacks.onLobbyReturned?.(room);
      }
      return;
    }

    if (type === 'peer:state') {
      const telemetry = msg.telemetry as MultiplayerRemoteTelemetry | undefined;
      if (telemetry && typeof telemetry.playerId === 'string') {
        this.callbacks.onRemoteTelemetry?.(telemetry);
      }
      return;
    }

    if (type === 'peer:left') {
      const leftId = typeof msg.playerId === 'string' ? msg.playerId : '';
      if (leftId) {
        this.closePeerConnection(leftId);
        this.callbacks.onPeerLeft?.(leftId);
      }
      return;
    }

    if (type === 'room:kicked') {
      const reason =
        typeof msg.reason === 'string'
          ? msg.reason
          : 'تم حظرك وطردك من الغرفة بواسطة صاحب الغرفة.';
      this.cleanupVoiceCompletely();
      this.blockedPeerIds.clear();
      this.callbacks.onBlockedChange?.([]);
      this.currentRoom = null;
      this.callbacks.onRoomUpdate?.(null);
      this.callbacks.onKicked?.(reason);
      return;
    }

    if (type === 'player:blocked') {
      const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
      if (targetId) {
        this.blockedPeerIds.add(targetId);
        this.applyPeerAudioMute(targetId);
        this.callbacks.onBlockedChange?.(Array.from(this.blockedPeerIds));
      }
      if (typeof msg.message === 'string') {
        this.callbacks.onNotice?.(msg.message);
      }
      return;
    }

    if (type === 'player:unblocked') {
      const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
      if (targetId) {
        this.blockedPeerIds.delete(targetId);
        this.applyPeerAudioMute(targetId);
        this.callbacks.onBlockedChange?.(Array.from(this.blockedPeerIds));
      }
      if (typeof msg.message === 'string') {
        this.callbacks.onNotice?.(msg.message);
      }
      return;
    }

    if (type === 'room:ban_ack' || type === 'report:ack') {
      if (typeof msg.message === 'string') {
        this.callbacks.onNotice?.(msg.message);
      }
      return;
    }

    if (type === 'rtc:offer') {
      const fromId = typeof msg.fromId === 'string' ? msg.fromId : '';
      const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
      if (fromId && sdp) {
        void this.handleRemoteOffer(fromId, sdp);
      }
      return;
    }

    if (type === 'rtc:answer') {
      const fromId = typeof msg.fromId === 'string' ? msg.fromId : '';
      const sdp = msg.sdp as RTCSessionDescriptionInit | undefined;
      if (fromId && sdp) {
        void this.handleRemoteAnswer(fromId, sdp);
      }
      return;
    }

    if (type === 'rtc:ice') {
      const fromId = typeof msg.fromId === 'string' ? msg.fromId : '';
      const candidate = msg.candidate as RTCIceCandidateInit | undefined;
      if (fromId && candidate) {
        void this.handleRemoteIce(fromId, candidate);
      }
    }
  }

  public async createRoom(params: {
    playerName: string;
    maxPlayers: MultiplayerMaxPlayers;
    mode: MultiplayerMode;
    districtId: AlexDistrictId;
    trackId: RaceTrackId;
    atmosphere: AtmosphereMode;
    vehicleKind: PlayerVehicleKind;
    taxiLevel: number;
    motoId: RaceBikeId;
    bikePaintHex?: number;
  }): Promise<void> {
    await this.ensureConnected();
    this.sendRaw({
      type: 'room:create',
      ...params,
      clientUid: this.clientUid,
      micEnabled: this.micEnabled,
    });
  }

  public async joinRoom(params: {
    code: string;
    playerName: string;
    vehicleKind: PlayerVehicleKind;
    taxiLevel: number;
    motoId: RaceBikeId;
    bikePaintHex?: number;
  }): Promise<void> {
    await this.ensureConnected();
    this.sendRaw({
      type: 'room:join',
      ...params,
      clientUid: this.clientUid,
      micEnabled: this.micEnabled,
    });
  }

  public leaveRoom(): void {
    this.sendRaw({ type: 'room:leave' });
    this.cleanupVoiceCompletely();
    this.blockedPeerIds.clear();
    this.callbacks.onBlockedChange?.([]);
    this.currentRoom = null;
    this.callbacks.onRoomUpdate?.(null);
  }

  public blockPlayer(targetId: string): void {
    if (!targetId || targetId === this.playerId) return;
    this.blockedPeerIds.add(targetId);
    this.applyPeerAudioMute(targetId);
    this.callbacks.onBlockedChange?.(Array.from(this.blockedPeerIds));
    this.sendRaw({ type: 'player:block', targetId });
  }

  public unblockPlayer(targetId: string): void {
    if (!targetId) return;
    this.blockedPeerIds.delete(targetId);
    this.applyPeerAudioMute(targetId);
    this.callbacks.onBlockedChange?.(Array.from(this.blockedPeerIds));
    this.sendRaw({ type: 'player:unblock', targetId });
  }

  public banPlayerFromRoom(targetId: string): void {
    if (!targetId || targetId === this.playerId) return;
    this.blockedPeerIds.add(targetId);
    this.applyPeerAudioMute(targetId);
    this.sendRaw({ type: 'room:ban', targetId });
  }

  public reportPlayer(params: {
    targetId: string;
    reason: ReportReasonId;
    details?: string;
    alsoBlock?: boolean;
    alsoBan?: boolean;
  }): void {
    if (!params.targetId || params.targetId === this.playerId) return;
    if (params.alsoBlock) {
      this.blockedPeerIds.add(params.targetId);
      this.applyPeerAudioMute(params.targetId);
      this.callbacks.onBlockedChange?.(Array.from(this.blockedPeerIds));
    }
    this.sendRaw({
      type: 'player:report',
      targetId: params.targetId,
      reason: params.reason,
      details: params.details ?? '',
      alsoBlock: Boolean(params.alsoBlock),
      alsoBan: Boolean(params.alsoBan),
    });
  }

  private applyPeerAudioMute(peerId: string): void {
    const peer = this.peers.get(peerId);
    if (peer?.audioEl) {
      peer.audioEl.muted = this.speakerMuted || this.blockedPeerIds.has(peerId);
    }
  }

  public updateRoomConfig(config: {
    maxPlayers?: MultiplayerMaxPlayers;
    mode?: MultiplayerMode;
    districtId?: AlexDistrictId;
    trackId?: RaceTrackId;
    atmosphere?: AtmosphereMode;
  }): void {
    this.sendRaw({
      type: 'room:config',
      ...config,
    });
  }

  public updateProfile(profile: {
    ready?: boolean;
    micEnabled?: boolean;
    speaking?: boolean;
    playerName?: string;
    vehicleKind?: PlayerVehicleKind;
    taxiLevel?: number;
    motoId?: RaceBikeId;
    bikePaintHex?: number;
  }): void {
    this.sendRaw({
      type: 'player:profile',
      ...profile,
    });
  }

  public startMatch(): void {
    this.sendRaw({ type: 'room:start' });
  }

  public returnToLobby(): void {
    this.sendRaw({ type: 'room:return_lobby' });
  }

  public sendTelemetry(telemetry: {
    z: number;
    laneOffset: number;
    speedKmh: number;
    yaw: number;
    travelDir: -1 | 1;
    points: number;
    earnings: number;
    distanceM: number;
    raceLap: number;
  }): void {
    this.sendRaw({
      type: 'player:state',
      ...telemetry,
    });
  }

  public sendFinish(data: {
    points: number;
    earnings: number;
    distanceM: number;
    finishTimeSec?: number;
  }): void {
    this.sendRaw({
      type: 'player:finish',
      ...data,
    });
  }

  // ==================== WebRTC Live Voice Chat (2-4 Players Mesh) ====================

  public async enableMic(): Promise<boolean> {
    this.micError = null;
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      this.micError = 'المتصفح لا يدعم تشغيل الميكروفون هنا.';
      this.emitVoiceState();
      return false;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: false,
      });

      this.stopLocalStreamTracksOnly();
      this.localStream = stream;
      const track = stream.getAudioTracks()[0] ?? null;
      this.micEnabled = Boolean(track);

      // Push audio track into every active RTCPeerConnection sender (zero renegotiation needed!)
      if (track) {
        for (const peer of this.peers.values()) {
          if (peer.audioSender) {
            void peer.audioSender.replaceTrack(track).catch(() => {});
          }
        }
        this.startSpeakingMeter(stream);
      }

      this.updateProfile({ micEnabled: this.micEnabled, speaking: false });
      this.emitVoiceState();
      return this.micEnabled;
    } catch {
      this.micEnabled = false;
      this.micError = 'يرجى السماح بصلاحية الميكروفون للتحدث مع أصدقائك أثناء اللعب.';
      this.updateProfile({ micEnabled: false, speaking: false });
      this.emitVoiceState();
      return false;
    }
  }

  public disableMic(): void {
    this.micEnabled = false;
    this.localSpeaking = false;
    this.micError = null;
    this.stopSpeakingMeter();

    for (const peer of this.peers.values()) {
      if (peer.audioSender) {
        void peer.audioSender.replaceTrack(null).catch(() => {});
      }
    }
    this.stopLocalStreamTracksOnly();
    this.updateProfile({ micEnabled: false, speaking: false });
    this.emitVoiceState();
  }

  public async toggleMic(): Promise<boolean> {
    if (this.micEnabled) {
      this.disableMic();
      return false;
    }
    return this.enableMic();
  }

  public setSpeakerMuted(muted: boolean): void {
    this.speakerMuted = muted;
    for (const [peerId, peer] of this.peers.entries()) {
      if (peer.audioEl) {
        peer.audioEl.muted = muted || this.blockedPeerIds.has(peerId);
      }
    }
    this.emitVoiceState();
  }

  public unlockRemoteAudioPlayback(): void {
    for (const peer of this.peers.values()) {
      if (peer.audioEl && peer.audioEl.paused) {
        void peer.audioEl.play().catch(() => {});
      }
    }
  }

  private stopLocalStreamTracksOnly(): void {
    if (this.localStream) {
      for (const track of this.localStream.getTracks()) {
        try {
          track.stop();
        } catch {
          // Ignore
        }
      }
      this.localStream = null;
    }
  }

  private startSpeakingMeter(stream: MediaStream): void {
    this.stopSpeakingMeter();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.6;
      source.connect(analyser);

      const data = new Uint8Array(analyser.frequencyBinCount);
      this.meterCtx = ctx;
      this.meterSource = source;
      this.meterAnalyser = analyser;

      this.meterInterval = window.setInterval(() => {
        if (!this.micEnabled || !this.meterAnalyser) return;
        this.meterAnalyser.getByteTimeDomainData(data);
        let sum = 0;
        for (let i = 0; i < data.length; i++) {
          const v = (data[i] - 128) / 128;
          sum += v * v;
        }
        const rms = Math.sqrt(sum / data.length);
        const speakingNow = rms > 0.032;
        if (speakingNow !== this.localSpeaking) {
          this.localSpeaking = speakingNow;
          this.updateProfile({ speaking: speakingNow });
          this.emitVoiceState();
        }
      }, 220);
    } catch {
      // Speaking indicator is optional if AudioContext fails
    }
  }

  private stopSpeakingMeter(): void {
    if (this.meterInterval !== null) {
      window.clearInterval(this.meterInterval);
      this.meterInterval = null;
    }
    try {
      this.meterSource?.disconnect();
      this.meterAnalyser?.disconnect();
      if (this.meterCtx && this.meterCtx.state !== 'closed') {
        void this.meterCtx.close();
      }
    } catch {
      // Ignore cleanup errors
    }
    this.meterSource = null;
    this.meterAnalyser = null;
    this.meterCtx = null;
  }

  private syncVoiceMeshWithRoom(room: MultiplayerRoomState): void {
    if (!this.playerId || typeof RTCPeerConnection === 'undefined') return;
    const remoteIds = new Set(
      room.players.filter((p) => p.id !== this.playerId).map((p) => p.id),
    );

    // Close connections for peers no longer in room
    for (const existingId of Array.from(this.peers.keys())) {
      if (!remoteIds.has(existingId)) {
        this.closePeerConnection(existingId);
      }
    }

    // Create connections for new peers; deterministic lexicographic initiator avoids offer glare
    for (const remoteId of remoteIds) {
      if (!this.peers.has(remoteId)) {
        const shouldInitiate = this.playerId < remoteId;
        this.createPeerConnection(remoteId, shouldInitiate);
      }
    }
  }

  private createPeerConnection(remoteId: string, shouldInitiate: boolean): PeerVoiceConnection {
    const existing = this.peers.get(remoteId);
    if (existing) return existing;

    const pc = new RTCPeerConnection(RTC_CONFIG);

    // Pre-allocate sendrecv audio transceiver so mic can be toggled anytime without renegotiation!
    const transceiver = pc.addTransceiver('audio', { direction: 'sendrecv' });
    const audioSender = transceiver.sender;
    const localTrack = this.localStream?.getAudioTracks()[0] ?? null;
    if (localTrack && this.micEnabled) {
      void audioSender.replaceTrack(localTrack).catch(() => {});
    }

    const peer: PeerVoiceConnection = {
      pc,
      audioSender,
      audioEl: null,
      pendingIce: [],
      remoteDescSet: false,
    };
    this.peers.set(remoteId, peer);

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        this.sendRaw({
          type: 'rtc:ice',
          targetId: remoteId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      if (!peer.audioEl) {
        const audio = document.createElement('audio');
        audio.autoplay = true;
        audio.setAttribute('playsinline', 'true');
        audio.muted = this.speakerMuted || this.blockedPeerIds.has(remoteId);
        audio.style.display = 'none';
        document.body.appendChild(audio);
        peer.audioEl = audio;
      }
      peer.audioEl.srcObject = stream;
      void peer.audioEl.play().catch(() => {});
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'failed') {
        this.closePeerConnection(remoteId);
        if (this.currentRoom?.players.some((p) => p.id === remoteId) && this.playerId) {
          this.createPeerConnection(remoteId, this.playerId < remoteId);
        }
      }
    };

    if (shouldInitiate) {
      void (async () => {
        try {
          const offer = await pc.createOffer();
          await pc.setLocalDescription(offer);
          this.sendRaw({
            type: 'rtc:offer',
            targetId: remoteId,
            sdp: { type: offer.type, sdp: offer.sdp },
          });
        } catch {
          // Ignore transient offer failure
        }
      })();
    }

    return peer;
  }

  private async handleRemoteOffer(fromId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    if (typeof RTCPeerConnection === 'undefined') return;
    const peer = this.createPeerConnection(fromId, false);
    try {
      await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      peer.remoteDescSet = true;
      await this.flushPendingIce(peer);

      const answer = await peer.pc.createAnswer();
      await peer.pc.setLocalDescription(answer);
      this.sendRaw({
        type: 'rtc:answer',
        targetId: fromId,
        sdp: { type: answer.type, sdp: answer.sdp },
      });
    } catch {
      // Ignore signaling race
    }
  }

  private async handleRemoteAnswer(fromId: string, sdp: RTCSessionDescriptionInit): Promise<void> {
    const peer = this.peers.get(fromId);
    if (!peer) return;
    try {
      if (peer.pc.signalingState !== 'have-local-offer') return;
      await peer.pc.setRemoteDescription(new RTCSessionDescription(sdp));
      peer.remoteDescSet = true;
      await this.flushPendingIce(peer);
    } catch {
      // Ignore signaling race
    }
  }

  private async handleRemoteIce(fromId: string, candidate: RTCIceCandidateInit): Promise<void> {
    const peer = this.peers.get(fromId);
    if (!peer) return;
    if (!peer.remoteDescSet) {
      peer.pendingIce.push(candidate);
      return;
    }
    try {
      await peer.pc.addIceCandidate(new RTCIceCandidate(candidate));
    } catch {
      // Ignore stale ICE candidates
    }
  }

  private async flushPendingIce(peer: PeerVoiceConnection): Promise<void> {
    const queued = peer.pendingIce.splice(0, peer.pendingIce.length);
    for (const c of queued) {
      try {
        await peer.pc.addIceCandidate(new RTCIceCandidate(c));
      } catch {
        // Ignore stale candidate
      }
    }
  }

  private closePeerConnection(remoteId: string): void {
    const peer = this.peers.get(remoteId);
    if (!peer) return;
    this.peers.delete(remoteId);
    try {
      peer.pc.close();
    } catch {
      // Ignore
    }
    if (peer.audioEl) {
      try {
        peer.audioEl.pause();
        peer.audioEl.srcObject = null;
        peer.audioEl.remove();
      } catch {
        // Ignore
      }
    }
  }

  private cleanupAllVoicePeers(): void {
    for (const id of Array.from(this.peers.keys())) {
      this.closePeerConnection(id);
    }
  }

  private cleanupVoiceCompletely(): void {
    this.cleanupAllVoicePeers();
    this.stopSpeakingMeter();
    this.stopLocalStreamTracksOnly();
    this.micEnabled = false;
    this.localSpeaking = false;
    this.micError = null;
    this.emitVoiceState();
  }

  public dispose(): void {
    this.disposed = true;
    this.stopKeepalive();
    this.cleanupVoiceCompletely();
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
