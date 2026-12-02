import React, { useEffect, useState } from 'react';
import {
  Ban,
  Check,
  Copy,
  Crown,
  Flag,
  Headphones,
  HeadphoneOff,
  Mic,
  MicOff,
  Play,
  Users,
  VolumeX,
  X,
} from 'lucide-react';
import {
  ALEX_DISTRICTS,
  getAlexDistrictById,
  getMotoById,
  RACE_TRACKS,
  TIME_OF_DAY_OPTIONS,
} from '../game/data';
import {
  AlexDistrictId,
  AtmosphereMode,
  MultiplayerMaxPlayers,
  MultiplayerMode,
  MultiplayerPlayerInfo,
  MultiplayerRoomState,
  PlayerProgress,
  RaceTrackId,
} from '../game/types';

const PLAYER_NAME_KEY = 'alex_mp_player_name_v1';

const MP_MODE_ITEMS: { id: MultiplayerMode; icon: string; label: string; sub: string }[] = [
  { id: 'taxi_classic', icon: '🚕', label: 'التاكسي', sub: 'مشاوير الكورنيش والمناطق' },
  { id: 'superhero', icon: '🏍️', label: 'الموتوسيكلات', sub: 'بطل الإسكندرية على الكورنيش' },
  { id: 'race', icon: '🏆', label: 'السباق', sub: 'تحدي الأبطال السريع' },
];

interface MultiplayerRoomModalProps {
  open: boolean;
  room: MultiplayerRoomState | null;
  localPlayerId: string | null;
  progress: PlayerProgress;
  defaultAtmosphere: AtmosphereMode;
  defaultTrackId: RaceTrackId;
  initialMode?: MultiplayerMode;
  micEnabled: boolean;
  speakerMuted: boolean;
  micError: string | null;
  roomError: string | null;
  noticeMessage?: string | null;
  blockedPlayerIds: string[];
  busy: boolean;
  onClose: () => void;
  onCreateRoom: (opts: {
    playerName: string;
    maxPlayers: MultiplayerMaxPlayers;
    mode: MultiplayerMode;
    districtId: AlexDistrictId;
    trackId: RaceTrackId;
    atmosphere: AtmosphereMode;
  }) => void;
  onJoinRoom: (opts: { code: string; playerName: string }) => void;
  onLeaveRoom: () => void;
  onUpdateRoomConfig: (cfg: {
    maxPlayers?: MultiplayerMaxPlayers;
    mode?: MultiplayerMode;
    districtId?: AlexDistrictId;
    trackId?: RaceTrackId;
    atmosphere?: AtmosphereMode;
  }) => void;
  onToggleReady: (ready: boolean) => void;
  onStartMatch: () => void;
  onToggleMic: () => void;
  onToggleSpeaker: () => void;
  onModeratePlayer: (player: MultiplayerPlayerInfo, action: 'block' | 'report') => void;
}

