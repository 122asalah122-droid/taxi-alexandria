import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocket, WebSocketServer } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

const MAX_ROOMS = 200;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_MESSAGES_PER_SEC = 75;
const HEARTBEAT_INTERVAL_MS = 25_000;
const ROOM_IDLE_TTL_MS = 60 * 60 * 1000;
const MAX_HTTP_SESSIONS = 1000;
const HTTP_SESSION_TTL_MS = 35_000;
const HTTP_POLL_TIMEOUT_MS = 12_000;
const MAX_HTTP_QUEUE_LEN = 200;

interface ClientConnection {
  readonly kind: 'ws' | 'http';
  isOpen(): boolean;
  sendJson(payload: Record<string, unknown>): void;
  terminate(): void;
}

const ALLOWED_MODES = new Set(['taxi_classic', 'superhero', 'race']);
const ALLOWED_DISTRICTS = new Set([
  'corniche',
  'mansheya',
  'raml_station',
  'miami',
  'smouha',
  'grand_alexandria',
]);
const ALLOWED_TRACKS = new Set([
  'corniche_sprint',
  'stanley_circuit',
  'qaitbay_endurance',
]);
const ALLOWED_ATMOSPHERES = new Set(['day', 'sunset', 'night']);
const ALLOWED_VEHICLES = new Set([
  'taxi',
  'vespa',
  'black_supermoto',
  'mashrou3',
  'police_car',
]);
const ALLOWED_MOTOS = new Set([
  'vespa_lv1',
  'boxer_lv2',
  'dayun_lv3',
  'benelli_lv4',
  'yamaha_lv5',
  'alex_hero_lv6',
  'hyper_h2r_lv7',
]);
const ALLOWED_REPORT_REASONS = new Set([
  'abusive_voice',
  'harassment',
  'cheating',
  'sabotage',
  'inappropriate_name',
]);
const MAX_STORED_REPORTS = 500;

interface PlayerReportRecord {
  reportId: string;
  createdAt: number;
  roomCode: string;
  reporterId: string;
  reporterName: string;
  targetId: string;
  targetName: string;
  reason: string;
  details: string;
}

interface ServerPlayer {
  id: string;
  clientUid: string;
  name: string;
  slotIndex: number;
  isHost: boolean;
  ready: boolean;
  vehicleKind: string;
  taxiLevel: number;
  motoId: string;
  bikePaintHex?: number;
  micEnabled: boolean;
  speaking: boolean;
  finished: boolean;
  finishRank?: number;
  finishTimeSec?: number;
  points: number;
  earnings: number;
  distanceM: number;
  blockedIds: Set<string>;
  conn: ClientConnection;
}

interface ServerRoom {
  code: string;
  hostId: string;
  maxPlayers: 2;
  mode: 'taxi_classic' | 'superhero' | 'race';
  districtId: string;
  trackId: string;
  atmosphere: string;
  status: 'lobby' | 'playing';
  matchSeq: number;
  startedAt: number | null;
  lastActivityAt: number;
  bannedClientUids: Set<string>;
  reportedPairs: Set<string>;
  players: Map<string, ServerPlayer>;
}

interface ClientMeta {
  playerId: string;
  roomCode: string | null;
  alive: boolean;
  msgCount: number;
  windowStart: number;
}

interface HttpPendingPoll {
  res: express.Response;
  timer: ReturnType<typeof setTimeout>;
}

interface HttpClientSession {
  sessionId: string;
  playerId: string;
  conn: ClientConnection;
  queue: Record<string, unknown>[];
  pendingPoll: HttpPendingPoll | null;
  lastSeenAt: number;
  closed: boolean;
}

const rooms = new Map<string, ServerRoom>();
const clientMeta = new WeakMap<ClientConnection, ClientMeta>();
const httpSessions = new Map<string, HttpClientSession>();
const playerReports: PlayerReportRecord[] = [];

function sanitizeClientUid(raw: unknown, fallbackId: string): string {
  if (typeof raw !== 'string') return fallbackId;
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
  return cleaned.length >= 8 ? cleaned : fallbackId;
}

function sanitizeReportDetails(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001F\u007F-\u009F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 200);
}

function sanitizePlayerName(raw: unknown): string {
  if (typeof raw !== 'string') return 'سائق إسكندراني';
  // Strip control characters and collapse whitespace
  const cleaned = raw
    .replace(/[\u0000-\u001F\u007F-\u009F<>]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 20);
  return cleaned.length > 0 ? cleaned : 'سائق إسكندراني';
}

function normalizeDigits(raw: string): string {
  return raw
    .replace(/[٠-٩]/g, (ch) => String(ch.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (ch) => String(ch.charCodeAt(0) - 0x06f0));
}

function sanitizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = normalizeDigits(raw).replace(/[^0-9]/g, '').trim();
  if (normalized.length !== 4) return null;
  return normalized;
}

