const MUTE_KEY = "nextgear-nexa-muted";

let audioCtx: AudioContext | null = null;
let typingTimer: ReturnType<typeof setTimeout> | null = null;
let typingActive = false;
let pendingGreetingTone = false;
let unlockBound = false;

const getAudioContext = (): AudioContext | null => {
  if (typeof window === "undefined") return null;
  const Ctor =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctor) return null;
  if (!audioCtx) {
    audioCtx = new Ctor();
  }
  return audioCtx;
};

export const isNexaMuted = (): boolean => {
  if (typeof window === "undefined") return false;
  try {
    return window.localStorage.getItem(MUTE_KEY) === "1";
  } catch {
    return false;
  }
};

export const setNexaMuted = (muted: boolean) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(MUTE_KEY, muted ? "1" : "0");
  } catch {
    // ignore storage errors
  }
  if (muted) {
    stopNexaTypingSound();
    pendingGreetingTone = false;
  }
};

const playTone = (
  ctx: AudioContext,
  freq: number,
  startOffset: number,
  duration: number,
  peakGain: number,
  type: OscillatorType = "sine",
) => {
  const now = ctx.currentTime + startOffset;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();

  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(peakGain, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

  osc.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + duration + 0.02);
};

const triggerGreetingChime = (ctx: AudioContext) => {
  // Soft 3-note ascending glass chime (G5 -> B5 -> D6)
  playTone(ctx, 783.99, 0, 0.22, 0.06, "sine");
  playTone(ctx, 987.77, 0.08, 0.22, 0.06, "sine");
  playTone(ctx, 1174.66, 0.16, 0.3, 0.07, "triangle");
};

export const unlockNexaAudio = () => {
  if (typeof window === "undefined" || unlockBound) return;
  unlockBound = true;

  const handleUnlock = () => {
    const ctx = getAudioContext();
    if (!ctx) return;
    if (ctx.state === "suspended") {
      void ctx.resume().then(() => {
        if (pendingGreetingTone && !isNexaMuted()) {
          pendingGreetingTone = false;
          triggerGreetingChime(ctx);
        }
      });
    } else if (pendingGreetingTone && !isNexaMuted()) {
      pendingGreetingTone = false;
      triggerGreetingChime(ctx);
    }
  };

  window.addEventListener("pointerdown", handleUnlock, { passive: true });
  window.addEventListener("keydown", handleUnlock, { passive: true });
};

export const clearPendingGreetingTone = () => {
  pendingGreetingTone = false;
};

/**
 * Proactive first-visit greeting notification chime.
 * If browser autoplay blocks sound before the first gesture, queues once for unlock.
 */
export const playNexaGreetingTone = () => {
  if (isNexaMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === "suspended") {
    pendingGreetingTone = true;
    void ctx
      .resume()
      .then(() => {
        if (ctx.state === "running" && pendingGreetingTone && !isNexaMuted()) {
          pendingGreetingTone = false;
          triggerGreetingChime(ctx);
        }
      })
      .catch(() => {
        // Will play on first user interaction via unlockNexaAudio
      });
    return;
  }

  triggerGreetingChime(ctx);
};

/**
 * Crisp 2-note chime whenever Nexa sends a reply message.
 */
export const playNexaMessageTone = () => {
  if (isNexaMuted()) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  const run = () => {
    // Warm 2-note notification pop (C6 -> E6)
    playTone(ctx, 1046.5, 0, 0.16, 0.065, "sine");
    playTone(ctx, 1318.51, 0.075, 0.22, 0.075, "triangle");
  };

  if (ctx.state === "suspended") {
    void ctx.resume().then(run).catch(() => {});
  } else {
    run();
  }
};

const playSingleKeyTick = () => {
  if (isNexaMuted()) return;
  const ctx = getAudioContext();
  if (!ctx || ctx.state !== "running") return;

  const now = ctx.currentTime;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  const filter = ctx.createBiquadFilter();

  // Subtle randomized pitch so it feels like soft tactile keycaps
  const baseFreq = 520 + Math.random() * 240;
  osc.type = "triangle";
  osc.frequency.setValueAtTime(baseFreq, now);
  osc.frequency.exponentialRampToValueAtTime(baseFreq * 0.55, now + 0.028);

  filter.type = "bandpass";
  filter.frequency.setValueAtTime(1400, now);
  filter.Q.setValueAtTime(1.4, now);

  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(0.028, now + 0.004);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.032);

  osc.connect(filter);
  filter.connect(gain);
  gain.connect(ctx.destination);

  osc.start(now);
  osc.stop(now + 0.038);
};

/**
 * Starts a soft rhythmic typing tick sound while Nexa is preparing a reply.
 */
export const startNexaTypingSound = () => {
  if (isNexaMuted() || typingActive) return;
  const ctx = getAudioContext();
  if (!ctx) return;

  if (ctx.state === "suspended") {
    void ctx.resume().catch(() => {});
  }

  typingActive = true;

  const scheduleNext = () => {
    if (!typingActive || isNexaMuted()) return;
    playSingleKeyTick();
    // Slight natural cadence variation (95ms–165ms)
    const nextMs = 95 + Math.floor(Math.random() * 70);
    typingTimer = setTimeout(scheduleNext, nextMs);
  };

  typingTimer = setTimeout(scheduleNext, 120);
};

export const stopNexaTypingSound = () => {
  typingActive = false;
  if (typingTimer) {
    clearTimeout(typingTimer);
    typingTimer = null;
  }
};
