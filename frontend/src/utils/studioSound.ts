const BOOT_SOUND_KEY = 'mm_boot_sound_enabled';
const BOOT_SOUND_EVENT = 'studio:boot-sound-change';

let hasPlayedThisSession = false;

export function isBootSoundEnabled(): boolean {
  try {
    const raw = localStorage.getItem(BOOT_SOUND_KEY);
    if (raw === null) return true;
    return raw !== '0' && raw !== 'false';
  } catch {
    return true;
  }
}

export function setBootSoundEnabled(enabled: boolean): void {
  try {
    localStorage.setItem(BOOT_SOUND_KEY, enabled ? '1' : '0');
    window.dispatchEvent(new CustomEvent(BOOT_SOUND_EVENT, { detail: { enabled } }));
  } catch {
    // ignore storage errors
  }
}

export function subscribeBootSound(cb: (enabled: boolean) => void): () => void {
  const handler = (e: Event) => {
    const custom = e as CustomEvent<{ enabled?: boolean }>;
    cb(typeof custom.detail?.enabled === 'boolean' ? custom.detail.enabled : isBootSoundEnabled());
  };
  window.addEventListener(BOOT_SOUND_EVENT, handler);
  return () => window.removeEventListener(BOOT_SOUND_EVENT, handler);
}

/**
 * Synthesizes a subtle, crisp ~180ms cinema slate snap + warm sub-bass thump
 * via the Web Audio API. Zero external audio files required.
 */
export function playClapperBootSound(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;
    const ctx = new AudioCtx();
    if (ctx.state === 'suspended') {
      ctx.resume().catch(() => {});
      if (ctx.state === 'suspended') {
        ctx.close().catch(() => {});
        return false;
      }
    }

    const now = ctx.currentTime;
    const master = ctx.createGain();
    master.gain.setValueAtTime(0.18, now);
    master.connect(ctx.destination);

    // 1. Soft warm sub-bass thump (95Hz -> 42Hz over ~180ms)
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(95, now);
    sub.frequency.exponentialRampToValueAtTime(42, now + 0.16);
    subGain.gain.setValueAtTime(0.001, now);
    subGain.gain.linearRampToValueAtTime(0.75, now + 0.012);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + 0.18);
    sub.connect(subGain);
    subGain.connect(master);
    sub.start(now);
    sub.stop(now + 0.19);

    // 2. Crisp short wooden clapperboard snap (filtered noise burst ~35ms)
    const sampleCount = Math.floor(ctx.sampleRate * 0.04);
    const buffer = ctx.createBuffer(1, sampleCount, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < sampleCount; i++) {
      const env = Math.pow(1 - i / sampleCount, 3.2);
      data[i] = (Math.random() * 2 - 1) * env;
    }
    const noise = ctx.createBufferSource();
    noise.buffer = buffer;

    const band = ctx.createBiquadFilter();
    band.type = 'bandpass';
    band.frequency.setValueAtTime(1650, now);
    band.Q.setValueAtTime(2.4, now);

    const snapGain = ctx.createGain();
    snapGain.gain.setValueAtTime(0.55, now);
    snapGain.gain.exponentialRampToValueAtTime(0.001, now + 0.04);

    noise.connect(band);
    band.connect(snapGain);
    snapGain.connect(master);
    noise.start(now);
    noise.stop(now + 0.042);

    window.setTimeout(() => {
      ctx.close().catch(() => {});
    }, 320);
    return true;
  } catch {
    return false;
  }
}

export function playBootSoundOnce(): () => void {
  if (hasPlayedThisSession || !isBootSoundEnabled()) {
    return () => {};
  }
  const played = playClapperBootSound();
  if (played) {
    hasPlayedThisSession = true;
    return () => {};
  }
  // If WebView2 suspended AudioContext, retry silently on first user gesture
  const unlock = () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
    if (!hasPlayedThisSession && isBootSoundEnabled()) {
      if (playClapperBootSound()) {
        hasPlayedThisSession = true;
      }
    }
  };
  window.addEventListener('pointerdown', unlock, { once: true, passive: true });
  window.addEventListener('keydown', unlock, { once: true, passive: true });
  return () => {
    window.removeEventListener('pointerdown', unlock);
    window.removeEventListener('keydown', unlock);
  };
}
