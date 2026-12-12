import React, { useState } from 'react';
import {
  Camera,
  Check,
  Clock,
  Copy,
  Lock,
  LogOut,
  Mic,
  MicOff,
  Play,
  Share2,
  ShieldAlert,
  Trophy,
  UserPen,
  Users,
  Volume2,
  VolumeX,
  Wifi,
  X,
} from 'lucide-react';
import { shareChampionsRoomCode } from '../game/appCreator24';
import { formatEgp } from '../game/data';
import {
  canOpenNativeAndroidSettings,
  openNativeAndroidAppSettings,
  VoiceUiState,
} from '../game/multiplayerClient';
import { ChampionsMode, ChampionsRoomState, PlayerProfile } from '../game/types';

interface ChampionsChallengeModalProps {
  open: boolean;
  defaultMode: ChampionsMode;
  profile: PlayerProfile;
  localPlayerId: string;
  connectionStatus: 'disconnected' | 'connecting' | 'connected';
  room: ChampionsRoomState | null;
  voiceState: VoiceUiState;
  errorMsg: string | null;
  onCreateRoom: (mode: ChampionsMode, durationSec: number) => void;
  onJoinRoom: (code: string) => void;
  onUpdateDuration: (durationSec: number) => void;
  onStartMatch: () => void;
  onLeaveRoom: () => void;
  onToggleMic: () => void;
  onToggleSpeaker: () => void;
  onOpenProfile: () => void;
  onOpenModeration: (target: { playerId: string; nickname: string; badge: string } | null) => void;
  onClose: () => void;
}

const MODE_LABELS: Record<ChampionsMode, { title: string; subtitle: string; icon: string }> = {
  taxi_classic: {
    title: 'تاكسي الإسكندرية',
    subtitle: 'تحدي إيراد الزباين والتوصيلات بالوقت',
    icon: '🚕',
  },
  superhero: {
    title: 'بطل الإسكندرية',
    subtitle: 'تحدي الموتوسيكلات وإيراد الزباين بالوقت',
    icon: '🏍️',
  },
  race: {
    title: 'المسابقات والسباق',
    subtitle: 'سباق مباشر ١ ضد ١ على المضمار',
    icon: '🏁',
  },
};

const DURATION_OPTIONS = [
  { sec: 120, label: '٢ دقيقة' },
  { sec: 180, label: '٣ دقائق' },
  { sec: 300, label: '٥ دقائق' },
];

