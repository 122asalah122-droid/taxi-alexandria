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

const ROOM_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const MAX_ROOMS = 200;
const MAX_WS_PAYLOAD_BYTES = 64 * 1024;
const MAX_MESSAGES_PER_SEC = 75;
const HEARTBEAT_INTERVAL_MS = 25_000;
const ROOM_IDLE_TTL_MS = 60 * 60 * 1000;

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
  ws: WebSocket;
}

interface ServerRoom {
  code: string;
  hostId: string;
  maxPlayers: 2 | 4;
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

const rooms = new Map<string, ServerRoom>();
const clientMeta = new WeakMap<WebSocket, ClientMeta>();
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

function sanitizeRoomCode(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const normalized = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').trim();
  if (normalized.length < 4 || normalized.length > 8) return null;
  return normalized;
}

function clampFinite(raw: unknown, min: number, max: number, fallback: number): number {
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return fallback;
  return Math.max(min, Math.min(max, raw));
}

function generateRoomCode(): string {
  for (let attempt = 0; attempt < 32; attempt++) {
    const bytes = crypto.randomBytes(6);
    let code = '';
    for (let i = 0; i < 6; i++) {
      code += ROOM_CODE_ALPHABET[bytes[i] % ROOM_CODE_ALPHABET.length];
    }
    if (!rooms.has(code)) return code;
  }
  return crypto.randomBytes(3).toString('hex').toUpperCase();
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

function sendJson(ws: WebSocket, payload: Record<string, unknown>): void {
  if (ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore closed socket races
  }
}

function broadcastRoom(room: ServerRoom, payload: Record<string, unknown>, excludePlayerId?: string): void {
  const raw = JSON.stringify(payload);
  for (const player of room.players.values()) {
    if (excludePlayerId && player.id === excludePlayerId) continue;
    if (player.ws.readyState === WebSocket.OPEN) {
      try {
        player.ws.send(raw);
      } catch {
        // Ignore transient write errors
      }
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

function removePlayerFromCurrentRoom(ws: WebSocket): void {
  const meta = clientMeta.get(ws);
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

function handleMessage(ws: WebSocket, rawData: string): void {
  const meta = clientMeta.get(ws);
  if (!meta) return;

  // Per-socket sliding-window rate limiter
  const now = Date.now();
  if (now - meta.windowStart >= 1000) {
    meta.windowStart = now;
    meta.msgCount = 0;
  }
  meta.msgCount += 1;
  if (meta.msgCount > MAX_MESSAGES_PER_SEC) {
    sendJson(ws, { type: 'room:error', message: 'تم إرسال رسائل كثيرة جداً، انتظر لحظة.' });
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
    sendJson(ws, { type: 'pong', ts: now });
    return;
  }

  if (type === 'room:create') {
    removePlayerFromCurrentRoom(ws);
    cleanupStaleRooms();
    if (rooms.size >= MAX_ROOMS) {
      sendJson(ws, { type: 'room:error', message: 'الغرف ممتلئة حالياً، حاول بعد قليل.' });
      return;
    }

    const maxPlayers: 2 | 4 = msg.maxPlayers === 4 ? 4 : 2;
    const mode = ALLOWED_MODES.has(String(msg.mode))
      ? (msg.mode as 'taxi_classic' | 'superhero' | 'race')
      : 'taxi_classic';
    const districtId = ALLOWED_DISTRICTS.has(String(msg.districtId))
      ? String(msg.districtId)
      : 'corniche';
    const trackId = ALLOWED_TRACKS.has(String(msg.trackId))
      ? String(msg.trackId)
      : 'corniche_express';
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
      ws,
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

    sendJson(ws, {
      type: 'room:joined',
      playerId: meta.playerId,
      room: serializeRoom(room),
    });
    return;
  }

  if (type === 'room:join') {
    const code = sanitizeRoomCode(msg.code);
    if (!code) {
      sendJson(ws, { type: 'room:error', message: 'كود الغرفة غير صحيح. أدخل 4 إلى 8 أحرف أو أرقام.' });
      return;
    }

    const room = rooms.get(code);
    if (!room) {
      sendJson(ws, { type: 'room:error', message: 'الغرفة غير موجودة! تأكد من الكود أو أنشئ غرفة جديدة.' });
      return;
    }

    // Re-sync if already inside this same room
    if (meta.roomCode === code && room.players.has(meta.playerId)) {
      sendJson(ws, {
        type: 'room:joined',
        playerId: meta.playerId,
        room: serializeRoom(room),
      });
      return;
    }

    const joinClientUid = sanitizeClientUid(msg.clientUid, meta.playerId);
    if (room.bannedClientUids.has(joinClientUid) || room.bannedClientUids.has(meta.playerId)) {
      sendJson(ws, {
        type: 'room:error',
        message: 'تم حظرك من دخول هذه الغرفة بواسطة صاحب الغرفة.',
      });
      return;
    }

    if (room.players.size >= room.maxPlayers) {
      sendJson(ws, {
        type: 'room:error',
        message: `الغرفة مكتملة (${room.maxPlayers}/${room.maxPlayers} لاعبين).`,
      });
      return;
    }

    removePlayerFromCurrentRoom(ws);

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
      ws,
    };

    room.players.set(meta.playerId, player);
    meta.roomCode = code;

    sendJson(ws, {
      type: 'room:joined',
      playerId: meta.playerId,
      room: serializeRoom(room),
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
    removePlayerFromCurrentRoom(ws);
    sendJson(ws, { type: 'room:left' });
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
      sendJson(ws, { type: 'room:error', message: 'فقط صاحب الغرفة يمكنه تعديل الإعدادات.' });
      return;
    }
    if (room.status === 'playing') return;

    if (msg.maxPlayers === 2 || msg.maxPlayers === 4) {
      if (msg.maxPlayers >= room.players.size) {
        room.maxPlayers = msg.maxPlayers;
      }
    }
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
      sendJson(ws, { type: 'room:error', message: 'فقط صاحب الغرفة يمكنه بدء الجولة.' });
      return;
    }
    if (room.players.size < 2) {
      sendJson(ws, {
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
    sendJson(ws, {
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
    sendJson(ws, {
      type: 'player:unblocked',
      targetId,
      message: 'تم إلغاء الحظر بنجاح.',
    });
    return;
  }

  if (type === 'room:ban') {
    if (room.hostId !== sender.id) {
      sendJson(ws, {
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

    const targetMeta = clientMeta.get(target.ws);
    if (targetMeta) {
      targetMeta.roomCode = null;
    }

    sendJson(target.ws, {
      type: 'room:kicked',
      reason: 'تم حظرك وطردك من الغرفة بواسطة صاحب الغرفة.',
    });
    broadcastRoom(room, {
      type: 'peer:left',
      playerId: target.id,
    });
    broadcastRoomState(room);
    sendJson(ws, {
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
      sendJson(ws, { type: 'room:error', message: 'لا يمكن الإبلاغ عن نفسك.' });
      return;
    }
    const target = room.players.get(targetId);
    if (!target) {
      sendJson(ws, { type: 'room:error', message: 'اللاعب غير موجود في الغرفة حالياً.' });
      return;
    }

    const reason = typeof msg.reason === 'string' && ALLOWED_REPORT_REASONS.has(msg.reason)
      ? msg.reason
      : null;
    if (!reason) {
      sendJson(ws, { type: 'room:error', message: 'يرجى اختيار سبب صحيح للإبلاغ.' });
      return;
    }

    const pairKey = `${sender.id}:${target.id}`;
    if (room.reportedPairs.has(pairKey)) {
      sendJson(ws, {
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
      const targetMeta = clientMeta.get(target.ws);
      if (targetMeta) targetMeta.roomCode = null;
      sendJson(target.ws, {
        type: 'room:kicked',
        reason: 'تم الإبلاغ عنك وحظرك من الغرفة بواسطة صاحب الغرفة.',
      });
      broadcastRoom(room, {
        type: 'peer:left',
        playerId: target.id,
      });
      broadcastRoomState(room);
    }

    sendJson(ws, {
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
      sendJson(target.ws, {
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
      sendJson(target.ws, {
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

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      activeRooms: rooms.size,
      timestamp: Date.now(),
    });
  });

  const httpServer = http.createServer(app);

  const wss = new WebSocketServer({
    server: httpServer,
    path: '/ws',
    maxPayload: MAX_WS_PAYLOAD_BYTES,
  });

  wss.on('connection', (ws: WebSocket) => {
    const playerId = crypto.randomBytes(6).toString('hex');
    clientMeta.set(ws, {
      playerId,
      roomCode: null,
      alive: true,
      msgCount: 0,
      windowStart: Date.now(),
    });

    sendJson(ws, { type: 'connected', playerId });

    ws.on('pong', () => {
      const meta = clientMeta.get(ws);
      if (meta) meta.alive = true;
    });

    ws.on('message', (data) => {
      const text = typeof data === 'string' ? data : data.toString('utf8');
      if (text.length > MAX_WS_PAYLOAD_BYTES) return;
      handleMessage(ws, text);
    });

    ws.on('close', () => {
      removePlayerFromCurrentRoom(ws);
    });

    ws.on('error', () => {
      removePlayerFromCurrentRoom(ws);
    });
  });

  const heartbeat = setInterval(() => {
    for (const ws of wss.clients) {
      const meta = clientMeta.get(ws);
      if (!meta) continue;
      if (!meta.alive) {
        removePlayerFromCurrentRoom(ws);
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
