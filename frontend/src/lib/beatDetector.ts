/**
 * 100% Offline Audio Beat, Drop & Drum-Hit Detector.
 * Uses pure Web Audio API energy-flux & local adaptive peak picking (zero network calls / zero paid APIs).
 * Works reliably inside Windows WebView2, Chrome, and Mobile PWA regardless of ESM quirks.
 */

export type BeatSensitivity = 'major' | 'all';

export interface DetectedBeatMarker {
  timecode_sec: number;
  strength: number; // normalized 0..1
  marker_type: 'drop' | 'drum';
  label: string;
  color: string;
}

export interface BeatDetectionResult {
  bpm: number;
  duration_sec: number;
  beats: DetectedBeatMarker[];
}

export async function analyzeAudioBufferBeats(
  audioBuffer: AudioBuffer,
  sensitivity: BeatSensitivity = 'major'
): Promise<BeatDetectionResult> {
  const sampleRate = audioBuffer.sampleRate;
  const totalSamples = audioBuffer.length;
  const duration_sec = totalSamples / sampleRate;
  const channels = audioBuffer.numberOfChannels;

  // Mix down to mono Float32Array
  const mono = new Float32Array(totalSamples);
  for (let c = 0; c < channels; c++) {
    const ch = audioBuffer.getChannelData(c);
    for (let i = 0; i < totalSamples; i++) {
      mono[i] += ch[i] / channels;
    }
  }

  // Short-time energy envelope (~23ms frames, ~11.5ms hop)
  const frameSize = 1024;
  const hopSize = 512;
  const numFrames = Math.max(0, Math.floor((totalSamples - frameSize) / hopSize));
  if (numFrames < 8) {
    return { bpm: 0, duration_sec, beats: [] };
  }

  const energies = new Float32Array(numFrames);
  let maxEnergy = 0.00001;
  for (let f = 0; f < numFrames; f++) {
    const offset = f * hopSize;
    let sum = 0;
    for (let i = 0; i < frameSize; i++) {
      const s = mono[offset + i];
      sum += s * s;
    }
    const rms = Math.sqrt(sum / frameSize);
    energies[f] = rms;
    if (rms > maxEnergy) maxEnergy = rms;
  }

  // Half-wave rectified energy flux (sharp percussive transients & drops)
  const flux = new Float32Array(numFrames);
  let maxFlux = 0.00001;
  for (let f = 1; f < numFrames; f++) {
    const diff = energies[f] - energies[f - 1];
    flux[f] = diff > 0 ? diff : 0;
    if (flux[f] > maxFlux) maxFlux = flux[f];
  }

  // Adaptive local mean + threshold peak picking
  const windowHalf = 22; // ~250ms each side
  const minGapFrames =
    sensitivity === 'major'
      ? Math.max(8, Math.round((0.85 * sampleRate) / hopSize)) // >=0.85s between major drops
      : Math.max(4, Math.round((0.24 * sampleRate) / hopSize)); // >=0.24s between drum hits
  const multiplier = sensitivity === 'major' ? 2.45 : 1.55;
  const minAbsNorm = sensitivity === 'major' ? 0.34 : 0.16;

  const rawPeaks: Array<{ frame: number; time: number; norm: number; energyNorm: number }> = [];
  let lastPeakFrame = -minGapFrames;

  for (let f = 2; f < numFrames - 2; f++) {
    const val = flux[f];
    if (val <= flux[f - 1] || val < flux[f + 1]) continue;

    const start = Math.max(0, f - windowHalf);
    const end = Math.min(numFrames - 1, f + windowHalf);
    let mean = 0;
    for (let j = start; j <= end; j++) mean += flux[j];
    mean /= end - start + 1;

    const norm = val / maxFlux;
    const energyNorm = energies[f] / maxEnergy;
    if (val > mean * multiplier && norm >= minAbsNorm && f - lastPeakFrame >= minGapFrames) {
      rawPeaks.push({
        frame: f,
        time: (f * hopSize) / sampleRate,
        norm,
        energyNorm,
      });
      lastPeakFrame = f;
    }
  }

  // Estimate BPM from median inter-onset interval (clamped 60..190 BPM)
  const intervals: number[] = [];
  for (let i = 1; i < rawPeaks.length; i++) {
    const dt = rawPeaks[i].time - rawPeaks[i - 1].time;
    if (dt >= 0.25 && dt <= 2.0) intervals.push(dt);
  }
  let bpm = 0;
  if (intervals.length >= 2) {
    intervals.sort((a, b) => a - b);
    const median = intervals[Math.floor(intervals.length / 2)];
    let est = 60 / median;
    while (est < 70) est *= 2;
    while (est > 180) est /= 2;
    bpm = Math.round(est);
  }

  // Classify strong energy peaks as `drop` (#E11D2E), others as `drum` (#F59E0B)
  const dropThreshold = 0.62;
  let dropIdx = 0;
  let drumIdx = 0;
  const beats: DetectedBeatMarker[] = rawPeaks.slice(0, 120).map((p) => {
    const isDrop = p.norm >= dropThreshold || p.energyNorm >= 0.78;
    if (isDrop) {
      dropIdx += 1;
      return {
        timecode_sec: Math.round(p.time * 1000) / 1000,
        strength: Math.round(p.norm * 100) / 100,
        marker_type: 'drop',
        label: `Drop ${dropIdx}`,
        color: '#E11D2E',
      };
    }
    drumIdx += 1;
    return {
      timecode_sec: Math.round(p.time * 1000) / 1000,
      strength: Math.round(p.norm * 100) / 100,
      marker_type: 'drum',
      label: `Beat ${drumIdx}`,
      color: '#F59E0B',
    };
  });

  return { bpm, duration_sec, beats };
}