function clampFinite(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, raw));
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 64; attempt++) {
    const code = String(crypto.randomInt(1000, 10000));
    if (!rooms.has(code)) return code;
  }
  for (let n = 1000; n <= 9999; n++) {
    const code = String(n);
    if (!rooms.has(code)) return code;
  }
  return String(crypto.randomInt(0, 10000)).padStart(4, '0');
}

function defaultVehicleForMode(mode: string, requested?: unknown): string {
  if (mode === 'taxi_classic') return 'taxi';
  if (typeof requested === 'string' && (requested === 'vespa' || requested === 'black_supermoto')) {
    return requested;
  }
  return 'black_supermoto';
}

function serializeRoom(room: ServerRoom) {
  const players = Array.from(room.players.values())
    .sort((a, b) => a.slotIndex - b.slotIndex)
    .map((p) => ({
      id: p.id,
      name: p.name,
      slotIndex: p.slotIndex,
      isHost: p.id === room.hostId,
      ready: p.ready,
      vehicleKind: p.vehicleKind,
      taxiLevel: p.taxiLevel,
      motoId: p.motoId,
      bikePaintHex: p.bikePaintHex,
      micEnabled: p.micEnabled,
      speaking: p.speaking,
      finished: p.finished,
      finishRank: p.finishRank,
      finishTimeSec: p.finishTimeSec,
      points: p.points,
      earnings: p.earnings,
      distanceM: p.distanceM,
    }));

  return {
    code: room.code,
    hostId: room.hostId,
    maxPlayers: room.maxPlayers,
    mode: room.mode,
    districtId: room.districtId,
    trackId: room.trackId,
    atmosphere: room.atmosphere,
    status: room.status,
    matchSeq: room.matchSeq,
    startedAt: room.startedAt,
    players,
  };
}

interface IceServerEntry {
  urls: string | string[];
  username?: string;
  credential?: string;
}

function getIceServers(): IceServerEntry[] {
  const servers: IceServerEntry[] = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  const username = (process.env.METERED_TURN_USERNAME ?? '').trim();
  const credential = (process.env.METERED_TURN_PASSWORD ?? '').trim();
  const rawHost = (process.env.METERED_TURN_HOST ?? 'standard.relay.metered.ca').trim();
  const turnHost = /^[a-zA-Z0-9.-]{3,128}$/.test(rawHost) ? rawHost : 'standard.relay.metered.ca';

  if (username && credential) {
    servers.push(
      {
        urls: `turn:${turnHost}:80`,
        username,
        credential,
      },
      {
        urls: `turn:${turnHost}:80?transport=tcp`,
        username,
        credential,
      },
      {
        urls: `turn:${turnHost}:443`,
        username,
        credential,
      },
      {
        urls: `turns:${turnHost}:443?transport=tcp`,
        username,
        credential,
      },
    );
  }

  return servers;
}

function sendJson(conn: ClientConnection, payload: Record<string, unknown>): void {
  conn.sendJson(payload);
}

function broadcastRoom(
  room: ServerRoom,
  payload: Record<string, unknown>,
  excludePlayerId?: string,
): void {
  for (const player of room.players.values()) {
    if (excludePlayerId && player.id === excludePlayerId) continue;
    if (player.conn.isOpen()) {
      player.conn.sendJson(payload);
    }
  }
}

function broadcastRoomState(room: ServerRoom): void {
  room.lastActivityAt = Date.now();
  broadcastRoom(room, {
    type: 'room:state',
    room: serializeRoom(room),
  });
}

function findNextFreeSlot(room: ServerRoom): number {
  const taken = new Set(Array.from(room.players.values()).map((p) => p.slotIndex));
  for (let i = 0; i < room.maxPlayers; i++) {
    if (!taken.has(i)) return i;
  }
  return room.players.size;
}

function removePlayerFromCurrentRoom(conn: ClientConnection): void {
  const meta = clientMeta.get(conn);
  if (!meta || !meta.roomCode) return;
  const room = rooms.get(meta.roomCode);
  meta.roomCode = null;
  if (!room) return;

  const removed = room.players.get(meta.playerId);
  if (!removed) return;
  room.players.delete(meta.playerId);

  if (room.players.size === 0) {
    rooms.delete(room.code);
    return;
  }

  // Promote host if the host left
  if (room.hostId === meta.playerId) {
    const nextHost = Array.from(room.players.values()).sort((a, b) => a.slotIndex - b.slotIndex)[0];
    if (nextHost) {
      room.hostId = nextHost.id;
      nextHost.isHost = true;
      nextHost.ready = true;
    }
  }

  broadcastRoom(room, {
    type: 'peer:left',
    playerId: meta.playerId,
  });
  broadcastRoomState(room);
}

function cleanupStaleRooms(): void {
  const now = Date.now();
  for (const [code, room] of rooms.entries()) {
    if (room.players.size === 0 || now - room.lastActivityAt > ROOM_IDLE_TTL_MS) {
      rooms.delete(code);
    }
  }
}