export const ChampionsChallengeModal: React.FC<ChampionsChallengeModalProps> = ({
  open,
  defaultMode,
  profile,
  localPlayerId,
  connectionStatus,
  room,
  voiceState,
  errorMsg,
  onCreateRoom,
  onJoinRoom,
  onUpdateDuration,
  onStartMatch,
  onLeaveRoom,
  onToggleMic,
  onToggleSpeaker,
  onOpenProfile,
  onOpenModeration,
  onClose,
}) => {
  const [selectedMode, setSelectedMode] = useState<ChampionsMode>(defaultMode);
  const [durationSec, setDurationSec] = useState<number>(120);
  const [joinCode, setJoinCode] = useState('');
  const [copied, setCopied] = useState(false);

  React.useEffect(() => {
    if (open && !room) {
      setSelectedMode(defaultMode);
    }
  }, [open, defaultMode, room]);

  if (!open) return null;

  const isHost = room ? room.hostId === localPlayerId : false;
  const opponent = room?.players.find((p) => p.id !== localPlayerId) ?? null;

  const handleCopyCode = async () => {
    if (!room) return;
    try {
      await navigator.clipboard.writeText(room.code);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleShareCode = async () => {
    if (!room) return;
    const res = await shareChampionsRoomCode(room.code);
    if (res === 'copied') {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    }
  };

  const handleDirectMicClick = () => {
    if (voiceState.micBusy) return;
    onToggleMic();
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[65] bg-[#060B14]/84 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-lg rounded-2xl bg-[#0B1320] border-2 border-[#d4af37] shadow-2xl overflow-hidden text-white">
        {/* Header */}
        <div className="px-4 sm:px-5 py-3.5 bg-[#101A2C] border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Trophy className="w-5 h-5 text-[#ffd700]" />
            <div>
              <h2 className="text-base sm:text-lg font-black text-[#ffd700] leading-tight">
                تحدي الأبطال — لعب ثنائي أونلاين
              </h2>
              <div className="text-[11px] text-slate-300 font-bold flex items-center gap-1.5">
                <Wifi
                  className={`w-3 h-3 ${
                    connectionStatus === 'connected'
                      ? 'text-emerald-400'
                      : connectionStatus === 'connecting'
                        ? 'text-amber-300 animate-pulse'
                        : 'text-sky-300'
                  }`}
                />
                <span>
                  {connectionStatus === 'connected'
                    ? 'متصل وجاهز · غرف بكود ٤ أرقام'
                    : connectionStatus === 'connecting'
                      ? 'جاري تجهيز الاتصال السريع...'
                      : 'جاهز للإنشاء · كود ٤ أرقام فوري'}
                </span>
              </div>
            </div>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                onOpenModeration(
                  opponent
                    ? { playerId: opponent.id, nickname: opponent.nickname, badge: opponent.badge }
                    : null,
                )
              }
              title="حظر وإبلاغ"
              className="px-2.5 py-1.5 rounded-lg bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/50 text-rose-200 text-[11px] font-black flex items-center gap-1"
            >
              <ShieldAlert className="w-3.5 h-3.5" />
              <span>حظر وإبلاغ</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="إغلاق"
              className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="p-4 sm:p-5 space-y-4 max-h-[84vh] overflow-y-auto">
          {/* Player Identity Bar with Quick Edit */}
          <div className="rounded-xl bg-[#111C2E] border border-white/10 px-3.5 py-2.5 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xl shrink-0" aria-hidden="true">
                {profile.badge}
              </span>
              <div className="min-w-0">
                <div className="text-[10px] text-slate-400 font-bold">اسمك وشعارك في التحدي</div>
                <div className="text-sm font-black text-[#ffd700] truncate">{profile.nickname}</div>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenProfile}
              className="shrink-0 px-3 py-1.5 rounded-xl bg-[#ffd700]/15 hover:bg-[#ffd700]/25 border border-[#ffd700]/50 text-[#ffd700] text-xs font-extrabold flex items-center gap-1"
            >
              <UserPen className="w-3.5 h-3.5" />
              <span>تعديل وحفظ</span>
            </button>
          </div>

          {/* Challenge Rules Banner (200 EGP Wager + Optional Mic) */}
          <div className="rounded-xl bg-amber-500/10 border border-amber-400/40 px-3.5 py-2.5 text-xs space-y-1">
            <div className="font-black text-amber-300 flex items-center justify-between gap-2">
              <span>🏆 جائزة تحدي الأبطال: {formatEgp(200)} ج.م</span>
              <span className="text-[11px] text-emerald-300">١ ضد ١</span>
            </div>
            <p className="text-[11px] text-slate-200 leading-relaxed">
              التحدي بالوقت وأعلى إيراد وعدد توصيلات من الزباين (أو الفوز في السباق). يُخصم{' '}
              <strong className="text-rose-300">200 ج.م</strong> من الخاسر وتُضاف{' '}
              <strong className="text-emerald-300">+200 ج.م</strong> للفائز. الميكروفون اختياري ولا يُطلب إذنه إلا عند تشغيله.
            </p>
          </div>

          {errorMsg && (
            <div className="rounded-xl bg-rose-950/90 border border-rose-400/60 px-3.5 py-2.5 text-xs font-bold text-rose-200">
              {errorMsg}
            </div>
          )}

          {!room ? (
            <>
              {/* Section Mode Picker */}
              <div className="space-y-1.5">
                <div className="text-xs font-extrabold text-slate-300">اختر قسم التحدي:</div>
                <div className="grid grid-cols-3 gap-2">
                  {(['taxi_classic', 'superhero', 'race'] as ChampionsMode[]).map((m) => {
                    const info = MODE_LABELS[m];
                    const active = selectedMode === m;
                    return (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSelectedMode(m)}
                        className={`p-2.5 rounded-xl border text-center transition-all ${
                          active
                            ? 'bg-[#ffd700]/20 border-[#ffd700] text-[#ffd700]'
                            : 'bg-[#111C2E] border-white/10 text-slate-200 hover:border-white/25'
                        }`}
                      >
                        <div className="text-xl" aria-hidden="true">
                          {info.icon}
                        </div>
                        <div className="text-[11px] font-black mt-1 leading-tight">{info.title}</div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Duration Picker */}
              <div className="space-y-1.5">
                <div className="text-xs font-extrabold text-slate-300 flex items-center gap-1.5">
                  <Clock className="w-3.5 h-3.5 text-sky-400" />
                  <span>مدة التحدي بالوقت:</span>
                </div>
                <div className="grid grid-cols-3 gap-2">
                  {DURATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.sec}
                      type="button"
                      onClick={() => setDurationSec(opt.sec)}
                      className={`py-2 rounded-xl border text-xs font-black transition-all ${
                        durationSec === opt.sec
                          ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                          : 'bg-[#111C2E] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Create Room Button */}
              <button
                type="button"
                onClick={() => onCreateRoom(selectedMode, durationSec)}
                className="w-full py-3.5 px-4 rounded-xl bg-gradient-to-l from-[#ffd700] to-amber-400 hover:brightness-105 active:scale-[0.98] text-slate-950 font-black text-sm sm:text-base flex items-center justify-center gap-2 transition-transform shadow-lg"
              >
                <Users className="w-5 h-5" />
                <span>إنشاء غرفة تحدي الأبطال (كود ٤ أرقام)</span>
              </button>

              {/* Join Existing 4-Digit Room */}
              <div className="pt-2 border-t border-white/10 space-y-2">
                <div className="text-xs font-extrabold text-slate-300">
                  أو أدخل كود صاحبك (٤ أرقام) — وتفتح اللعبة عند الاثنين في نفس الوقت فوراً:
                </div>
                <div className="flex items-center gap-2">
                  <input
                    type="text"
                    inputMode="numeric"
                    pattern="[0-9]*"
                    maxLength={4}
                    value={joinCode}
                    onChange={(e) => setJoinCode(e.target.value.replace(/\D/g, '').slice(0, 4))}
                    placeholder="مثال: 4829"
                    dir="ltr"
                    className="flex-1 rounded-xl bg-[#111C2E] border border-white/20 focus:border-emerald-400 outline-none px-4 py-3 text-center text-lg font-mono font-black tracking-[0.35em] text-white placeholder:tracking-normal placeholder:text-sm placeholder:text-slate-500"
                  />
                  <button
                    type="button"
                    disabled={joinCode.length !== 4}
                    onClick={() => onJoinRoom(joinCode)}
                    className="px-5 py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-45 text-slate-950 font-black text-sm shrink-0 transition-colors"
                  >
                    دخول وبدء فوري
                  </button>
                </div>
              </div>

              {/* Locked Upcoming Event: Alexandria vs Cairo Online Voice & Camera */}
              <div
                aria-disabled="true"
                className="rounded-xl bg-[#0E1728] border border-amber-400/45 p-3 flex items-center justify-between gap-2.5 opacity-90 cursor-not-allowed select-none"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-10 h-10 rounded-xl bg-amber-500/15 border border-amber-400/55 flex items-center justify-center text-[#ffd700] shrink-0">
                    <Lock className="w-5 h-5" />
                  </div>
                  <div className="min-w-0 space-y-0.5">
                    <div className="text-[10px] font-black text-amber-300 flex items-center gap-1">
                      <Lock className="w-3 h-3" />
                      <span>حدث قريب جداً</span>
                    </div>
                    <div className="text-xs font-black text-white leading-snug">
                      تحدي أبطال الإسكندرية مع أبطال القاهرة
                    </div>
                    <div className="text-[11px] font-bold text-slate-300 flex items-center gap-1.5">
                      <Mic className="w-3 h-3 text-emerald-300" />
                      <Camera className="w-3 h-3 text-sky-300" />
                      <span>أونلاين صوت وكاميرا</span>
                    </div>
                  </div>
                </div>
                <span className="shrink-0 px-2.5 py-1 rounded-lg bg-slate-900 border border-amber-400/40 text-amber-200 text-[10px] font-black flex items-center gap-1">
                  <Lock className="w-3 h-3 text-[#ffd700]" />
                  <span>قريباً</span>
                </span>
              </div>
            </>
          ) : (
            <>
              {/* Active Room Lobby View — Instant Prominent 4-Digit Room Code */}
              <div className="rounded-2xl bg-gradient-to-b from-[#16243B] to-[#0E1828] border-2 border-[#ffd700] p-4 text-center space-y-3 shadow-[0_0_24px_rgba(255,215,0,0.18)]">
                <div className="flex items-center justify-center gap-2 text-xs font-extrabold text-amber-200">
                  <span>كود غرفة تحدي الأبطال ({MODE_LABELS[room.mode].title})</span>
                </div>
                <div className="flex items-center justify-center gap-2" dir="ltr">
                  {room.code.padEnd(4, '0').slice(0, 4).split('').map((digit, idx) => (
                    <span
                      key={idx}
                      className="w-12 h-14 sm:w-14 sm:h-16 rounded-xl bg-[#09111E] border-2 border-[#ffd700]/80 flex items-center justify-center text-3xl sm:text-4xl font-mono font-black text-[#ffd700] shadow-inner"
                    >
                      {digit}
                    </span>
                  ))}
                </div>
                <div className="flex items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleCopyCode}
                    className="px-4 py-2 rounded-xl bg-[#ffd700]/15 hover:bg-[#ffd700]/25 border border-[#ffd700]/50 text-xs font-black text-[#ffd700] flex items-center gap-1.5 transition-colors"
                  >
                    {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />}
                    <span>{copied ? 'تم نسخ الكود!' : 'نسخ كود الغرفة'}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareCode()}
                    className="px-4 py-2 rounded-xl bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-400/50 text-xs font-black text-emerald-200 flex items-center gap-1.5 transition-colors"
                  >
                    <Share2 className="w-4 h-4" />
                    <span>مشاركة الكود</span>
                  </button>
                </div>
                <div className="text-[11px] font-bold text-sky-300">
                  ابعت الـ ٤ أرقام لصاحبك — بمجرد إدخاله الكود تفتح اللعبة عندكم في نفس اللحظة! · المدة: {Math.round(room.durationSec / 60)} دقيقة
                </div>
              </div>

              {/* Host Duration Quick Toggle in Lobby */}
              {isHost && room.status === 'lobby' && (
                <div className="grid grid-cols-3 gap-2">
                  {DURATION_OPTIONS.map((opt) => (
                    <button
                      key={opt.sec}
                      type="button"
                      onClick={() => onUpdateDuration(opt.sec)}
                      className={`py-1.5 rounded-xl border text-xs font-black ${
                        room.durationSec === opt.sec
                          ? 'bg-sky-500/25 border-sky-400 text-sky-200'
                          : 'bg-[#111C2E] border-white/10 text-slate-300'
                      }`}
                    >
                      ⏱ {opt.label}
                    </button>
                  ))}
                </div>
              )}

              {/* 2 Player Slots */}
              <div className="grid grid-cols-2 gap-2.5">
                {[0, 1].map((slotIdx) => {
                  const p = room.players[slotIdx] ?? null;
                  const isMe = p?.id === localPlayerId;
                  return (
                    <div
                      key={slotIdx}
                      className={`rounded-xl p-3 border ${
                        p
                          ? isMe
                            ? 'bg-emerald-950/35 border-emerald-400/50'
                            : 'bg-sky-950/35 border-sky-400/50'
                          : 'bg-[#111C2E]/60 border-dashed border-white/15'
                      }`}
                    >
                      {p ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-xl" aria-hidden="true">
                              {p.badge}
                            </span>
                            <span className="text-[10px] font-black px-2 py-0.5 rounded-md bg-white/10 text-slate-200">
                              {p.isHost ? 'منشئ الغرفة' : 'المتحدي'}
                            </span>
                          </div>
                          <div className="text-xs sm:text-sm font-black text-white truncate">
                            {p.nickname} {isMe ? '(أنت)' : ''}
                          </div>
                          <div className="flex items-center justify-between text-[11px] font-bold">
                            <span className={p.micEnabled ? 'text-emerald-300' : 'text-slate-400'}>
                              {p.micEnabled ? '🎙️ المايك شغال' : '🔇 المايك مغلق'}
                            </span>
                            {!isMe && (
                              <button
                                type="button"
                                onClick={() =>
                                  onOpenModeration({
                                    playerId: p.id,
                                    nickname: p.nickname,
                                    badge: p.badge,
                                  })
                                }
                                className="text-rose-300 hover:text-rose-200 underline text-[10px]"
                              >
                                حظر/إبلاغ
                              </button>
                            )}
                          </div>
                        </div>
                      ) : (
                        <div className="h-full min-h-[74px] flex flex-col items-center justify-center text-center text-slate-400 text-xs font-bold gap-1">
                          <Users className="w-5 h-5 opacity-50" />
                          <span>بانتظار اللاعب الثاني...</span>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Optional Voice Controls (Mic + Speaker) */}
              <div className="rounded-xl bg-[#111C2E] border border-white/10 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs font-bold">
                  <span className="text-slate-200">المحادثة الصوتية (اختيارية):</span>
                  <span className={voiceState.remoteConnected ? 'text-emerald-400' : 'text-slate-400'}>
                    {voiceState.remoteConnected
                      ? 'متصل صوتياً'
                      : opponent
                        ? 'جاري ربط الصوت...'
                        : 'بانتظار اللاعب الثاني'}
                  </span>
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={voiceState.micBusy}
                    onClick={handleDirectMicClick}
                    className={`py-2.5 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                      voiceState.micEnabled
                        ? 'bg-emerald-500 border-emerald-300 text-slate-950'
                        : 'bg-white/10 hover:bg-white/15 border-white/20 text-white'
                    }`}
                  >
                    {voiceState.micEnabled ? <Mic className="w-4 h-4" /> : <MicOff className="w-4 h-4" />}
                    <span>
                      {voiceState.micBusy
                        ? 'جاري التشغيل...'
                        : voiceState.micEnabled
                          ? 'إيقاف الميكروفون'
                          : 'تشغيل الميكروفون'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={onToggleSpeaker}
                    className={`py-2.5 px-3 rounded-xl font-black text-xs flex items-center justify-center gap-1.5 border transition-colors ${
                      voiceState.speakerMuted
                        ? 'bg-rose-500/25 border-rose-400 text-rose-200'
                        : 'bg-white/10 hover:bg-white/15 border-white/20 text-white'
                    }`}
                  >
                    {voiceState.speakerMuted ? (
                      <VolumeX className="w-4 h-4" />
                    ) : (
                      <Volume2 className="w-4 h-4" />
                    )}
                    <span>{voiceState.speakerMuted ? 'السماعة مكتومة' : 'سماع المنافس'}</span>
                  </button>
                </div>
                {voiceState.error && (
                  <div
                    role="alert"
                    className="rounded-lg bg-rose-950/85 border border-rose-400/60 px-2.5 py-2 text-[11px] font-bold text-rose-200 leading-relaxed break-words space-y-2"
                  >
                    <div>{voiceState.error}</div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={handleDirectMicClick}
                        className="px-2.5 py-1 rounded-lg bg-amber-400/20 hover:bg-amber-400/30 border border-amber-300/60 text-amber-200 text-[10px] font-black"
                      >
                        إعادة المحاولة
                      </button>
                      {canOpenNativeAndroidSettings() && (
                        <button
                          type="button"
                          onClick={openNativeAndroidAppSettings}
                          className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 border border-white/25 text-white text-[10px] font-black"
                        >
                          فتح إعدادات التطبيق
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {/* Start / Waiting & Leave Actions */}
              <div className="flex items-center gap-2">
                {isHost ? (
                  <button
                    type="button"
                    disabled={room.players.length < 2}
                    onClick={onStartMatch}
                    className="flex-1 py-3.5 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 disabled:opacity-45 text-slate-950 font-black text-sm sm:text-base flex items-center justify-center gap-2 shadow-lg"
                  >
                    <Play className="w-5 h-5 fill-current" />
                    <span>
                      {room.players.length < 2 ? 'بانتظار دخول المنافس...' : 'ابدأ تحدي الأبطال!'}
                    </span>
                  </button>
                ) : (
                  <div className="flex-1 py-3 px-4 rounded-xl bg-sky-500/15 border border-sky-400/40 text-sky-200 font-black text-xs sm:text-sm text-center">
                    بانتظار منشئ الغرفة لبدء التحدي...
                  </div>
                )}

                <button
                  type="button"
                  onClick={onLeaveRoom}
                  className="px-4 py-3.5 rounded-xl bg-rose-600/25 hover:bg-rose-600/40 border border-rose-400/50 text-rose-200 font-black text-xs sm:text-sm flex items-center gap-1.5 shrink-0"
                >
                  <LogOut className="w-4 h-4" />
                  <span>خروج</span>
                </button>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
