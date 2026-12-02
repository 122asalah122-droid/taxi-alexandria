import React, { useEffect, useState } from 'react';
import { Ban, Flag, ShieldAlert, UserX, VolumeX, X } from 'lucide-react';
import { MultiplayerPlayerInfo, ReportReasonId } from '../game/types';

export const REPORT_REASONS: { id: ReportReasonId; label: string }[] = [
  { id: 'abusive_voice', label: 'ألفاظ غير لائقة في الميكروفون' },
  { id: 'harassment', label: 'إزعاج أو مضايقة متكررة' },
  { id: 'cheating', label: 'غش أو تلاعب أثناء اللعب' },
  { id: 'sabotage', label: 'تخريب السباق أو الصدم المتعمد' },
  { id: 'inappropriate_name', label: 'اسم لاعب غير لائق' },
];

interface PlayerModerationModalProps {
  target: MultiplayerPlayerInfo | null;
  initialAction?: 'block' | 'report';
  isHost: boolean;
  isBlocked: boolean;
  onClose: () => void;
  onBlock: (targetId: string) => void;
  onUnblock: (targetId: string) => void;
  onBanFromRoom: (targetId: string) => void;
  onReport: (params: {
    targetId: string;
    reason: ReportReasonId;
    details: string;
    alsoBlock: boolean;
    alsoBan: boolean;
  }) => void;
}

export const PlayerModerationModal: React.FC<PlayerModerationModalProps> = ({
  target,
  initialAction = 'report',
  isHost,
  isBlocked,
  onClose,
  onBlock,
  onUnblock,
  onBanFromRoom,
  onReport,
}) => {
  const [tab, setTab] = useState<'block' | 'report'>(initialAction);
  const [reason, setReason] = useState<ReportReasonId>('abusive_voice');
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(true);
  const [alsoBan, setAlsoBan] = useState(false);

  useEffect(() => {
    if (target) {
      setTab(initialAction);
      setReason('abusive_voice');
      setDetails('');
      setAlsoBlock(true);
      setAlsoBan(false);
    }
  }, [target, initialAction]);

  if (!target) return null;

  return (
    <div
      className="fixed inset-0 z-[70] bg-black/82 flex items-center justify-center p-3 sm:p-5 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="حظر أو إبلاغ عن لاعب"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0B111A] border-2 border-rose-500/70 shadow-2xl p-4 sm:p-5 space-y-4 my-auto">
        {/* Header */}
        <div className="flex items-start justify-between gap-2 border-b border-white/10 pb-3">
          <div className="flex items-center gap-2 min-w-0">
            <span className="w-9 h-9 rounded-xl bg-rose-500/15 border border-rose-400/40 flex items-center justify-center text-rose-300 shrink-0">
              <ShieldAlert className="w-5 h-5" />
            </span>
            <div className="min-w-0">
              <h3 className="text-base sm:text-lg font-black text-white truncate">
                إجراءات ضد: {target.name}
              </h3>
              <p className="text-[11px] text-slate-400">
                اختر حظر اللاعب أو إرسال إبلاغ فوري عنه
              </p>
            </div>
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

        {/* Mode Switcher: Block vs Report */}
        <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-[#121926] border border-white/10">
          <button
            type="button"
            onClick={() => setTab('block')}
            className={`py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-colors ${
              tab === 'block'
                ? 'bg-rose-500 text-white'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Ban className="w-3.5 h-3.5" />
            <span>حظر اللاعب</span>
          </button>
          <button
            type="button"
            onClick={() => setTab('report')}
            className={`py-2 rounded-lg text-xs font-black flex items-center justify-center gap-1.5 transition-colors ${
              tab === 'report'
                ? 'bg-amber-400 text-slate-950'
                : 'text-slate-300 hover:bg-white/5'
            }`}
          >
            <Flag className="w-3.5 h-3.5" />
            <span>إبلاغ عن لاعب</span>
          </button>
        </div>

        {tab === 'block' ? (
          <div className="space-y-3">
            <div className="p-3 rounded-xl bg-[#121926] border border-white/10 text-xs text-slate-300 leading-relaxed">
              عند حظر اللاعب يتم كتم صوت الميكروفون الخاص به ومنع وصول إشاراته إليك فوراً.
              {isHost && (
                <span className="block text-rose-300 font-bold mt-1">
                  وبصفتك صاحب الغرفة، يمكنك أيضاً حظره وطرده نهائياً من دخول هذه الغرفة.
                </span>
              )}
            </div>

            {isBlocked ? (
              <button
                type="button"
                onClick={() => {
                  onUnblock(target.id);
                  onClose();
                }}
                className="w-full py-3 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-black text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <span>إلغاء حظر {target.name} وفتح صوته</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  onBlock(target.id);
                  onClose();
                }}
                className="w-full py-3 rounded-xl bg-rose-500/20 hover:bg-rose-500/30 border border-rose-400/60 text-rose-200 font-black text-sm flex items-center justify-center gap-2 transition-colors"
              >
                <VolumeX className="w-4 h-4" />
                <span>حظر اللاعب وكتم صوته لديّ</span>
              </button>
            )}

            {isHost && (
              <button
                type="button"
                onClick={() => {
                  onBanFromRoom(target.id);
                  onClose();
                }}
                className="w-full py-3 rounded-xl bg-rose-600 hover:bg-rose-500 text-white font-black text-sm flex items-center justify-center gap-2 shadow-lg transition-colors"
              >
                <UserX className="w-4 h-4" />
                <span>حظر وطرد نهائي من الغرفة (صاحب الغرفة)</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1.5">
              <div className="text-xs font-bold text-slate-200">سبب الإبلاغ</div>
              <div className="space-y-1.5">
                {REPORT_REASONS.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setReason(item.id)}
                    className={`w-full px-3 py-2 rounded-xl border text-right text-xs font-bold transition-colors ${
                      reason === item.id
                        ? 'bg-amber-400/20 border-amber-400 text-amber-200'
                        : 'bg-[#121926] border-white/10 text-slate-300 hover:border-white/25'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-bold text-slate-300">
                تفاصيل إضافية (اختياري)
              </label>
              <textarea
                rows={2}
                maxLength={200}
                value={details}
                onChange={(e) => setDetails(e.target.value)}
                placeholder="اكتب ملاحظة مختصرة عن المخالفة..."
                className="w-full px-3 py-2 rounded-xl bg-[#121926] border border-white/15 focus:border-amber-400 text-white text-xs outline-none resize-none"
              />
            </div>

            <label className="flex items-center gap-2 text-xs font-bold text-slate-200 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={alsoBlock}
                onChange={(e) => setAlsoBlock(e.target.checked)}
                className="w-4 h-4 accent-rose-500 rounded"
              />
              <span>حظر اللاعب وكتم صوته تلقائياً بعد الإبلاغ</span>
            </label>

            {isHost && (
              <label className="flex items-center gap-2 text-xs font-bold text-rose-300 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={alsoBan}
                  onChange={(e) => setAlsoBan(e.target.checked)}
                  className="w-4 h-4 accent-rose-600 rounded"
                />
                <span>طرد وحظر اللاعب نهائياً من الغرفة أيضاً</span>
              </label>
            )}

            <button
              type="button"
              onClick={() => {
                onReport({
                  targetId: target.id,
                  reason,
                  details: details.trim(),
                  alsoBlock,
                  alsoBan: isHost && alsoBan,
                });
                onClose();
              }}
              className="w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 text-slate-950 font-black text-sm flex items-center justify-center gap-2 shadow-lg transition-colors"
            >
              <Flag className="w-4 h-4" />
              <span>إرسال الإبلاغ الآن</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