function handleMessage(conn: ClientConnection, rawData: string): void {
  const meta = clientMeta.get(conn);
  if (!meta) return;

  // Per-connection sliding-window rate limiter
  const now = Date.now();
  if (now - meta.windowStart >= 1000) {
    meta.windowStart = now;
    meta.msgCount = 0;
  }
  meta.msgCount += 1;
  if (meta.msgCount > MAX_MESSAGES_PER_SEC) {
    sendJson(conn, { type: 'room:error', message: 'تم إرسال رسائل كثيرة جداً، انتظر لحظة.' });
    return;
  }

  let msg: Record<string, unknown>;
  try {
    const parsed = JSON.parse(rawData);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return;
    msg = parsed as Record<string, unknown>;
  } catch {
    return;
  }

  const type = typeof msg.type === 'string' ? msg.type : '';

  if (type === 'ping') {
    sendJson(conn, { type: 'pong', ts: now });
    return;
  }

  if (type === 'room:create') {
    removePlayerFromCurrentRoom(conn);
    cleanupStaleRooms();
    if (rooms.size >= MAX_ROOMS) {
      sendJson(conn, { type: 'room:error', message: 'الغرف ممتلئة حالياً، حاول بعد قليل.' });
      return;
    }

    const maxPlayers: 2 = 2;
    const mode = ALLOWED_MODES.has(String(msg.mode))
      ? (msg.mode as 'taxi_classic' | 'superhero' | 'race')
      : 'taxi_classic';
    const districtId = ALLOWED_DISTRICTS.has(String(msg.districtId))
      ? String(msg.districtId)
      : 'corniche';
    const trackId = ALLOWED_TRACKS.has(String(msg.trackId))
      ? String(msg.trackId)
      : 'corniche_sprint';
    const atmosphere = ALLOWED_ATMOSPHERES.has(String(msg.atmosphere))
      ? String(msg.atmosphere)
      : 'day';

    const code = generateRoomCode();
    const vehicleKind = defaultVehicleForMode(mode, msg.vehicleKind);
    const motoId = ALLOWED_MOTOS.has(String(msg.motoId)) ? String(msg.motoId) : 'vespa_lv1';
    const taxiLevel = Math.round(clampFinite(msg.taxiLevel, 1, 7, 1));
    const bikePaintHex =
      typeof msg.bikePaintHex === 'number' && Number.isFinite(msg.bikePaintHex)
        ? Math.max(0, Math.min(0xffffff, Math.round(msg.bikePaintHex)))
        : undefined;

    const hostPlayer: ServerPlayer = {
      id: meta.playerId,
      clientUid: sanitizeClientUid(msg.clientUid, meta.playerId),
      name: sanitizePlayerName(msg.playerName),
      slotIndex: 0,
      isHost: true,
      ready: true,
      vehicleKind,
      taxiLevel,
      motoId,
      bikePaintHex,
      micEnabled: Boolean(msg.micEnabled),
      speaking: false,
      finished: false,
      points: 0,
      earnings: 0,
      distanceM: 0,
      blockedIds: new Set<string>(),
      conn,
    };

    const room: ServerRoom = {
      code,
      hostId: meta.playerId,
      maxPlayers,
      mode,
      districtId,
      trackId,
      atmosphere,
      status: 'lobby',
      matchSeq: 0,
      startedAt: null,
      lastActivityAt: now,
      bannedClientUids: new Set<string>(),
      reportedPairs: new Set<string>(),
      players: new Map([[meta.playerId, hostPlayer]]),
    };

    rooms.set(code, room);
    meta.roomCode = code;

    sendJson(conn, {
      type: 'room:joined',
      playerId: meta.playerId,
      room: serializeRoom(room),
      iceServers: getIceServers(),
    });
    return;
  }

  if (type === 'room:join') {
    const code = sanitizeRoomCode(msg.code);
    if (!code) {
      sendJson(conn, { type: 'room:error', message: 'كود الغرفة غير صحيح. أدخل 4 أرقام فقط.' });
      return;
    }

    const room = rooms.get(code);
    if (!room) {
      sendJson(conn, { type: 'room:error', message: 'الغرفة غير موجودة! تأكد من الكود أو أنشئ غرفة جديدة.' });
      return;
    }

    // Re-sync if already inside this same room
    if (meta.roomCode === code && room.players.has(meta.playerId)) {
      sendJson(conn, {
        type: 'room:joined',
        playerId: meta.playerId,
        room: serializeRoom(room),
        iceServers: getIceServers(),
      });
      return;
    }

    const joinClientUid = sanitizeClientUid(msg.clientUid, meta.playerId);
    if (room.bannedClientUids.has(joinClientUid) || room.bannedClientUids.has(meta.playerId)) {
      sendJson(conn, {
        type: 'room:error',
        message: 'تم حظرك من دخول هذه الغرفة بواسطة صاحب الغرفة.',
      });
      return;
    }

    if (room.players.size >= room.maxPlayers) {
      sendJson(conn, {
        type: 'room:error',
        message: `الغرفة مكتملة (${room.maxPlayers}/${room.maxPlayers} لاعبين).`,
      });
      return;
    }

    removePlayerFromCurrentRoom(conn);

    const slotIndex = findNextFreeSlot(room);
    const vehicleKind = defaultVehicleForMode(room.mode, msg.vehicleKind);
    const motoId = ALLOWED_MOTOS.has(String(msg.motoId)) ? String(msg.motoId) : 'vespa_lv1';
    const taxiLevel = Math.round(clampFinite(msg.taxiLevel, 1, 7, 1));
    const bikePaintHex =
      typeof msg.bikePaintHex === 'number' && Number.isFinite(msg.bikePaintHex)
        ? Math.max(0, Math.min(0xffffff, Math.round(msg.bikePaintHex)))
        : undefined;

    const player: ServerPlayer = {
      id: meta.playerId,
      clientUid: joinClientUid,
      name: sanitizePlayerName(msg.playerName),
      slotIndex,
      isHost: false,
      ready: false,
      vehicleKind,
      taxiLevel,
      motoId,
      bikePaintHex,
      micEnabled: Boolean(msg.micEnabled),
      speaking: false,
      finished: false,
      points: 0,
      earnings: 0,
      distanceM: 0,
      blockedIds: new Set<string>(),
      conn,
    };

    room.players.set(meta.playerId, player);
    meta.roomCode = code;

    sendJson(conn, {
      type: 'room:joined',
      playerId: meta.playerId,
      room: serializeRoom(room),
      iceServers: getIceServers(),
    });
    broadcastRoom(
      room,
      {
        type: 'peer:joined',
        playerId: meta.playerId,
      },
      meta.playerId,
    );
    broadcastRoomState(room);
    return;
  }

  if (type === 'room:leave') {
    removePlayerFromCurrentRoom(conn);
    sendJson(conn, { type: 'room:left' });
    return;
  }

  // All remaining events require an active room membership
  if (!meta.roomCode) return;
  const room = rooms.get(meta.roomCode);
  if (!room) {
    meta.roomCode = null;
    return;
  }
  const sender = room.players.get(meta.playerId);
  if (!sender) return;

  if (type === 'room:config') {
    if (room.hostId !== meta.playerId) {
      sendJson(conn, { type: 'room:error', message: 'فقط صاحب الغرفة يمكنه تعديل الإعدادات.' });
      return;
    }
    if (room.status === 'playing') return;

    // Rooms are strictly 2-player only
    room.maxPlayers = 2;
    if (ALLOWED_MODES.has(String(msg.mode))) {
      room.mode = msg.mode as 'taxi_classic' | 'superhero' | 'race';
      // Sync players' vehicles cleanly to the new mode
      for (const p of room.players.values()) {
        p.vehicleKind = defaultVehicleForMode(room.mode, p.vehicleKind);
      }
    }
    if (ALLOWED_DISTRICTS.has(String(msg.districtId))) {
      room.districtId = String(msg.districtId);
    }
    if (ALLOWED_TRACKS.has(String(msg.trackId))) {
      room.trackId = String(msg.trackId);
    }
    if (ALLOWED_ATMOSPHERES.has(String(msg.atmosphere))) {
      room.atmosphere = String(msg.atmosphere);
    }
    broadcastRoomState(room);
    return;
  }

  if (type === 'player:profile') {
    if (typeof msg.ready === 'boolean') {
      sender.ready = sender.id === room.hostId ? true : msg.ready;
    }
    if (typeof msg.micEnabled === 'boolean') {
      sender.micEnabled = msg.micEnabled;
      if (!sender.micEnabled) sender.speaking = false;
    }
    if (typeof msg.speaking === 'boolean') {
      sender.speaking = sender.micEnabled && msg.speaking;
    }
    if (typeof msg.playerName === 'string') {
      sender.name = sanitizePlayerName(msg.playerName);
    }
    if (ALLOWED_VEHICLES.has(String(msg.vehicleKind))) {
      sender.vehicleKind = defaultVehicleForMode(room.mode, msg.vehicleKind);
    }
    if (ALLOWED_MOTOS.has(String(msg.motoId))) {
      sender.motoId = String(msg.motoId);
    }
    if (typeof msg.taxiLevel === 'number') {
      sender.taxiLevel = Math.round(clampFinite(msg.taxiLevel, 1, 7, sender.taxiLevel));
    }
    if (typeof msg.bikePaintHex === 'number' && Number.isFinite(msg.bikePaintHex)) {
      sender.bikePaintHex = Math.max(0, Math.min(0xffffff, Math.round(msg.bikePaintHex)));
    }
    broadcastRoomState(room);
    return;
  }

  if (type === 'room:start') {
    if (room.hostId !== meta.playerId) {
      sendJson(conn, { type: 'room:error', message: 'فقط صاحب الغرفة يمكنه بدء الجولة.' });
      return;
    }
    if (room.players.size < 2) {
      sendJson(conn, {
        type: 'room:error',
        message: 'شارك كود الغرفة مع صاحبك أولاً — يجب وجود لاعبين على الأقل للبدء.',
      });
      return;
    }

    room.status = 'playing';
    room.matchSeq += 1;
    room.startedAt = now;
    room.lastActivityAt = now;

    for (const p of room.players.values()) {
      p.finished = false;
      p.finishRank = undefined;
      p.finishTimeSec = undefined;
      p.points = 0;
      p.earnings = 0;
      p.distanceM = 0;
      p.vehicleKind = defaultVehicleForMode(room.mode, p.vehicleKind);
    }

    const snapshot = serializeRoom(room);
    broadcastRoom(room, {
      type: 'match:started',
      room: snapshot,
    });
    return;
  }

  if (type === 'room:return_lobby') {
    if (room.hostId !== meta.playerId) return;
    room.status = 'lobby';
    room.startedAt = null;
    for (const p of room.players.values()) {
      p.finished = false;
      p.finishRank = undefined;
      p.finishTimeSec = undefined;
      p.ready = p.id === room.hostId;
    }
    broadcastRoomState(room);
    broadcastRoom(room, {
      type: 'room:lobby_returned',
      room: serializeRoom(room),
    });
    return;
  }

  if (type === 'player:state') {
    if (room.status !== 'playing') return;
    const z = clampFinite(msg.z, -200_000, 200_000, 0);
    const laneOffset = clampFinite(msg.laneOffset, -45, 45, 0);
    const speedKmh = clampFinite(msg.speedKmh, 0, 450, 0);
    const yaw = clampFinite(msg.yaw, -12, 12, 0);
    const travelDir: -1 | 1 = msg.travelDir === 1 ? 1 : -1;
    const points = Math.round(clampFinite(msg.points, 0, 10_000_000, sender.points));
    const earnings = Math.round(clampFinite(msg.earnings, 0, 10_000_000, sender.earnings));
    const distanceM = Math.round(clampFinite(msg.distanceM, 0, 10_000_000, sender.distanceM));
    const raceLap = Math.round(clampFinite(msg.raceLap, 1, 20, 1));

    sender.points = points;
    sender.earnings = earnings;
    sender.distanceM = distanceM;
    room.lastActivityAt = now;

    broadcastRoom(
      room,
      {
        type: 'peer:state',
        telemetry: {
          playerId: sender.id,
          z,
          laneOffset,
          speedKmh,
          yaw,
          travelDir,
          points,
          earnings,
          distanceM,
          raceLap,
          updatedAt: now,
        },
      },
      sender.id,
    );
    return;
  }

  if (type === 'player:finish') {
    if (room.status !== 'playing') return;
    if (!sender.finished) {
      sender.finished = true;
      const finishedCount = Array.from(room.players.values()).filter((p) => p.finished).length;
      sender.finishRank = finishedCount;
      sender.finishTimeSec =
        typeof msg.finishTimeSec === 'number' && Number.isFinite(msg.finishTimeSec)
          ? clampFinite(msg.finishTimeSec, 0, 7200, 0)
          : room.startedAt
            ? (now - room.startedAt) / 1000
            : 0;
      sender.points = Math.round(clampFinite(msg.points, 0, 10_000_000, sender.points));
      sender.earnings = Math.round(clampFinite(msg.earnings, 0, 10_000_000, sender.earnings));
      sender.distanceM = Math.round(clampFinite(msg.distanceM, 0, 10_000_000, sender.distanceM));
      broadcastRoomState(room);
    }
    return;
  }

  // Player Block / Unblock / Host Room Ban & Kick / Player Report
  if (type === 'player:block') {
    const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
    if (!targetId || targetId === sender.id) return;
    const target = room.players.get(targetId);
    if (!target) return;
    sender.blockedIds.add(target.id);
    sendJson(conn, {
      type: 'player:blocked',
      targetId: target.id,
      targetName: target.name,
      message: `تم حظر ${target.name} وكتم صوته لديك.`,
    });
    return;
  }

  if (type === 'player:unblock') {
    const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
    if (!targetId) return;
    sender.blockedIds.delete(targetId);
    sendJson(conn, {
      type: 'player:unblocked',
      targetId,
      message: 'تم إلغاء الحظر بنجاح.',
    });
    return;
  }

  if (type === 'room:ban') {
    if (room.hostId !== sender.id) {
      sendJson(conn, {
        type: 'room:error',
        message: 'فقط صاحب الغرفة يمكنه طرد وحظر اللاعبين من الغرفة.',
      });
      return;
    }
    const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
    if (!targetId || targetId === sender.id) return;
    const target = room.players.get(targetId);
    if (!target) return;

    room.bannedClientUids.add(target.clientUid);
    room.bannedClientUids.add(target.id);
    room.players.delete(target.id);

    const targetMeta = clientMeta.get(target.conn);
    if (targetMeta) {
      targetMeta.roomCode = null;
    }

    sendJson(target.conn, {
      type: 'room:kicked',
      reason: 'تم حظرك وطردك من الغرفة بواسطة صاحب الغرفة.',
    });
    broadcastRoom(room, {
      type: 'peer:left',
      playerId: target.id,
    });
    broadcastRoomState(room);
    sendJson(conn, {
      type: 'room:ban_ack',
      targetId: target.id,
      targetName: target.name,
      message: `تم حظر وطرد ${target.name} من الغرفة نهائياً.`,
    });
    return;
  }

  if (type === 'player:report') {
    const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
    if (!targetId || targetId === sender.id) {
      sendJson(conn, { type: 'room:error', message: 'لا يمكن الإبلاغ عن نفسك.' });
      return;
    }
    const target = room.players.get(targetId);
    if (!target) {
      sendJson(conn, { type: 'room:error', message: 'اللاعب غير موجود في الغرفة حالياً.' });
      return;
    }

    const reason = typeof msg.reason === 'string' && ALLOWED_REPORT_REASONS.has(msg.reason)
      ? msg.reason
      : null;
    if (!reason) {
      sendJson(conn, { type: 'room:error', message: 'يرجى اختيار سبب صحيح للإبلاغ.' });
      return;
    }

    const pairKey = `${sender.id}:${target.id}`;
    if (room.reportedPairs.has(pairKey)) {
      sendJson(conn, {
        type: 'room:error',
        message: 'لقد قمت بالإبلاغ عن هذا اللاعب مسبقاً في هذه الغرفة.',
      });
      return;
    }

    const details = sanitizeReportDetails(msg.details);
    const reportId = `RPT-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
    room.reportedPairs.add(pairKey);

    playerReports.push({
      reportId,
      createdAt: now,
      roomCode: room.code,
      reporterId: sender.id,
      reporterName: sender.name,
      targetId: target.id,
      targetName: target.name,
      reason,
      details,
    });
    if (playerReports.length > MAX_STORED_REPORTS) {
      playerReports.splice(0, playerReports.length - MAX_STORED_REPORTS);
    }

    const alsoBlock = Boolean(msg.alsoBlock);
    const alsoBan = Boolean(msg.alsoBan) && room.hostId === sender.id;
    if (alsoBlock) {
      sender.blockedIds.add(target.id);
    }

    if (alsoBan) {
      room.bannedClientUids.add(target.clientUid);
      room.bannedClientUids.add(target.id);
      room.players.delete(target.id);
      const targetMeta = clientMeta.get(target.conn);
      if (targetMeta) targetMeta.roomCode = null;
      sendJson(target.conn, {
        type: 'room:kicked',
        reason: 'تم الإبلاغ عنك وحظرك من الغرفة بواسطة صاحب الغرفة.',
      });
      broadcastRoom(room, {
        type: 'peer:left',
        playerId: target.id,
      });
      broadcastRoomState(room);
    }

    sendJson(conn, {
      type: 'report:ack',
      reportId,
      targetId: target.id,
      targetName: target.name,
      blocked: alsoBlock,
      banned: alsoBan,
      message: alsoBan
        ? `تم تسجيل البلاغ (${reportId}) وحظر ${target.name} وطرده من الغرفة.`
        : alsoBlock
          ? `تم تسجيل البلاغ (${reportId}) وحظر صوت ${target.name} لديك.`
          : `تم إرسال البلاغ بنجاح (${reportId}) ضد ${target.name}.`,
    });
    return;
  }

  // Strict same-room WebRTC voice chat signaling relay
  if (type === 'rtc:offer' || type === 'rtc:answer' || type === 'rtc:ice') {
    const targetId = typeof msg.targetId === 'string' ? msg.targetId : '';
    if (!targetId || targetId === sender.id) return;
    const target = room.players.get(targetId);
    if (!target) return; // Strictly refuse cross-room signaling
    if (target.blockedIds.has(sender.id) || sender.blockedIds.has(target.id)) return;

    if (type === 'rtc:offer' || type === 'rtc:answer') {
      const sdp = msg.sdp as Record<string, unknown> | undefined;
      if (
        !sdp ||
        typeof sdp !== 'object' ||
        typeof sdp.type !== 'string' ||
        typeof sdp.sdp !== 'string' ||
        sdp.sdp.length > 32_768
      ) {
        return;
      }
      sendJson(target.conn, {
        type,
        fromId: sender.id,
        sdp: {
          type: sdp.type,
          sdp: sdp.sdp,
        },
      });
      return;
    }

    if (type === 'rtc:ice') {
      const candidate = msg.candidate as Record<string, unknown> | undefined;
      if (
        !candidate ||
        typeof candidate !== 'object' ||
        typeof candidate.candidate !== 'string' ||
        candidate.candidate.length > 4096
      ) {
        return;
      }
      sendJson(target.conn, {
        type: 'rtc:ice',
        fromId: sender.id,
        candidate: {
          candidate: candidate.candidate,
          sdpMid: typeof candidate.sdpMid === 'string' ? candidate.sdpMid.slice(0, 64) : null,
          sdpMLineIndex:
            typeof candidate.sdpMLineIndex === 'number' && Number.isFinite(candidate.sdpMLineIndex)
              ? Math.max(0, Math.min(32, Math.round(candidate.sdpMLineIndex)))
              : null,
        },
      });
    }
  }
}

function flushHttpSessionPoll(session: HttpClientSession): void {
  if (!session.pendingPoll) return;
  const { res, timer } = session.pendingPoll;
  session.pendingPoll = null;
  clearTimeout(timer);
  const events = session.queue.splice(0, session.queue.length);
  if (!res.headersSent) {
    res.json({ ok: true, events });
  }
}

function enqueueHttpSessionEvent(session: HttpClientSession, payload: Record<string, unknown>): void {
  if (session.closed) return;
  // Coalesce consecutive peer:state telemetry for the same player so slow links stay fresh
  if (payload.type === 'peer:state' && payload.telemetry && typeof payload.telemetry === 'object') {
    const pid = (payload.telemetry as Record<string, unknown>).playerId;
    if (typeof pid === 'string') {
      const existingIdx = session.queue.findIndex(
        (ev) =>
          ev.type === 'peer:state' &&
          ev.telemetry &&
          typeof ev.telemetry === 'object' &&
          (ev.telemetry as Record<string, unknown>).playerId === pid,
      );
      if (existingIdx >= 0) {
        session.queue[existingIdx] = payload;
        if (session.pendingPoll) flushHttpSessionPoll(session);
        return;
      }
    }
  }

  session.queue.push(payload);
  if (session.queue.length > MAX_HTTP_QUEUE_LEN) {
    session.queue.splice(0, session.queue.length - MAX_HTTP_QUEUE_LEN);
  }
  if (session.pendingPoll) {
    flushHttpSessionPoll(session);
  }
}

function closeHttpSession(sessionId: string): void {
  const session = httpSessions.get(sessionId);
  if (!session) return;
  session.closed = true;
  httpSessions.delete(sessionId);
  if (session.pendingPoll) {
    const { res, timer } = session.pendingPoll;
    session.pendingPoll = null;
    clearTimeout(timer);
    if (!res.headersSent) {
      res.status(200).json({ ok: true, events: session.queue.splice(0) });
    }
  }
  removePlayerFromCurrentRoom(session.conn);
}

function createWsConnection(ws: WebSocket): ClientConnection {
  return {
    kind: 'ws',
    isOpen: () => ws.readyState === WebSocket.OPEN,
    sendJson: (payload) => {
      if (ws.readyState !== WebSocket.OPEN) return;
      try {
        ws.send(JSON.stringify(payload));
      } catch {
        // Ignore closed socket races
      }
    },
    terminate: () => {
      try {
        ws.terminate();
      } catch {
        // Ignore
      }
    },
  };
}

function createHttpSession(): HttpClientSession {
  const sessionId = crypto.randomBytes(16).toString('hex');
  const playerId = crypto.randomBytes(6).toString('hex');
  const session: HttpClientSession = {
    sessionId,
    playerId,
    conn: {
      kind: 'http',
      isOpen: () => !session.closed,
      sendJson: (payload) => enqueueHttpSessionEvent(session, payload),
      terminate: () => closeHttpSession(sessionId),
    },
    queue: [],
    pendingPoll: null,
    lastSeenAt: Date.now(),
    closed: false,
  };
  clientMeta.set(session.conn, {
    playerId,
    roomCode: null,
    alive: true,
    msgCount: 0,
    windowStart: Date.now(),
  });
  httpSessions.set(sessionId, session);
  return session;
}

function cleanupStaleHttpSessions(): void {
  const now = Date.now();
  for (const [sid, session] of httpSessions.entries()) {
    if (now - session.lastSeenAt > HTTP_SESSION_TTL_MS) {
      closeHttpSession(sid);
    }
  }
}

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));
  app.use(express.text({ type: 'text/plain', limit: '8kb' }));

  app.get('/api/health', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      ok: true,
      activeRooms: rooms.size,
      timestamp: Date.now(),
    });
  });

  // Real-time HTTP long-poll transport fallback (works behind iframe/HTTP2/proxy setups where WS upgrades fail)
  app.post('/api/mp/connect', (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    cleanupStaleHttpSessions();
    if (httpSessions.size >= MAX_HTTP_SESSIONS) {
      res.status(503).json({ ok: false, message: 'الخادم مزدحم حالياً، حاول بعد لحظات.' });
      return;
    }
    const session = createHttpSession();
    res.json({
      ok: true,
      sessionId: session.sessionId,
      playerId: session.playerId,
    });
  });

  app.post('/api/mp/send', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    const body = req.body as Record<string, unknown> | undefined;
    const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
    if (!/^[a-f0-9]{32}$/.test(sessionId)) {
      res.status(400).json({ ok: false, error: 'invalid_session' });
      return;
    }
    const session = httpSessions.get(sessionId);
    if (!session || session.closed) {
      res.status(404).json({ ok: false, error: 'session_expired' });
      return;
    }
    session.lastSeenAt = Date.now();

    const batch: unknown[] = Array.isArray(body?.messages)
      ? body.messages.slice(0, 15)
      : body?.message && typeof body.message === 'object'
        ? [body.message]
        : [];

    for (const item of batch) {
      if (item && typeof item === 'object' && !Array.isArray(item)) {
        const raw = JSON.stringify(item);
        if (raw.length <= MAX_WS_PAYLOAD_BYTES) {
          handleMessage(session.conn, raw);
        }
      }
    }

    const events = session.queue.splice(0, session.queue.length);
    res.json({ ok: true, events });
  });

  app.get('/api/mp/poll', (req, res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
    res.setHeader('X-Accel-Buffering', 'no');
    const sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
    if (!/^[a-f0-9]{32}$/.test(sessionId)) {
      res.status(400).json({ ok: false, error: 'invalid_session' });
      return;
    }
    const session = httpSessions.get(sessionId);
    if (!session || session.closed) {
      res.status(404).json({ ok: false, error: 'session_expired' });
      return;
    }
    session.lastSeenAt = Date.now();

    if (session.queue.length > 0) {
      const events = session.queue.splice(0, session.queue.length);
      res.json({ ok: true, events });
      return;
    }

    // Replace any previous stale pending poll safely
    if (session.pendingPoll) {
      const prev = session.pendingPoll;
      session.pendingPoll = null;
      clearTimeout(prev.timer);
      if (!prev.res.headersSent) {
        prev.res.json({ ok: true, events: [] });
      }
    }

    const timer = setTimeout(() => {
      if (session.pendingPoll?.res === res) {
        session.pendingPoll = null;
      }
      if (!res.headersSent) {
        res.json({ ok: true, events: [] });
      }
    }, HTTP_POLL_TIMEOUT_MS);

    session.pendingPoll = { res, timer };

    req.on('close', () => {
      if (session.pendingPoll?.res === res) {
        clearTimeout(session.pendingPoll.timer);
        session.pendingPoll = null;
      }
    });
  });

  app.post('/api/mp/disconnect', (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    let sessionId = typeof req.query.sessionId === 'string' ? req.query.sessionId : '';
    if (!sessionId && req.body && typeof req.body === 'object') {
      const b = req.body as Record<string, unknown>;
      if (typeof b.sessionId === 'string') sessionId = b.sessionId;
    } else if (!sessionId && typeof req.body === 'string') {
      try {
        const parsed = JSON.parse(req.body) as Record<string, unknown>;
        if (typeof parsed.sessionId === 'string') sessionId = parsed.sessionId;
      } catch {
        // Ignore malformed beacon body
      }
    }
    if (/^[a-f0-9]{32}$/.test(sessionId)) {
      closeHttpSession(sessionId);
    }
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  const wsConnMap = new WeakMap<WebSocket, ClientConnection>();

  wss.on('connection', (ws: WebSocket) => {
    const playerId = crypto.randomBytes(6).toString('hex');
    const conn = createWsConnection(ws);
    wsConnMap.set(ws, conn);
    clientMeta.set(conn, {
      playerId,
      roomCode: null,
      alive: true,
      msgCount: 0,
      windowStart: Date.now(),
    });

    sendJson(conn, { type: 'connected', playerId });

    ws.on('pong', () => {
      const meta = clientMeta.get(conn);
      if (meta) meta.alive = true;
    });

    ws.on('message', (data) => {
      const text = typeof data === 'string' ? data : data.toString('utf8');
      if (text.length > MAX_WS_PAYLOAD_BYTES) return;
      handleMessage(conn, text);
    });

    ws.on('close', () => {
      removePlayerFromCurrentRoom(conn);
    });

    ws.on('error', () => {
      removePlayerFromCurrentRoom(conn);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const conn = wsConnMap.get(ws);
      if (!conn) continue;
      const meta = clientMeta.get(conn);
      if (!meta) continue;
      if (!meta.alive) {
        removePlayerFromCurrentRoom(conn);
        ws.terminate();
        continue;
      }
      meta.alive = false;
      try {
        ws.ping();
      } catch {
        // Ignore ping errors
      }
    }
    cleanupStaleHttpSessions();
    cleanupStaleRooms();
  }, HEARTBEAT_INTERVAL_MS);

  wss.on('close', () => {
    clearInterval(heartbeat);
  });

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (req, res, next) => {
        if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
          return next();
        }
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`Alexandria Taxi & Multiplayer Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
