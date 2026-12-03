import React, { useEffect, useState } from 'react';
import { Check, Save, User, X } from 'lucide-react';
import { DEFAULT_PLAYER_PROFILE, PLAYER_BADGE_OPTIONS } from '../game/data';
import { PlayerProfile } from '../game/types';

interface PlayerProfileModalProps {
  open: boolean;
  profile: PlayerProfile;
  onSave: (profile: PlayerProfile) => void;
  onClose: () => void;
}

export const PlayerProfileModal: React.FC<PlayerProfileModalProps> = ({
  open,
  profile,
  onSave,
  onClose,
}) => {
  const [nickname, setNickname] = useState(profile.nickname || DEFAULT_PLAYER_PROFILE.nickname);
  const [badge, setBadge] = useState(profile.badge || DEFAULT_PLAYER_PROFILE.badge);
  const [savedNotice, setSavedNotice] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setNickname(profile.nickname || DEFAULT_PLAYER_PROFILE.nickname);
      setBadge(profile.badge || DEFAULT_PLAYER_PROFILE.badge);
      setSavedNotice(false);
      setErrorMsg(null);
    }
  }, [open, profile.nickname, profile.badge]);

  if (!open) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = nickname.replace(/[<>&"'`]/g, '').trim().slice(0, 18);
    if (cleaned.length < 2) {
      setErrorMsg('اكتب اسماً مستعاراً من حرفين على الأقل.');
      return;
    }
    setErrorMsg(null);
    onSave({ nickname: cleaned, badge });
    setSavedNotice(true);
    window.setTimeout(() => {
      setSavedNotice(false);
      onClose();
    }, 750);
  };

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-[70] bg-[#060B14]/82 flex items-center justify-center p-3 sm:p-4 overflow-y-auto"
    >
      <form
        onSubmit={handleSave}
        className="w-full max-w-md rounded-2xl bg-[#0B1320] border-2 border-[#d4af37] shadow-2xl overflow-hidden text-white"
      >
        <div className="px-5 py-4 bg-[#101A2C] border-b border-white/10 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <User className="w-5 h-5 text-[#ffd700]" />
            <h2 className="text-base sm:text-lg font-black text-[#ffd700]">
              الاسم المستعار والشعار
            </h2>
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

        <div className="p-5 space-y-4">
          {/* Live Preview */}
          <div className="rounded-xl bg-[#131F33] border border-[#d4af37]/40 px-4 py-3 flex items-center justify-between">
            <span className="text-xs font-bold text-slate-300">شكلك أمام اللاعبين:</span>
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-[#0B1320] border border-[#ffd700]/60">
              <span className="text-xl" aria-hidden="true">
                {badge}
              </span>
              <span className="font-black text-sm text-[#ffd700]">
                {nickname.trim() || DEFAULT_PLAYER_PROFILE.nickname}
              </span>
            </div>
          </div>

          {/* Nickname Input */}
          <div className="space-y-1.5">
            <label htmlFor="alex-player-nickname" className="block text-xs font-extrabold text-slate-200">
              اكتب اسمك المستعار (٢ إلى ١٨ حرف)
            </label>
            <input
              id="alex-player-nickname"
              type="text"
              maxLength={18}
              value={nickname}
              onChange={(e) => {
                setNickname(e.target.value);
                setErrorMsg(null);
              }}
              placeholder="مثال: أسطورة الكورنيش"
              className="w-full rounded-xl bg-[#111C2E] border border-white/20 focus:border-[#ffd700] outline-none px-3.5 py-2.5 text-sm font-bold text-white placeholder:text-slate-400"
            />
            {errorMsg && <p className="text-xs font-bold text-rose-400">{errorMsg}</p>}
          </div>

          {/* Badge Selector */}
          <div className="space-y-2">
            <div className="text-xs font-extrabold text-slate-200">اختر الشعار بجانب اسمك:</div>
            <div className="grid grid-cols-4 gap-2">
              {PLAYER_BADGE_OPTIONS.map((item) => {
                const selected = badge === item.icon;
                return (
                  <button
                    key={item.icon}
                    type="button"
                    onClick={() => setBadge(item.icon)}
                    className={`py-2 px-1.5 rounded-xl border text-center transition-all flex flex-col items-center gap-0.5 ${
                      selected
                        ? 'bg-[#ffd700]/20 border-[#ffd700] text-[#ffd700] scale-[1.03]'
                        : 'bg-[#111C2E] border-white/10 text-slate-200 hover:border-white/30'
                    }`}
                  >
                    <span className="text-xl leading-none" aria-hidden="true">
                      {item.icon}
                    </span>
                    <span className="text-[10px] font-bold truncate max-w-full">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Save Button */}
          <button
            type="submit"
            className="w-full py-3 px-4 rounded-xl bg-emerald-400 hover:bg-emerald-300 active:scale-[0.98] text-slate-950 font-black text-sm sm:text-base flex items-center justify-center gap-2 transition-transform shadow-lg"
          >
            {savedNotice ? (
              <>
                <Check className="w-5 h-5" />
                <span>تم الحفظ بنجاح!</span>
              </>
            ) : (
              <>
                <Save className="w-4 h-4" />
                <span>حفظ الاسم والشعار</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
};
