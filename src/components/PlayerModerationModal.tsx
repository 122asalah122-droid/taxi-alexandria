import React, { useState } from 'react';
import { Ban, CheckCircle2, Flag, ShieldAlert, Trash2, X } from 'lucide-react';
import { BlockedPlayerEntry, ReportReasonId } from '../game/types';

interface PlayerModerationModalProps {
  open: boolean;
  target: { playerId: string; nickname: string; badge: string } | null;
  blockedPlayers: BlockedPlayerEntry[];
  onBlockPlayer: (target: { playerId: string; nickname: string; badge: string }) => void;
  onUnblockPlayer: (playerId: string) => void;
  onSubmitReport: (
    target: { playerId: string; nickname: string; badge: string },
    reason: ReportReasonId,
    note: string,
  ) => Promise<{ ok: boolean; error?: string }>;
  onClose: () => void;
}

const REPORT_REASONS: Array<{ id: ReportReasonId; label: string }> = [
  { id: 'voice_abuse', label: 'ألفاظ مسيئة أو إزعاج في الميكروفون' },
  { id: 'cheating', label: 'غش أو تلاعب في التحدي' },
  { id: 'harassment', label: 'مضايقة أو سلوك غير رياضي' },
  { id: 'inappropriate_name', label: 'اسم مستعار غير لائق' },
];

export const PlayerModerationModal: React.FC<PlayerModerationModalProps> = ({
  open,
  target,
  blockedPlayers,
  onBlockPlayer,
  onUnblockPlayer,
  onSubmitReport,
  onClose,
}) => {
  const [reason, setReason] = useState<ReportReasonId>('voice_abuse');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!open) return null;

  const isAlreadyBlocked = target
    ? blockedPlayers.some((b) => b.playerId === target.playerId)
    : false;

  const handleSendReport = async () => {
    if (!target || busy) return;
    setBusy(true);
    setErrorMsg(null);
    setStatusMsg(null);
    const res = await onSubmitReport(target, reason, note.trim());
    setBusy(false);
    if (res.ok) {
      setStatusMsg('تم إرسال البلاغ بنجاح — شكراً لمساعدتك في الحفاظ على متعة اللعب.');
      setNote('');
    } else {
      setErrorMsg(res.error ?? 'تعذر إرسال البلاغ حالياً.');
    }
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[75] bg-[#060B14]/84 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <div className="w-full max-w-md rounded-2xl bg-[#0B1320] border-2 border-rose-500 shadow-2xl overflow-hidden text-white">
        <div className="px-5 py-4 bg-[#14111E] border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldAlert className="w-5 h-5 text-rose-400" />
            <h2 className="text-base sm:text-lg font-black text-rose-300">حظر وإبلاغ عن لاعب</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 rounded-lg bg-white/10 hover:bg-white/20 flex items-center justify-center text-white"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {target ? (
            <>
              <div className="rounded-xl bg-[#131F33] border border-white/10 px-4 py-3 flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <span className="text-2xl" aria-hidden="true">
                    {target.badge}
                  </span>
                  <div>
                    <div className="text-[11px] text-slate-400 font-bold">اللاعب المستهدف</div>
                    <div className="text-sm font-black text-white">{target.nickname}</div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    if (isAlreadyBlocked) {
                      onUnblockPlayer(target.playerId);
                      setStatusMsg(`تم إلغاء حظر ${target.nickname}.`);
                    } else {
                      onBlockPlayer(target);
                      setStatusMsg(`تم حظر ${target.nickname} وكتم صوته فوراً.`);
                    }
                  }}
                  className={`px-3 py-2 rounded-xl text-xs font-black flex items-center gap-1.5 transition-colors ${
                    isAlreadyBlocked
                      ? 'bg-emerald-500/20 border border-emerald-400 text-emerald-200 hover:bg-emerald-500/30'
                      : 'bg-rose-600 hover:bg-rose-500 text-white'
                  }`}
                >
                  <Ban className="w-3.5 h-3.5" />
                  <span>{isAlreadyBlocked ? 'إلغاء الحظر' : 'حظر وكتم الصوت'}</span>
                </button>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-extrabold text-slate-200 flex items-center gap-1.5">
                  <Flag className="w-3.5 h-3.5 text-amber-400" />
                  <span>سبب الإبلاغ:</span>
                </div>
                <div className="space-y-1.5">
                  {REPORT_REASONS.map((r) => (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => setReason(r.id)}
                      className={`w-full text-right px-3.5 py-2.5 rounded-xl border text-xs font-bold transition-colors ${
                        reason === r.id
                          ? 'bg-rose-500/20 border-rose-400 text-rose-100'
                          : 'bg-[#111C2E] border-white/10 text-slate-300 hover:border-white/25'
                      }`}
                    >
                      {r.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1.5">
                <label htmlFor="mp-report-note" className="block text-xs font-bold text-slate-300">
                  ملاحظة إضافية (اختياري)
                </label>
                <textarea
                  id="mp-report-note"
                  rows={2}
                  maxLength={180}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="اكتب تفاصيل مختصرة إن وجدت..."
                  className="w-full rounded-xl bg-[#111C2E] border border-white/15 focus:border-rose-400 outline-none px-3 py-2 text-xs text-white placeholder:text-slate-500 resize-none"
                />
              </div>

              <button
                type="button"
                disabled={busy}
                onClick={handleSendReport}
                className="w-full py-3 rounded-xl bg-amber-400 hover:bg-amber-300 disabled:opacity-60 text-slate-950 font-black text-sm flex items-center justify-center gap-2"
              >
                <Flag className="w-4 h-4" />
                <span>{busy ? 'جاري إرسال البلاغ...' : 'إرسال البلاغ الآن'}</span>
              </button>
            </>
          ) : (
            <div className="rounded-xl bg-[#111C2E] border border-white/10 p-4 text-center text-xs text-slate-300">
              لا يوجد لاعب منافس نشط حالياً. يمكنك إدارة قائمة المحظورين أدناه أو الإبلاغ عن أي لاعب عند الدخول في تحدي الأبطال.
            </div>
          )}

          {statusMsg && (
            <div className="rounded-xl bg-emerald-950/90 border border-emerald-400/60 px-3.5 py-2.5 text-xs font-bold text-emerald-200 flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="rounded-xl bg-rose-950/90 border border-rose-400/60 px-3.5 py-2.5 text-xs font-bold text-rose-200">
              {errorMsg}
            </div>
          )}

          {/* Blocked Players Management */}
          <div className="pt-2 border-t border-white/10 space-y-2">
            <div className="text-xs font-extrabold text-slate-300">
              قائمة المحظورين ({blockedPlayers.length})
            </div>
            {blockedPlayers.length === 0 ? (
              <p className="text-[11px] text-slate-400">لا يوجد لاعبون محظورون حالياً.</p>
            ) : (
              <div className="space-y-1.5">
                {blockedPlayers.map((entry) => (
                  <div
                    key={entry.playerId}
                    className="rounded-xl bg-[#111C2E] border border-white/10 px-3 py-2 flex items-center justify-between gap-2 text-xs"
                  >
                    <div className="flex items-center gap-2">
                      <span aria-hidden="true">{entry.badge}</span>
                      <span className="font-bold text-white">{entry.nickname}</span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onUnblockPlayer(entry.playerId)}
                      className="px-2.5 py-1 rounded-lg bg-white/10 hover:bg-white/20 text-slate-200 font-bold text-[11px] flex items-center gap-1"
                    >
                      <Trash2 className="w-3 h-3" />
                      <span>إلغاء</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
