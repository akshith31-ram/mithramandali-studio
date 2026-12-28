import React, { useState } from 'react';
import { Lock } from 'lucide-react';
import { setStudioPin } from '@/lib/api';

interface StudioPinLockProps {
  onUnlocked: () => void;
}

/**
 * Clean dark Mandali Gold Studio PIN Lock screen.
 * Shown ONLY when running in cloud mode (STUDIO_RUNTIME=cloud) and backend returns 401.
 * Desktop offline mode NEVER renders this screen.
 */
export const StudioPinLock: React.FC<StudioPinLockProps> = ({ onUnlocked }) => {
  const [pin, setPin] = useState('');
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = pin.trim();
    if (!clean) {
      setError('Enter your Studio Access PIN.');
      return;
    }
    setChecking(true);
    setError('');
    try {
      setStudioPin(clean);
      const base = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');
      const resp = await fetch(`${base}/api/projects`, {
        headers: { 'X-Studio-Pin': clean },
      });
      if (resp.status === 401) {
        setStudioPin('');
        setError('Invalid PIN. Please try again.');
        return;
      }
      onUnlocked();
    } catch {
      setError('Could not reach Studio server.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[10000] flex items-center justify-center bg-[#0A0B0E] p-4 text-[#F5F2EB]"
      data-testid="studio-pin-lock"
    >
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-2xl border border-[#D4AF37]/30 bg-[#12141A] p-6 shadow-2xl space-y-5"
      >
        <div className="flex flex-col items-center text-center gap-2">
          <img
            src="/brand_logo.png"
            alt="Mithramandali Studio"
            className="h-14 w-auto object-contain"
          />
          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.18em] text-[#D4AF37]">
            <Lock className="w-3.5 h-3.5" /> Cloud Studio Access
          </div>
          <p className="text-xs text-zinc-400">
            Enter your Studio PIN to unlock synced projects.
          </p>
        </div>

        <div className="space-y-2">
          <input
            type="password"
            inputMode="numeric"
            autoFocus
            value={pin}
            onChange={(e) => setPin(e.target.value)}
            placeholder="••••••"
            aria-label="Studio Access PIN"
            className="w-full h-11 rounded-xl border border-white/15 bg-black/35 px-4 text-center font-mono text-lg tracking-[0.35em] text-[#F5F2EB] focus:outline-none focus:border-[#D4AF37]"
          />
          {error && <p className="text-center text-xs text-red-400">{error}</p>}
        </div>

        <button
          type="submit"
          disabled={checking}
          className="w-full h-10 rounded-xl bg-[#D4AF37] text-[#111215] text-sm font-semibold hover:bg-[#E0BE4C] disabled:opacity-50 cursor-pointer transition-colors"
        >
          {checking ? 'Verifying…' : 'Unlock Studio'}
        </button>
      </form>
    </div>
  );
};
