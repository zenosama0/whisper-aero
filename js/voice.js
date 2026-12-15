export const VOICE_META_TAG = '[whisper-voice-meta]';

export function quantizeWaveform(samples, barCount = 32) {
  const arr = Array.isArray(samples) ? samples.filter((n) => Number.isFinite(n) && n >= 0) : [];
  const out = new Array(barCount).fill(22);
  if (!arr.length) return out;
  const maxVal = Math.max(0.05, ...arr);
  for (let i = 0; i < barCount; i += 1) {
    const start = Math.floor((i * arr.length) / barCount);
    const end = Math.max(start + 1, Math.floor(((i + 1) * arr.length) / barCount));
    let sum = 0;
    for (let j = start; j < end; j += 1) sum += arr[j];
    const avg = sum / (end - start);
    out[i] = Math.max(12, Math.min(100, Math.round((avg / maxVal) * 100)));
  }
  return out;
}

export function formatVoiceMetaCaption(durationSec, waveformBars) {
  const cleanDur = Math.max(0, Math.round(Number(durationSec || 0)));
  const wf = Array.isArray(waveformBars) && waveformBars.length
    ? waveformBars.slice(0, 32).map((n) => Math.max(8, Math.min(100, Math.round(Number(n) || 16))))
    : quantizeWaveform([], 32);
  return `${VOICE_META_TAG}${JSON.stringify({ dur: cleanDur, wf })}`;
}

export function extractVoiceMeta(text) {
  const raw = String(text || '');
  if (!raw.startsWith(VOICE_META_TAG)) return null;
  try {
    const parsed = JSON.parse(raw.slice(VOICE_META_TAG.length).trim());
    if (Array.isArray(parsed?.wf)) {
      return {
        durationSec: Number(parsed.dur || 0),
        waveform: parsed.wf.slice(0, 32).map((n) => Math.max(10, Math.min(100, Number(n) || 18))),
      };
    }
  } catch {
    // ignore malformed voice meta
  }
  return null;
}

export function createVoiceWaveformSampler(stream) {
  let ctx = null;
  let rafId = 0;
  const samples = [];
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (AudioCtx && stream) {
      ctx = new AudioCtx();
      const src = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      src.connect(analyser);
      const data = new Uint8Array(analyser.frequencyBinCount);
      const tick = () => {
        analyser.getByteTimeDomainData(data);
        let sumSq = 0;
        for (let i = 0; i < data.length; i += 1) {
          const norm = (data[i] - 128) / 128;
          sumSq += norm * norm;
        }
        samples.push(Math.sqrt(sumSq / data.length));
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }
  } catch {
    // Fallback if Web Audio API is unavailable
  }
  return {
    stop() {
      if (rafId) cancelAnimationFrame(rafId);
      if (ctx) {
        try { ctx.close(); } catch {}
      }
      return quantizeWaveform(samples, 32);
    },
  };
}
