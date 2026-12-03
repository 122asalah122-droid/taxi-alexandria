import React from 'react';
import { Mic, ShieldCheck, X } from 'lucide-react';
import {
  canOpenNativeAndroidSettings,
  openNativeAndroidAppSettings,
  requestAndroidMicrophoneStream,
  VoiceUiState,
} from '../game/multiplayerClient';

interface MicPermissionModalProps {
  open: boolean;
  voiceState: VoiceUiState;
  onGrantAndEnable: (streamPromise?: Promise<MediaStream>, syncError?: unknown) => void;
  onClose: () => void;
}

/**
 * In-app Android Microphone Permission Dialog (Google Play Prominent Disclosure compliant).
 * Opens directly inside the app when the player taps the microphone button for the first time,
 * and invokes `requestAndroidMicrophoneStream()` synchronously on tap of "سماح وتشغيل الميكروفون".
 */
export const MicPermissionModal: React.FC<MicPermissionModalProps> = ({
  open,
  voiceState,
  onGrantAndEnable,
  onClose,
}) => {
  if (!open) return null;

  const handleAllowClick = () => {
    if (voiceState.micBusy) return;
    // Call Android permission bridge + getUserMedia({ audio: true }) IMMEDIATELY as line 1 of onClick
    const { streamPromise, syncError } = requestAndroidMicrophoneStream();
    onGrantAndEnable(streamPromise, syncError);
  };

  const hasNativeSettings = canOpenNativeAndroidSettings();

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[90] bg-[#040811]/85 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-sm rounded-2xl bg-[#0D1626] border-2 border-[#ffd700] shadow-2xl overflow-hidden text-white">
        {/* Top Header */}
        <div className="px-4 py-3 bg-[#132036] border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-full bg-emerald-500/20 border border-emerald-400/60 flex items-center justify-center text-emerald-300">
              <Mic className="w-4 h-4" />
            </div>
            <h3 className="text-sm sm:text-base font-black text-[#ffd700]">
              إذن الميكروفون داخل التطبيق
            </h3>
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

        {/* Body */}
        <div className="p-4 space-y-3.5">
          <div className="flex items-start gap-2.5 rounded-xl bg-[#121F35] border border-white/10 p-3">
            <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs text-slate-200 leading-relaxed">
              <p className="font-black text-white">
                هل تسمح لتطبيق «تكس الإسكندرية» باستخدام الميكروفون؟
              </p>
              <p className="text-[11px] text-slate-300">
                يُستخدم الميكروفون فقط للتحدث الصوتي المباشر مع منافسك داخل غرفة «تحدي الأبطال» (بدون كاميرا وبدون تسجيل). الإذن اختياري ويمكنك إيقافه أو رفضه في أي وقت.
              </p>
            </div>
          </div>

          {voiceState.error && (
            <div
              role="alert"
              className="rounded-xl bg-rose-950/90 border border-rose-400/60 px-3 py-2.5 text-[11px] font-bold text-rose-200 leading-relaxed break-words"
            >
              {voiceState.error}
            </div>
          )}

          {/* Action Buttons */}
          <div className="flex flex-col gap-2">
            <button
              type="button"
              disabled={voiceState.micBusy}
              onClick={handleAllowClick}
              className="w-full py-3 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-60 active:scale-[0.98] text-slate-950 font-black text-sm flex items-center justify-center gap-2 transition-transform shadow-lg"
            >
              <Mic className="w-4 h-4" />
              <span>
                {voiceState.micBusy
                  ? 'جاري تفعيل الميكروفون...'
                  : voiceState.error
                    ? 'سماح الآن (إعادة المحاولة)'
                    : 'سماح وتشغيل الميكروفون'}
              </span>
            </button>

            {voiceState.error && hasNativeSettings && (
              <button
                type="button"
                onClick={openNativeAndroidAppSettings}
                className="w-full py-2.5 px-4 rounded-xl bg-amber-500/20 hover:bg-amber-500/30 border border-amber-400/60 text-amber-200 font-black text-xs"
              >
                فتح أذونات التطبيق على أندرويد
              </button>
            )}

            <button
              type="button"
              onClick={onClose}
              className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-slate-200 font-bold text-xs"
            >
              ليس الآن (اللعب بدون ميكروفون)
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
