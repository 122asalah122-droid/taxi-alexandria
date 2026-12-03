import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';

type MpMode = 'taxi_classic' | 'superhero' | 'race';
type RoomStatus = 'lobby' | 'playing' | 'finished';

const ALLOWED_MODES = new Set<MpMode>(['taxi_classic', 'superhero', 'race']);
const ALLOWED_REPORT_REASONS = new Set([
  'voice_abuse',
  'cheating',
  'harassment',
  'inappropriate_name',
]);
const ALLOWED_BADGES = new Set([
  '👑',
  '🚕',
  '🏍️',
  '⚡',
  '🦁',
  '🔥',
  '🏆',
  '🌊',
  '🏁',
  '⭐',
  '🛡️',
  '🎯',
]);

interface ServerPlayer {
  id: string;
  nickname: string;
  badge: string;
  vehicleKind: string;
  ready: boolean;
  connected: boolean;
  micEnabled: boolean;
  earnings: number;
  tripsCompleted: number;
  points: number;
  distanceM: number;
  finishedRace: boolean;
  finishTimeSec: number | null;
  ws: WebSocket | null;
  lastSeen: number;
}

interface ServerRoom {
  code: string;
  mode: MpMode;
  districtId: string;
  raceTrackId: string;
  durationSec: number;
  wagerEgp: number;
  status: RoomStatus;
  hostId: string;
  matchId: string | null;
  startedAt: number | null;
  endsAt: number | null;
  winnerId: string | null;
  loserId: string | null;
  forfeited: boolean;
  isDraw: boolean;
  finishReason: string | null;
  players: Map<string, ServerPlayer>;
  createdAt: number;
}

interface ModerationReport {
  id: string;
  roomCode: string;
  reporterId: string;
  reporterName: string;
  targetId: string;
  targetName: string;
  reason: string;
  note: string;
  createdAt: string;
}

interface MatchObligation {
  matchId: string;
  debtorId: string;
  debtorName: string;
  debtorBadge: string;
  creditorId: string;
  creditorName: string;
  creditorBadge: string;
  totalWagerEgp: number;
  remainingEgp: number;
  reason: string;
  createdAt: string;
  debtNoticeDelivered: boolean;
}

interface ServerPayoutEvent {
  id: string;
  matchId: string;
  fromPlayerId: string;
  fromPlayerName: string;
  fromPlayerBadge: string;
  amount: number;
  remainingAfter: number;
  reason: string;
  createdAt: string;
}

const rooms = new Map<string, ServerRoom>();
const reports: ModerationReport[] = [];
const reportRateMap = new Map<string, number[]>();
const playerSockets = new Map<string, WebSocket>();
const matchObligations = new Map<string, MatchObligation>();
const pendingPayoutsByCreditor = new Map<string, ServerPayoutEvent[]>();
const wagerRepayRateMap = new Map<string, number[]>();