export const MultiplayerRoomModal: React.FC<MultiplayerRoomModalProps> = ({
  open,
  room,
  localPlayerId,
  progress,
  defaultAtmosphere,
  defaultTrackId,
  initialMode = 'taxi_classic',
  micEnabled,
  speakerMuted,
  micError,
  roomError,
  noticeMessage = null,
  blockedPlayerIds,
  busy,
  onClose,
  onCreateRoom,
  onJoinRoom,
  onLeaveRoom,
  onUpdateRoomConfig,
  onToggleReady,
  onStartMatch,
  onToggleMic,
  onToggleSpeaker,
  onModeratePlayer,
}) => {
  const [tab, setTab] = useState<'create' | 'join'>('create');
  const [playerName, setPlayerName] = useState<string>(() => {
    try {
      const saved = window.localStorage.getItem(PLAYER_NAME_KEY);
      return saved && saved.trim() ? saved.trim() : 'كابتن إسكندرية';
    } catch {
      return 'كابتن إسكندرية';
    }
  });
  const [maxPlayers, setMaxPlayers] = useState<MultiplayerMaxPlayers>(2);
  const [chosenMode, setChosenMode] = useState<MultiplayerMode>(initialMode);
  const [chosenDistrict, setChosenDistrict] = useState<AlexDistrictId>(
    progress.selectedDistrictId ?? 'corniche',
  );
  const [chosenTrack, setChosenTrack] = useState<RaceTrackId>(defaultTrackId);
  const [chosenAtmo, setChosenAtmo] = useState<AtmosphereMode>(defaultAtmosphere);
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (open && !room) {
      setChosenMode(initialMode);
      setChosenDistrict(progress.selectedDistrictId ?? 'corniche');
      setChosenTrack(defaultTrackId);
      setChosenAtmo(defaultAtmosphere);
    }
  }, [open, room, initialMode, progress.selectedDistrictId, defaultTrackId, defaultAtmosphere]);

  if (!open) return null;

  const persistName = (name: string) => {
    setPlayerName(name);
    try {
      window.localStorage.setItem(PLAYER_NAME_KEY, name);
    } catch {
      // Ignore storage error
    }
  };

  const handleCopyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      setCopied(false);
    }
  };

  const localPlayer = room?.players.find((p) => p.id === localPlayerId) ?? null;
  const isHost = Boolean(room && localPlayerId && room.hostId === localPlayerId);
  const unlockedDistricts = progress.unlockedDistricts ?? ['corniche'];

  return (
    <div
      className="fixed inset-0 z-50 bg-black/82 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="غرفة اللعب الجماعي بكود"
    >
      <div className="w-full max-w-2xl rounded-2xl bg-[#0B111A] border-2 border-[#d4af37] shadow-2xl p-4 sm:p-6 space-y-4 my-auto max-h-[94dvh] overflow-y-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-white/10 pb-3">
          <div>
            <h2 className="text-lg sm:text-2xl font-black text-[#ffd700] flex items-center gap-2">
              <Users className="w-5 h-5 sm:w-6 sm:h-6 text-[#ffd700]" />
              <span>غرفة اللعب الجماعي بكود (ثنائي / رباعي)</span>
            </h2>
            <p className="text-xs text-slate-300 mt-0.5">
              العب مع أصدقائك في التاكسي والموتوسيكلات والسباق مع ميكروفون مباشر بدون تداخل الموسيقى
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="p-2 rounded-lg bg-white/5 hover:bg-white/15 text-slate-300 shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Audio Isolation Guarantee Notice */}
        <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/12 border border-emerald-400/40 text-emerald-200 text-xs font-bold flex items-center gap-2">
          <VolumeX className="w-4 h-4 text-emerald-300 shrink-0" />
          <span>
            ميزة صفاء الصوت مفعّلة: يتم إيقاف الموسيقى وصوت الخلفية تلقائياً أثناء اللعب الثنائي والرباعي لوضوح الميكروفون.
          </span>
        </div>

        {roomError && (
          <div className="px-3.5 py-2.5 rounded-xl bg-rose-500/15 border border-rose-400/50 text-rose-200 text-xs font-bold text-center">
            {roomError}
          </div>
        )}

        {noticeMessage && (
          <div className="px-3.5 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-400/50 text-emerald-200 text-xs font-bold text-center">
            {noticeMessage}
          </div>
        )}

        {micError && (
          <div className="px-3.5 py-2.5 rounded-xl bg-amber-500/15 border border-amber-400/50 text-amber-200 text-xs font-bold text-center">
            {micError}
          </div>
        )}

        {/* NOT IN ROOM: CREATE OR JOIN */}
        {!room ? (
          <div className="space-y-4">
            {/* Tabs */}
            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#121926] border border-white/10">
              <button
                type="button"
                onClick={() => setTab('create')}
                className={`py-2.5 rounded-lg text-xs sm:text-sm font-black transition-colors ${
                  tab === 'create'
                    ? 'bg-[#ffd700] text-slate-950'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                إنشاء غرفة جديدة بكود
              </button>
              <button
                type="button"
                onClick={() => setTab('join')}
                className={`py-2.5 rounded-lg text-xs sm:text-sm font-black transition-colors ${
                  tab === 'join'
                    ? 'bg-[#ffd700] text-slate-950'
                    : 'text-slate-300 hover:bg-white/5'
                }`}
              >
                دخول غرفة بكود صديق
              </button>
            </div>

            {/* Player Name */}
            <div className="space-y-1.5">
              <label className="block text-xs font-bold text-slate-200">اسمك داخل الغرفة</label>
              <input
                type="text"
                maxLength={20}
                value={playerName}
                onChange={(e) => persistName(e.target.value)}
                placeholder="اكتب اسمك هنا..."
                className="w-full px-3.5 py-2.5 rounded-xl bg-[#121926] border border-white/20 focus:border-[#ffd700] text-white text-sm font-bold outline-none"
              />
            </div>

            {tab === 'create' ? (
              <div className="space-y-4">
                {/* Room Size: 2 Players (Dual) or 4 Players (Quad) */}
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-200">عدد اللاعبين في الغرفة</div>
                  <div className="grid grid-cols-2 gap-2.5">
                    {([2, 4] as MultiplayerMaxPlayers[]).map((count) => (
                      <button
                        key={count}
                        type="button"
                        onClick={() => setMaxPlayers(count)}
                        className={`p-3 rounded-xl border text-center transition-all ${
                          maxPlayers === count
                            ? 'bg-[#1a2c44] border-[#ffd700] text-[#ffd700]'
                            : 'bg-[#121926] border-white/15 text-slate-200 hover:border-white/30'
                        }`}
                      >
                        <div className="text-sm sm:text-base font-black">
                          {count === 2 ? 'لعب ثنائي (2 لاعبين)' : 'لعب رباعي (4 لاعبين)'}
                        </div>
                        <div className="text-[11px] text-slate-400 mt-0.5">
                          {count === 2
                            ? 'غرفة خاصة بكود بينك وبين صاحبك'
                            : 'تحدي حتى 4 أصدقاء مع صوت جماعي'}
                        </div>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Game Mode: Taxi / Motorcycles / Race */}
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-200">اختر وضع اللعب</div>
                  <div className="grid grid-cols-3 gap-2">
                    {MP_MODE_ITEMS.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => setChosenMode(item.id)}
                        className={`p-3 rounded-xl border text-center transition-all flex flex-col items-center gap-1 ${
                          chosenMode === item.id
                            ? 'bg-[#1a2c44] border-[#ffd700] text-[#ffd700]'
                            : 'bg-[#121926] border-white/15 text-slate-200 hover:border-white/30'
                        }`}
                      >
                        <span className="text-2xl" aria-hidden="true">
                          {item.icon}
                        </span>
                        <span className="text-xs sm:text-sm font-black">{item.label}</span>
                        <span className="text-[10px] text-slate-400 leading-tight">{item.sub}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* District (Taxi) or Track (Race) */}
                {chosenMode === 'taxi_classic' && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-200">منطقة الإسكندرية</div>
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      {ALEX_DISTRICTS.map((dist) => {
                        const isOwned = unlockedDistricts.includes(dist.id);
                        return (
                          <button
                            key={dist.id}
                            type="button"
                            disabled={!isOwned}
                            onClick={() => setChosenDistrict(dist.id)}
                            className={`px-2.5 py-2 rounded-xl border text-xs font-bold text-right transition-colors disabled:opacity-45 disabled:cursor-not-allowed ${
                              chosenDistrict === dist.id
                                ? 'bg-[#1a2c44] border-[#ffd700] text-[#ffd700]'
                                : 'bg-[#121926] border-white/15 text-slate-200'
                            }`}
                          >
                            <span className="ml-1">{dist.icon}</span>
                            <span>{dist.name}</span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {chosenMode === 'race' && (
                  <div className="space-y-1.5">
                    <div className="text-xs font-bold text-slate-200">مسار السباق</div>
                    <div className="grid grid-cols-2 gap-2">
                      {RACE_TRACKS.map((trk) => (
                        <button
                          key={trk.id}
                          type="button"
                          onClick={() => setChosenTrack(trk.id)}
                          className={`px-3 py-2 rounded-xl border text-xs font-bold text-right transition-colors ${
                            chosenTrack === trk.id
                              ? 'bg-[#1a2c44] border-[#ffd700] text-[#ffd700]'
                              : 'bg-[#121926] border-white/15 text-slate-200'
                          }`}
                        >
                          <div>{trk.name}</div>
                          <div className="text-[10px] text-slate-400">
                            {trk.district} · {trk.laps} لفات
                          </div>
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Time of Day */}
                <div className="space-y-1.5">
                  <div className="text-xs font-bold text-slate-200">التوقيت</div>
                  <div className="grid grid-cols-3 gap-2">
                    {TIME_OF_DAY_OPTIONS.map((tod) => (
                      <button
                        key={tod.id}
                        type="button"
                        onClick={() => setChosenAtmo(tod.id)}
                        className={`py-2 rounded-xl border text-xs font-extrabold transition-colors ${
                          chosenAtmo === tod.id
                            ? 'bg-[#1a2c44] border-[#ffd700] text-[#ffd700]'
                            : 'bg-[#121926] border-white/15 text-slate-300'
                        }`}
                      >
                        {tod.badge} · {tod.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  type="button"
                  disabled={busy}
                  onClick={() =>
                    onCreateRoom({
                      playerName: playerName.trim() || 'كابتن إسكندرية',
                      maxPlayers,
                      mode: chosenMode,
                      districtId: chosenDistrict,
                      trackId: chosenTrack,
                      atmosphere: chosenAtmo,
                    })
                  }
                  className="w-full py-3.5 rounded-xl bg-[#ffd700] hover:bg-yellow-300 disabled:opacity-60 text-slate-950 font-black text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg transition-colors"
                >
                  <Users className="w-5 h-5" />
                  <span>{busy ? 'جاري إنشاء الغرفة...' : 'إنشاء غرفة واستخراج الكود'}</span>
                </button>
              </div>
            ) : (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <label className="block text-xs font-bold text-slate-200">
                    أدخل كود الغرفة من صديقك
                  </label>
                  <input
                    type="text"
                    maxLength={8}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                    placeholder="مثال: K7P4MX"
                    dir="ltr"
                    className="w-full px-4 py-3.5 rounded-xl bg-[#121926] border-2 border-[#d4af37]/60 focus:border-[#ffd700] text-[#ffd700] text-center text-2xl font-mono font-black tracking-[0.25em] uppercase outline-none"
                  />
                </div>

                <button
                  type="button"
                  disabled={busy || joinCode.trim().length < 4}
                  onClick={() =>
                    onJoinRoom({
                      code: joinCode.trim(),
                      playerName: playerName.trim() || 'كابتن إسكندرية',
                    })
                  }
                  className="w-full py-3.5 rounded-xl bg-[#ffd700] hover:bg-yellow-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-black text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg transition-colors"
                >
                  <Play className="w-5 h-5 fill-current" />
                  <span>{busy ? 'جاري الانضمام...' : 'دخول الغرفة بالكود الآن'}</span>
                </button>
              </div>
            )}
          </div>
        ) : (
          /* INSIDE ROOM LOBBY */
          <div className="space-y-4">
            {/* Room Code Banner */}
            <div className="p-4 rounded-xl bg-gradient-to-l from-[#1a2c44] via-[#131f30] to-[#0f172a] border border-[#ffd700]/60 flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-[11px] font-bold text-slate-300">
                  كود الغرفة (أرسله لصديقك ليدخل معك فوراً)
                </div>
                <div
                  dir="ltr"
                  className="text-2xl sm:text-3xl font-mono font-black tracking-[0.24em] text-[#ffd700] mt-0.5 select-all"
                >
                  {room.code}
                </div>
              </div>

              <div className="flex items-center gap-2">
                <span className="px-3 py-1.5 rounded-lg bg-white/10 border border-white/15 text-xs font-black text-white">
                  {room.maxPlayers === 2 ? 'ثنائي' : 'رباعي'} ({room.players.length}/{room.maxPlayers})
                </span>
                <button
                  type="button"
                  onClick={handleCopyCode}
                  className="px-3.5 py-2 rounded-xl bg-[#ffd700] hover:bg-yellow-300 text-slate-950 font-black text-xs flex items-center gap-1.5 transition-colors"
                >
                  {copied ? <Check className="w-4 h-4" /> : <Copy className="w-4 h-4" />}
                  <span>{copied ? 'تم النسخ' : 'نسخ الكود'}</span>
                </button>
              </div>
            </div>

            {/* Live Voice Chat Controls */}
            <div className="p-3.5 rounded-xl bg-[#121926] border border-white/15 flex flex-wrap items-center justify-between gap-2.5">
              <div className="space-y-0.5">
                <div className="text-xs sm:text-sm font-black text-white">
                  الميكروفون والدردشة الصوتية المباشرة
                </div>
                <div className="text-[11px] text-slate-400">
                  يعمل الميكروفون في الغرفة وأثناء القيادة بدون أي موسيقى خلفية
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={onToggleMic}
                  className={`px-3.5 py-2 rounded-xl font-black text-xs flex items-center gap-1.5 border transition-colors ${
                    micEnabled
                      ? 'bg-emerald-500 hover:bg-emerald-400 border-emerald-300 text-slate-950'
                      : 'bg-rose-500/20 hover:bg-rose-500/30 border-rose-400/50 text-rose-200'
                  }`}
                >
                  {micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                  <span>{micEnabled ? 'المايك مفتوح' : 'تشغيل المايك'}</span>
                </button>
                <button
                  type="button"
                  onClick={onToggleSpeaker}
                  className={`px-3 py-2 rounded-xl font-bold text-xs flex items-center gap-1.5 border transition-colors ${
                    !speakerMuted
                      ? 'bg-white/10 hover:bg-white/15 border-white/20 text-white'
                      : 'bg-amber-500/20 border-amber-400/50 text-amber-200'
                  }`}
                >
                  {speakerMuted ? (
                    <HeadphoneOff className="w-4 h-4" />
                  ) : (
                    <Headphones className="w-4 h-4" />
                  )}
                  <span>{speakerMuted ? 'صوت الأصدقاء مكتوم' : 'سماع الأصدقاء'}</span>
                </button>
              </div>
            </div>

            {/* Room Mode & Settings (Editable by Host, Visible to All) */}
            <div className="p-3.5 rounded-xl bg-[#121926] border border-white/15 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs font-black text-amber-300">
                  إعدادات الجولة {isHost ? '(تتحكم بها كصاحب الغرفة)' : '(بواسطة صاحب الغرفة)'}
                </div>
                {isHost && (
                  <div className="flex items-center gap-1.5">
                    {([2, 4] as MultiplayerMaxPlayers[]).map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        disabled={cnt < room.players.length}
                        onClick={() => onUpdateRoomConfig({ maxPlayers: cnt })}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-black border disabled:opacity-40 ${
                          room.maxPlayers === cnt
                            ? 'bg-[#ffd700] text-slate-950 border-[#ffd700]'
                            : 'bg-white/5 text-slate-300 border-white/15'
                        }`}
                      >
                        {cnt === 2 ? 'ثنائي (2)' : 'رباعي (4)'}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              <div className="grid grid-cols-3 gap-2">
                {MP_MODE_ITEMS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    disabled={!isHost}
                    onClick={() => onUpdateRoomConfig({ mode: item.id })}
                    className={`py-2 px-2 rounded-lg border text-xs font-black flex items-center justify-center gap-1.5 transition-colors disabled:cursor-default ${
                      room.mode === item.id
                        ? 'bg-[#1a2c44] border-[#ffd700] text-[#ffd700]'
                        : 'bg-white/5 border-white/10 text-slate-400'
                    }`}
                  >
                    <span aria-hidden="true">{item.icon}</span>
                    <span>{item.label}</span>
                  </button>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-300 pt-1">
                <div>
                  {room.mode === 'taxi_classic' ? (
                    <span>
                      المنطقة:{' '}
                      <strong className="text-white">
                        {getAlexDistrictById(room.districtId).name}
                      </strong>
                    </span>
                  ) : room.mode === 'race' ? (
                    <span>
                      المسار:{' '}
                      <strong className="text-white">
                        {RACE_TRACKS.find((t) => t.id === room.trackId)?.name ?? RACE_TRACKS[0].name}
                      </strong>
                    </span>
                  ) : (
                    <span>
                      المسار: <strong className="text-white">كورنيش الإسكندرية (موتوسيكلات)</strong>
                    </span>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  {TIME_OF_DAY_OPTIONS.map((tod) => (
                    <button
                      key={tod.id}
                      type="button"
                      disabled={!isHost}
                      onClick={() => onUpdateRoomConfig({ atmosphere: tod.id })}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-bold border disabled:cursor-default ${
                        room.atmosphere === tod.id
                          ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                          : 'bg-white/5 border-white/10 text-slate-400'
                      }`}
                    >
                      {tod.badge}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Players Slots */}
            <div className="space-y-2">
              <div className="text-xs font-bold text-slate-200">
                اللاعبون داخل الغرفة ({room.players.length} / {room.maxPlayers})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {Array.from({ length: room.maxPlayers }).map((_, slotIdx) => {
                  const player = room.players.find((p) => p.slotIndex === slotIdx) ?? null;
                  if (!player) {
                    return (
                      <div
                        key={`empty-${slotIdx}`}
                        className="p-3 rounded-xl bg-white/[0.03] border border-dashed border-white/15 flex items-center justify-between text-xs text-slate-500"
                      >
                        <span>لاعب #{slotIdx + 1} — في انتظار الانضمام بالكود...</span>
                        <span className="font-mono text-[11px] text-slate-600">{room.code}</span>
                      </div>
                    );
                  }
                  const isMe = player.id === localPlayerId;
                  const isBlocked = blockedPlayerIds.includes(player.id);
                  const vehicleLabel =
                    room.mode === 'taxi_classic'
                      ? `🚕 تاكسي مستوى ${player.taxiLevel}`
                      : `🏍️ ${getMotoById(player.motoId).name}`;

                  return (
                    <div
                      key={player.id}
                      className={`p-3 rounded-xl border space-y-2 transition-colors ${
                        isBlocked
                          ? 'bg-rose-950/35 border-rose-500/50'
                          : player.speaking
                            ? 'bg-emerald-500/15 border-emerald-400'
                            : isMe
                              ? 'bg-[#18263b] border-[#ffd700]/60'
                              : 'bg-[#121926] border-white/15'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-xs sm:text-sm font-black text-white flex items-center gap-1.5 truncate">
                            {player.isHost && <Crown className="w-3.5 h-3.5 text-[#ffd700] shrink-0" />}
                            <span className="truncate">{player.name}</span>
                            {isMe && (
                              <span className="text-[10px] text-[#ffd700] font-bold shrink-0">(أنت)</span>
                            )}
                            {isBlocked && (
                              <span className="text-[10px] text-rose-300 font-black shrink-0">
                                (محظور)
                              </span>
                            )}
                          </div>
                          <div className="text-[10px] text-slate-400 truncate mt-0.5">{vehicleLabel}</div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <span
                            className={`p-1.5 rounded-lg border ${
                              isBlocked
                                ? 'bg-rose-500/20 text-rose-300 border-rose-400/40'
                                : player.speaking
                                  ? 'bg-emerald-400 text-slate-950 border-emerald-300 animate-pulse'
                                  : player.micEnabled
                                    ? 'bg-emerald-500/20 text-emerald-300 border-emerald-400/40'
                                    : 'bg-white/5 text-slate-500 border-white/10'
                            }`}
                            title={
                              isBlocked
                                ? 'صوت اللاعب محظور لديك'
                                : player.speaking
                                  ? 'يتحدث الآن'
                                  : player.micEnabled
                                    ? 'المايك مفتوح'
                                    : 'المايك مكتوم'
                            }
                          >
                            {player.micEnabled && !isBlocked ? (
                              <Mic className="w-3.5 h-3.5" />
                            ) : (
                              <MicOff className="w-3.5 h-3.5" />
                            )}
                          </span>
                          <span
                            className={`px-2 py-1 rounded-lg text-[10px] font-black ${
                              player.ready || player.isHost
                                ? 'bg-emerald-500/20 text-emerald-300 border border-emerald-400/40'
                                : 'bg-white/5 text-slate-400 border border-white/10'
                            }`}
                          >
                            {player.isHost ? 'المضيف' : player.ready ? 'جاهز ✓' : 'انتظار'}
                          </span>
                        </div>
                      </div>

                      {!isMe && (
                        <div className="flex items-center gap-1.5 pt-1.5 border-t border-white/10">
                          <button
                            type="button"
                            onClick={() => onModeratePlayer(player, 'block')}
                            className={`flex-1 py-1.5 px-2 rounded-lg text-[11px] font-black flex items-center justify-center gap-1 border transition-colors ${
                              isBlocked
                                ? 'bg-rose-500/25 hover:bg-rose-500/35 border-rose-400/60 text-rose-200'
                                : 'bg-rose-500/12 hover:bg-rose-500/25 border-rose-400/40 text-rose-300'
                            }`}
                          >
                            <Ban className="w-3 h-3 shrink-0" />
                            <span>{isBlocked ? 'إلغاء الحظر / طرد' : isHost ? 'حظر / طرد' : 'حظر'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => onModeratePlayer(player, 'report')}
                            className="flex-1 py-1.5 px-2 rounded-lg text-[11px] font-black flex items-center justify-center gap-1 bg-amber-500/12 hover:bg-amber-500/25 border border-amber-400/40 text-amber-200 transition-colors"
                          >
                            <Flag className="w-3 h-3 shrink-0" />
                            <span>إبلاغ</span>
                          </button>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Bottom Controls */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-white/10">
              <button
                type="button"
                onClick={onLeaveRoom}
                className="px-4 py-2.5 rounded-xl bg-rose-500/15 hover:bg-rose-500/25 border border-rose-400/40 text-rose-200 font-bold text-xs sm:text-sm transition-colors"
              >
                مغادرة الغرفة
              </button>

              {isHost ? (
                <button
                  type="button"
                  disabled={room.players.length < 2}
                  onClick={onStartMatch}
                  className="flex-1 sm:flex-none px-6 py-3 rounded-xl bg-[#ffd700] hover:bg-yellow-300 disabled:opacity-50 disabled:cursor-not-allowed text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg transition-colors"
                >
                  <Play className="w-4 h-4 fill-current" />
                  <span>
                    {room.players.length < 2
                      ? 'في انتظار انضمام لاعب بالكود...'
                      : 'ابدأ اللعب الجماعي الآن!'}
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => onToggleReady(!(localPlayer?.ready ?? false))}
                  className={`flex-1 sm:flex-none px-6 py-3 rounded-xl font-black text-sm flex items-center justify-center gap-2 transition-colors ${
                    localPlayer?.ready
                      ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                      : 'bg-[#ffd700] hover:bg-yellow-300 text-slate-950'
                  }`}
                >
                  <Check className="w-4 h-4" />
                  <span>{localPlayer?.ready ? 'أنت جاهز — في انتظار المضيف' : 'تأكيد الاستعداد'}</span>
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