function sanitizeText(raw: unknown, maxLen: number, fallback = ''): string {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw
    .replace(/[<>&"'`]/g, '')
    .replace(/[\u0000-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

function sanitizeBadge(raw: unknown): string {
  if (typeof raw === 'string' && ALLOWED_BADGES.has(raw)) return raw;
  return '👑';
}

function sanitizeCode(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  return raw.replace(/\D/g, '').slice(0, 4);
}

function generateFourDigitCode(): string {
  for (let attempt = 0; attempt < 250; attempt++) {
    const num = crypto.randomInt(1000, 10000);
    const code = String(num);
    if (!rooms.has(code)) return code;
  }
  for (let n = 1000; n <= 9999; n++) {
    const code = String(n);
    if (!rooms.has(code)) return code;
  }
  return String(crypto.randomInt(1000, 10000));
}

function serializeRoom(room: ServerRoom) {
  const now = Date.now();
  const timeLeftSec =
    room.status === 'playing' && room.endsAt
      ? Math.max(0, Math.ceil((room.endsAt - now) / 1000))
      : room.durationSec;

  return {
    code: room.code,
    mode: room.mode,
    districtId: room.districtId,
    raceTrackId: room.raceTrackId,
    durationSec: room.durationSec,
    wagerEgp: room.wagerEgp,
    maxPlayers: 2 as const,
    status: room.status,
    hostId: room.hostId,
    matchId: room.matchId,
    startedAt: room.startedAt,
    endsAt: room.endsAt,
    timeLeftSec,
    winnerId: room.winnerId,
    loserId: room.loserId,
    forfeited: room.forfeited,
    isDraw: room.isDraw,
    finishReason: room.finishReason,
    players: Array.from(room.players.values()).map((p) => ({
      id: p.id,
      nickname: p.nickname,
      badge: p.badge,
      vehicleKind: p.vehicleKind,
      isHost: p.id === room.hostId,
      ready: p.ready,
      connected: p.connected,
      micEnabled: p.micEnabled,
      earnings: p.earnings,
      tripsCompleted: p.tripsCompleted,
      points: p.points,
      distanceM: Math.round(p.distanceM),
      finishedRace: p.finishedRace,
      finishTimeSec: p.finishTimeSec,
    })),
  };
}

function sendJson(ws: WebSocket | null, payload: Record<string, unknown>) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  try {
    ws.send(JSON.stringify(payload));
  } catch {
    // Ignore transient socket write failures
  }
}

function broadcastRoomState(room: ServerRoom) {
  const snapshot = serializeRoom(room);
  for (const player of room.players.values()) {
    sendJson(player.ws, { type: 'room:state', room: snapshot });
  }
}

function deliverPayoutToCreditor(creditorId: string, payout: ServerPayoutEvent) {
  const sock = playerSockets.get(creditorId) ?? null;
  if (sock && sock.readyState === WebSocket.OPEN) {
    sendJson(sock, { type: 'wager:payout', payout });
    return;
  }
  const queue = pendingPayoutsByCreditor.get(creditorId) ?? [];
  queue.push(payout);
  if (queue.length > 50) queue.splice(0, queue.length - 50);
  pendingPayoutsByCreditor.set(creditorId, queue);
}

function flushAccountSyncToSocket(playerId: string, ws: WebSocket) {
  const queuedPayouts = pendingPayoutsByCreditor.get(playerId);
  if (queuedPayouts && queuedPayouts.length > 0) {
    pendingPayoutsByCreditor.delete(playerId);
    for (const payout of queuedPayouts) {
      sendJson(ws, { type: 'wager:payout', payout });
    }
  }
  for (const ob of matchObligations.values()) {
    if (ob.debtorId === playerId && !ob.debtNoticeDelivered && ob.remainingEgp > 0) {
      ob.debtNoticeDelivered = true;
      sendJson(ws, {
        type: 'wager:debt_notice',
        debt: {
          matchId: ob.matchId,
          creditorId: ob.creditorId,
          creditorName: ob.creditorName,
          creditorBadge: ob.creditorBadge,
          remainingEgp: ob.remainingEgp,
          totalWagerEgp: ob.totalWagerEgp,
          createdAt: ob.createdAt,
        },
        reason: ob.reason,
      });
    }
  }
}

function startMatchForRoom(room: ServerRoom) {
  if (room.players.size < 2) return;
  const now = Date.now();
  room.status = 'playing';
  room.matchId = crypto.randomUUID();
  room.startedAt = now;
  room.endsAt = now + room.durationSec * 1000;
  room.winnerId = null;
  room.loserId = null;
  room.forfeited = false;
  room.isDraw = false;
  room.finishReason = null;
  for (const p of room.players.values()) {
    p.earnings = 0;
    p.tripsCompleted = 0;
    p.points = 0;
    p.distanceM = 0;
    p.finishedRace = false;
    p.finishTimeSec = null;
  }
  const snapshot = serializeRoom(room);
  for (const p of room.players.values()) {
    sendJson(p.ws, { type: 'match:start', room: snapshot });
  }
}

function concludeMatch(
  room: ServerRoom,
  reason: string,
  forcedWinnerId?: string | null,
  forfeited = false,
) {
  if (room.status !== 'playing') return;
  room.status = 'finished';
  room.finishReason = reason;
  room.forfeited = forfeited;
  if (!room.matchId) {
    room.matchId = crypto.randomUUID();
  }

  const list = Array.from(room.players.values());
  if (forcedWinnerId) {
    room.winnerId = forcedWinnerId;
    room.isDraw = false;
  } else if (list.length === 2) {
    const [a, b] = list;
    if (room.mode === 'race') {
      if (a.finishedRace && !b.finishedRace) {
        room.winnerId = a.id;
        room.isDraw = false;
      } else if (b.finishedRace && !a.finishedRace) {
        room.winnerId = b.id;
        room.isDraw = false;
      } else if (a.finishedRace && b.finishedRace) {
        const ta = a.finishTimeSec ?? Number.MAX_SAFE_INTEGER;
        const tb = b.finishTimeSec ?? Number.MAX_SAFE_INTEGER;
        if (Math.abs(ta - tb) < 0.05) {
          room.winnerId = null;
          room.isDraw = true;
        } else {
          room.winnerId = ta < tb ? a.id : b.id;
          room.isDraw = false;
        }
      } else if (Math.abs(a.distanceM - b.distanceM) > 3) {
        room.winnerId = a.distanceM > b.distanceM ? a.id : b.id;
        room.isDraw = false;
      } else {
        room.winnerId = null;
        room.isDraw = true;
      }
    } else {
      // Taxi & بطل الإسكندرية: highest passenger revenue (earnings), tiebreak tripsCompleted, then points/distance
      if (a.earnings !== b.earnings) {
        room.winnerId = a.earnings > b.earnings ? a.id : b.id;
        room.isDraw = false;
      } else if (a.tripsCompleted !== b.tripsCompleted) {
        room.winnerId = a.tripsCompleted > b.tripsCompleted ? a.id : b.id;
        room.isDraw = false;
      } else if (a.points !== b.points) {
        room.winnerId = a.points > b.points ? a.id : b.id;
        room.isDraw = false;
      } else {
        room.winnerId = null;
        room.isDraw = true;
      }
    }
  } else if (list.length === 1) {
    room.winnerId = list[0].id;
    room.isDraw = false;
  } else {
    room.winnerId = null;
    room.isDraw = true;
  }

  const winner = room.winnerId ? room.players.get(room.winnerId) ?? null : null;
  const loser =
    !room.isDraw && room.winnerId
      ? list.find((p) => p.id !== room.winnerId) ?? null
      : null;
  room.loserId = loser?.id ?? null;

  // Record authoritative 200 EGP wager obligation from loser -> winner
  if (winner && loser && room.matchId && !matchObligations.has(room.matchId)) {
    const loserConnected = Boolean(loser.ws && loser.ws.readyState === WebSocket.OPEN);
    matchObligations.set(room.matchId, {
      matchId: room.matchId,
      debtorId: loser.id,
      debtorName: loser.nickname,
      debtorBadge: loser.badge,
      creditorId: winner.id,
      creditorName: winner.nickname,
      creditorBadge: winner.badge,
      totalWagerEgp: room.wagerEgp,
      remainingEgp: room.wagerEgp,
      reason,
      createdAt: new Date().toISOString(),
      // If loser already closed/disconnected, keep false so they get charged upon reconnect!
      debtNoticeDelivered: loserConnected && !forfeited,
    });
  }

  const snapshot = serializeRoom(room);
  for (const player of room.players.values()) {
    sendJson(player.ws, {
      type: 'match:finished',
      room: snapshot,
      wagerEgp: room.wagerEgp,
    });
  }
}

async function buildIceServersResponse() {
  const rawHostInput = (process.env.METERED_TURN_HOST ?? 'standard.relay.metered.ca')
    .trim()
    .replace(/^(https?:\/\/|turns?:|stun:)/i, '')
    .replace(/\/.*$/, '')
    .replace(/:\d+$/, '');
  const turnHost = /^[a-zA-Z0-9.-]{3,128}$/.test(rawHostInput)
    ? rawHostInput
    : 'standard.relay.metered.ca';

  const stunServers: Array<{ urls: string; username?: string; credential?: string }> = [
    { urls: 'stun:stun.relay.metered.ca:80' },
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
  ];

  // Option A: Dynamic Metered TURN API key using METERED_APP_NAME + METERED_API_KEY
  const meteredApiKey = (process.env.METERED_API_KEY ?? '').trim();
  const meteredAppName = (process.env.METERED_APP_NAME ?? '').trim();
  if (meteredApiKey && /^[a-zA-Z0-9_-]{2,64}$/.test(meteredAppName)) {
    try {
      const endpoint = `https://${meteredAppName}.metered.live/api/v1/turn/credentials?apiKey=${encodeURIComponent(meteredApiKey)}`;
      const resp = await fetch(endpoint, { signal: AbortSignal.timeout(4500) });
      if (resp.ok) {
        const dynamicList = (await resp.json()) as Array<{
          urls: string | string[];
          username?: string;
          credential?: string;
        }>;
        if (Array.isArray(dynamicList) && dynamicList.length > 0) {
          return {
            iceServers: dynamicList,
            turnConfigured: true,
            appName: meteredAppName,
          };
        }
      }
    } catch {
      // Fall through to static env TURN or STUN
    }
  }

  // Option B: Static Metered TURN credentials from server environment variables
  const turnUser = (process.env.METERED_TURN_USERNAME ?? '').trim();
  const turnPass = (process.env.METERED_TURN_PASSWORD ?? '').trim();

  if (turnUser && turnPass) {
    return {
      turnConfigured: true,
      appName: meteredAppName || undefined,
      iceServers: [
        ...stunServers,
        { urls: `turn:${turnHost}:80`, username: turnUser, credential: turnPass },
        { urls: `turn:${turnHost}:80?transport=tcp`, username: turnUser, credential: turnPass },
        { urls: `turn:${turnHost}:443`, username: turnUser, credential: turnPass },
        { urls: `turns:${turnHost}:443?transport=tcp`, username: turnUser, credential: turnPass },
      ],
    };
  }

  return {
    iceServers: stunServers,
    turnConfigured: false,
    appName: meteredAppName || undefined,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use((req, res, next) => {
    res.setHeader('Permissions-Policy', 'microphone=(self), autoplay=(self), fullscreen=(self)');
    if (req.path.startsWith('/api/')) {
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
      if (req.method === 'OPTIONS') {
        res.status(204).end();
        return;
      }
    }
    next();
  });
  app.use(express.json({ limit: '32kb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, activeRooms: rooms.size, ts: Date.now() });
  });

  app.get('/api/appcreator24/config', (req, res) => {
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol || 'https';
    const host = req.get('host') || 'localhost:3000';
    const baseUrl = (process.env.APP_URL || `${proto}://${host}`).replace(/\/$/, '');
    res.setHeader('Cache-Control', 'no-store');
    res.json({
      platform: 'appcreator24',
      appName: 'تكس الإسكندرية — تاكسي الكورنيش',
      webSectionUrl: `${baseUrl}/?platform=appcreator24`,
      admob: {
        appId: 'ca-app-pub-2226579682603861~7973735969',
        bannerUnitId: 'ca-app-pub-2226579682603861/6180928955',
        interstitialUnitId: 'ca-app-pub-2226579682603861/5593104307',
        rewardedUnitId: 'ca-app-pub-2226579682603861/1142723402',
      },
      recommendedWebSectionSettings: {
        enableJavaScript: true,
        openLinksInsideApp: true,
        showTitleBar: false,
        allowAudioAndMicrophone: true,
        allowStorageAndCache: true,
        fullscreen: true,
      },
    });
  });

  app.get('/api/mp/ice-servers', async (_req, res) => {
    const data = await buildIceServersResponse();
    res.setHeader('Cache-Control', 'no-store');
    res.json(data);
  });

  app.post('/api/mp/report', (req, res) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const recent = (reportRateMap.get(ip) ?? []).filter((ts) => now - ts < 60_000);
    if (recent.length >= 6) {
      res.status(429).json({ ok: false, error: 'تم إرسال عدة بلاغات مؤخراً، يرجى المحاولة بعد دقيقة.' });
      return;
    }

    const body = (req.body ?? {}) as Record<string, unknown>;
    const reason = typeof body.reason === 'string' && ALLOWED_REPORT_REASONS.has(body.reason)
      ? body.reason
      : 'harassment';
    const roomCode = sanitizeCode(body.roomCode);
    const reporterId = sanitizeText(body.reporterId, 64, 'anonymous');
    const reporterName = sanitizeText(body.reporterName, 24, 'لاعب');
    const targetId = sanitizeText(body.targetId, 64, 'unknown');
    const targetName = sanitizeText(body.targetName, 24, 'لاعب');
    const note = sanitizeText(body.note, 200, '');

    recent.push(now);
    reportRateMap.set(ip, recent);

    const entry: ModerationReport = {
      id: crypto.randomUUID(),
      roomCode,
      reporterId,
      reporterName,
      targetId,
      targetName,
      reason,
      note,
      createdAt: new Date(now).toISOString(),
    };
    reports.push(entry);
    if (reports.length > 500) {
      reports.splice(0, reports.length - 500);
    }

    res.json({ ok: true, reportId: entry.id });
  });

  app.post('/api/mp/wager-repay', (req, res) => {
    const ip = req.ip || 'unknown';
    const now = Date.now();
    const recent = (wagerRepayRateMap.get(ip) ?? []).filter((ts) => now - ts < 60_000);
    if (recent.length >= 60) {
      res.status(429).json({ ok: false, error: 'Too many requests' });
      return;
    }
    recent.push(now);
    wagerRepayRateMap.set(ip, recent);

    const body = (req.body ?? {}) as Record<string, unknown>;
    const matchId = sanitizeText(body.matchId, 64, '');
    const debtorId = sanitizeText(body.debtorId, 64, '');
    const debtorName = sanitizeText(body.debtorName, 24, 'المنافس');
    const debtorBadge = sanitizeBadge(body.debtorBadge);
    const creditorId = sanitizeText(body.creditorId, 64, '');
    const reason = sanitizeText(body.reason, 80, 'إيراد المسابقة');
    const rawAmount = Math.round(Number(body.amount) || 0);

    if (!matchId || !debtorId || !creditorId || debtorId === creditorId || rawAmount <= 0) {
      res.status(400).json({ ok: false, error: 'Invalid repayment payload' });
      return;
    }

    let ob = matchObligations.get(matchId);
    if (!ob) {
      // Allow deferred repayment even if server restarted since match ended (capped at 200 EGP)
      ob = {
        matchId,
        debtorId,
        debtorName,
        debtorBadge,
        creditorId,
        creditorName: 'الفائز',
        creditorBadge: '🏆',
        totalWagerEgp: 200,
        remainingEgp: 200,
        reason,
        createdAt: new Date(now).toISOString(),
        debtNoticeDelivered: true,
      };
      matchObligations.set(matchId, ob);
    }

    if (ob.debtorId !== debtorId || ob.creditorId !== creditorId) {
      res.status(403).json({ ok: false, error: 'Mismatched match participants' });
      return;
    }

    const applied = Math.min(ob.remainingEgp, Math.min(200, rawAmount));
    if (applied <= 0) {
      res.json({ ok: true, applied: 0, remainingAfter: 0 });
      return;
    }

    ob.remainingEgp = Math.max(0, ob.remainingEgp - applied);
    ob.debtNoticeDelivered = true;

    const payout: ServerPayoutEvent = {
      id: crypto.randomUUID(),
      matchId,
      fromPlayerId: debtorId,
      fromPlayerName: debtorName,
      fromPlayerBadge: debtorBadge,
      amount: applied,
      remainingAfter: ob.remainingEgp,
      reason: reason || ob.reason,
      createdAt: new Date(now).toISOString(),
    };
    deliverPayoutToCreditor(creditorId, payout);

    res.json({ ok: true, applied, remainingAfter: ob.remainingEgp });
  });

  app.get('/api/mp/account-sync', (req, res) => {
    const playerId = sanitizeText(req.query.playerId, 64, '');
    if (!playerId) {
      res.json({ ok: true, payouts: [], debts: [] });
      return;
    }
    const payouts = pendingPayoutsByCreditor.get(playerId) ?? [];
    if (payouts.length > 0) {
      pendingPayoutsByCreditor.delete(playerId);
    }
    const debts: Array<{
      matchId: string;
      creditorId: string;
      creditorName: string;
      creditorBadge: string;
      remainingEgp: number;
      totalWagerEgp: number;
      createdAt: string;
      reason: string;
    }> = [];
    for (const ob of matchObligations.values()) {
      if (ob.debtorId === playerId && !ob.debtNoticeDelivered && ob.remainingEgp > 0) {
        ob.debtNoticeDelivered = true;
        debts.push({
          matchId: ob.matchId,
          creditorId: ob.creditorId,
          creditorName: ob.creditorName,
          creditorBadge: ob.creditorBadge,
          remainingEgp: ob.remainingEgp,
          totalWagerEgp: ob.totalWagerEgp,
          createdAt: ob.createdAt,
          reason: ob.reason,
        });
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.json({ ok: true, payouts, debts });
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({
    server,
    path: '/ws',
    maxPayload: 32 * 1024,
  });

  wss.on('connection', (ws: WebSocket) => {
    let attachedRoomCode: string | null = null;
    let attachedPlayerId: string | null = null;
    let knownPlayerId: string | null = null;

    const bindPlayerSocket = (pid: string) => {
      knownPlayerId = pid;
      playerSockets.set(pid, ws);
      flushAccountSyncToSocket(pid, ws);
    };

    const detachFromRoom = (intentionalLeave: boolean) => {
      if (!attachedRoomCode || !attachedPlayerId) return;
      const room = rooms.get(attachedRoomCode);
      const pid = attachedPlayerId;
      attachedRoomCode = null;
      attachedPlayerId = null;
      if (!room) return;

      const player = room.players.get(pid);
      if (!player) return;

      if (room.status === 'playing' && room.players.size === 2) {
        const opponent = Array.from(room.players.values()).find((p) => p.id !== pid);
        if (opponent) {
          // Withdraw OR disconnect immediately closes the match for the other player and awards them the win!
          concludeMatch(room, `انسحب ${player.nickname} من التحدي`, opponent.id, true);
        }
      }

      if (intentionalLeave || room.status !== 'playing') {
        room.players.delete(pid);
        if (room.players.size === 0) {
          rooms.delete(room.code);
          return;
        }
        if (room.hostId === pid) {
          const nextHost = room.players.values().next().value as ServerPlayer | undefined;
          if (nextHost) room.hostId = nextHost.id;
        }
        broadcastRoomState(room);
      } else {
        player.connected = false;
        player.ws = null;
        player.micEnabled = false;
        broadcastRoomState(room);
      }
    };

    ws.on('message', (rawBuf) => {
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(rawBuf)) as Record<string, unknown>;
      } catch {
        return;
      }

      const type = typeof msg.type === 'string' ? msg.type : '';
      if (type === 'ping') {
        sendJson(ws, { type: 'pong', ts: Date.now() });
        return;
      }

      if (type === 'client:hello') {
        const pid = sanitizeText(msg.playerId, 64, '');
        if (pid) bindPlayerSocket(pid);
        return;
      }

      if (type === 'room:create') {
        detachFromRoom(true);
        const mode: MpMode = ALLOWED_MODES.has(msg.mode as MpMode)
          ? (msg.mode as MpMode)
          : 'taxi_classic';
        const districtId = sanitizeText(msg.districtId, 32, 'corniche');
        const raceTrackId = sanitizeText(msg.raceTrackId, 32, 'corniche_express');
        const rawDur = Number(msg.durationSec);
        const durationSec = rawDur === 180 || rawDur === 300 ? rawDur : 120;
        const playerId = sanitizeText(msg.playerId, 64, crypto.randomUUID());
        const nickname = sanitizeText(msg.nickname, 18, 'سواق إسكندرية');
        const badge = sanitizeBadge(msg.badge);
        const vehicleKind = sanitizeText(msg.vehicleKind, 24, mode === 'taxi_classic' ? 'taxi' : 'vespa');

        const preferredCode = sanitizeCode(msg.preferredCode);
        const code =
          preferredCode.length === 4 && !rooms.has(preferredCode)
            ? preferredCode
            : generateFourDigitCode();
        const player: ServerPlayer = {
          id: playerId,
          nickname,
          badge,
          vehicleKind,
          ready: true,
          connected: true,
          micEnabled: false,
          earnings: 0,
          tripsCompleted: 0,
          points: 0,
          distanceM: 0,
          finishedRace: false,
          finishTimeSec: null,
          ws,
          lastSeen: Date.now(),
        };

        const room: ServerRoom = {
          code,
          mode,
          districtId,
          raceTrackId,
          durationSec,
          wagerEgp: 200,
          status: 'lobby',
          hostId: playerId,
          matchId: null,
          startedAt: null,
          endsAt: null,
          winnerId: null,
          loserId: null,
          forfeited: false,
          isDraw: false,
          finishReason: null,
          players: new Map([[playerId, player]]),
          createdAt: Date.now(),
        };
        rooms.set(code, room);
        attachedRoomCode = code;
        attachedPlayerId = playerId;
        bindPlayerSocket(playerId);
        sendJson(ws, { type: 'room:joined', playerId, room: serializeRoom(room) });
        return;
      }

      if (type === 'room:join') {
        const code = sanitizeCode(msg.code);
        if (code.length !== 4) {
          sendJson(ws, {
            type: 'room:error',
            errorCode: 'INVALID_CODE',
            message: 'أدخل كود الغرفة المكون من ٤ أرقام فقط.',
          });
          return;
        }
        const room = rooms.get(code);
        if (!room) {
          sendJson(ws, {
            type: 'room:error',
            errorCode: 'ROOM_NOT_FOUND',
            code,
            message: `الغرفة رقم ${code} غير موجودة أو انتهت.`,
          });
          return;
        }

        const playerId = sanitizeText(msg.playerId, 64, crypto.randomUUID());
        const nickname = sanitizeText(msg.nickname, 18, 'بطل الكورنيش');
        const badge = sanitizeBadge(msg.badge);
        const vehicleKind = sanitizeText(msg.vehicleKind, 24, room.mode === 'taxi_classic' ? 'taxi' : 'vespa');

        const existing = room.players.get(playerId);
        if (existing) {
          existing.ws = ws;
          existing.connected = true;
          existing.nickname = nickname;
          existing.badge = badge;
          existing.vehicleKind = vehicleKind;
          existing.lastSeen = Date.now();
          attachedRoomCode = code;
          attachedPlayerId = playerId;
          sendJson(ws, { type: 'room:joined', playerId, room: serializeRoom(room) });
          broadcastRoomState(room);
          return;
        }

        if (room.players.size >= 2) {
          sendJson(ws, { type: 'room:error', message: 'الغرفة ممتلئة (التحدي للاعبين اثنين فقط).' });
          return;
        }
        if (room.status === 'playing') {
          sendJson(ws, { type: 'room:error', message: 'التحدي بدأ بالفعل في هذه الغرفة.' });
          return;
        }

        detachFromRoom(true);
        const player: ServerPlayer = {
          id: playerId,
          nickname,
          badge,
          vehicleKind,
          ready: true,
          connected: true,
          micEnabled: false,
          earnings: 0,
          tripsCompleted: 0,
          points: 0,
          distanceM: 0,
          finishedRace: false,
          finishTimeSec: null,
          ws,
          lastSeen: Date.now(),
        };
        room.players.set(playerId, player);
        attachedRoomCode = code;
        attachedPlayerId = playerId;
        bindPlayerSocket(playerId);

        sendJson(ws, { type: 'room:joined', playerId, room: serializeRoom(room) });
        broadcastRoomState(room);

        // Immediately launch the match simultaneously for BOTH players the instant the 4-digit code is entered!
        if (room.players.size === 2 && room.status === 'lobby') {
          startMatchForRoom(room);
        }
        return;
      }

      if (!attachedRoomCode || !attachedPlayerId) return;
      const room = rooms.get(attachedRoomCode);
      if (!room) return;
      const sender = room.players.get(attachedPlayerId);
      if (!sender) return;
      sender.lastSeen = Date.now();

      if (type === 'room:leave') {
        detachFromRoom(true);
        return;
      }

      if (type === 'room:profile') {
        sender.nickname = sanitizeText(msg.nickname, 18, sender.nickname);
        sender.badge = sanitizeBadge(msg.badge);
        broadcastRoomState(room);
        return;
      }

      if (type === 'room:settings' && room.hostId === sender.id && room.status === 'lobby') {
        const rawDur = Number(msg.durationSec);
        if (rawDur === 120 || rawDur === 180 || rawDur === 300) {
          room.durationSec = rawDur;
        }
        broadcastRoomState(room);
        return;
      }

      if (type === 'room:start') {
        if (room.hostId !== sender.id) return;
        if (room.players.size < 2) {
          sendJson(ws, { type: 'room:error', message: 'بانتظار انضمام اللاعب الثاني بكود الغرفة أولاً.' });
          return;
        }
        startMatchForRoom(room);
        return;
      }

      if (type === 'room:rematch' && room.status === 'finished') {
        if (room.players.size === 2) {
          startMatchForRoom(room);
        } else {
          room.status = 'lobby';
          room.winnerId = null;
          room.loserId = null;
          room.forfeited = false;
          room.isDraw = false;
          room.finishReason = null;
          room.startedAt = null;
          room.endsAt = null;
          broadcastRoomState(room);
        }
        return;
      }

      if (type === 'voice:status') {
        sender.micEnabled = Boolean(msg.micEnabled);
        broadcastRoomState(room);
        return;
      }

      if (type === 'rtc:signal') {
        const targetId = sanitizeText(msg.targetId, 64, '');
        const target = targetId
          ? room.players.get(targetId)
          : Array.from(room.players.values()).find((p) => p.id !== sender.id);
        if (target && target.ws) {
          sendJson(target.ws, {
            type: 'rtc:signal',
            fromId: sender.id,
            signal: msg.signal ?? null,
          });
        }
        return;
      }

      if (type === 'game:telemetry' && room.status === 'playing') {
        const earnings = Math.max(0, Math.min(1_000_000, Math.round(Number(msg.earnings) || 0)));
        const tripsCompleted = Math.max(0, Math.min(500, Math.round(Number(msg.tripsCompleted) || 0)));
        const points = Math.max(0, Math.min(10_000_000, Math.round(Number(msg.points) || 0)));
        const distanceM = Math.max(0, Math.min(1_000_000, Number(msg.distanceM) || 0));
        const z = Number(msg.z) || 0;
        const laneOffset = Number(msg.laneOffset) || 0;
        const speedKmh = Number(msg.speedKmh) || 0;
        const travelDir = msg.travelDir === 1 ? 1 : -1;
        const finishedRace = Boolean(msg.finishedRace);
        const finishTimeSec =
          finishedRace && typeof msg.finishTimeSec === 'number' && msg.finishTimeSec > 0
            ? msg.finishTimeSec
            : null;

        sender.earnings = earnings;
        sender.tripsCompleted = tripsCompleted;
        sender.points = points;
        sender.distanceM = distanceM;
        if (finishedRace && !sender.finishedRace) {
          sender.finishedRace = true;
          sender.finishTimeSec = finishTimeSec;
        }

        // Relay lightweight telemetry directly to opponent
        for (const p of room.players.values()) {
          if (p.id !== sender.id) {
            sendJson(p.ws, {
              type: 'game:telemetry',
              playerId: sender.id,
              nickname: sender.nickname,
              badge: sender.badge,
              vehicleKind: sender.vehicleKind,
              z,
              laneOffset,
              speedKmh,
              travelDir,
              earnings,
              tripsCompleted,
              points,
              distanceM,
            });
          }
        }

        // In Race mode, first player to finish all laps wins immediately
        if (room.mode === 'race' && sender.finishedRace) {
          concludeMatch(room, `أنهى ${sender.nickname} السباق أولاً!`, sender.id);
        }
      }
    });

    ws.on('close', () => {
      if (knownPlayerId && playerSockets.get(knownPlayerId) === ws) {
        playerSockets.delete(knownPlayerId);
      }
      detachFromRoom(false);
    });
  });

  // Authoritative 1-second timer tick for active timed challenges & stale room cleanup
  setInterval(() => {
    const now = Date.now();
    for (const [code, room] of rooms.entries()) {
      if (room.status === 'playing' && room.endsAt) {
        const left = Math.max(0, Math.ceil((room.endsAt - now) / 1000));
        for (const p of room.players.values()) {
          sendJson(p.ws, {
            type: 'match:tick',
            timeLeftSec: left,
            players: Array.from(room.players.values()).map((pl) => ({
              id: pl.id,
              earnings: pl.earnings,
              tripsCompleted: pl.tripsCompleted,
              points: pl.points,
              distanceM: Math.round(pl.distanceM),
            })),
          });
        }
        if (now >= room.endsAt) {
          concludeMatch(room, 'انتهى وقت تحدي الأبطال!');
        }
      }

      // Clean up abandoned rooms older than 45 minutes with no connected players
      const anyConnected = Array.from(room.players.values()).some((p) => p.connected);
      if (!anyConnected && now - room.createdAt > 120_000) {
        rooms.delete(code);
      } else if (now - room.createdAt > 45 * 60_000 && room.status !== 'playing') {
        rooms.delete(code);
      }
    }
  }, 1000);

  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
