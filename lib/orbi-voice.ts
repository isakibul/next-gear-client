const TTS_PREF_KEY = "velocity-orbi-tts";
const LANG_PREF_KEY = "velocity-orbi-lang";

const API_URL =
  process.env.NEXT_PUBLIC_API_URL || "http://localhost:8081/api";

const MAX_RECORDING_MS = 25_000;

export type OrbiVoiceLang = "en-US" | "bn-BD";

export const isVoiceRecordingSupported = (): boolean =>
  typeof window !== "undefined" &&
  typeof navigator.mediaDevices?.getUserMedia === "function" &&
  typeof MediaRecorder !== "undefined";

export const getOrbiVoiceLang = (): OrbiVoiceLang => {
  if (typeof window === "undefined") return "en-US";
  try {
    const saved = window.localStorage.getItem(LANG_PREF_KEY);
    return saved === "bn-BD" ? "bn-BD" : "en-US";
  } catch {
    return "en-US";
  }
};

export const setOrbiVoiceLang = (lang: OrbiVoiceLang) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(LANG_PREF_KEY, lang);
  } catch {
    // ignore
  }
};

export const isOrbiTtsEnabled = (): boolean => {
  if (typeof window === "undefined") return true;
  try {
    const saved = window.localStorage.getItem(TTS_PREF_KEY);
    return saved === null ? true : saved === "1";
  } catch {
    return true;
  }
};

export const setOrbiTtsEnabled = (enabled: boolean) => {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(TTS_PREF_KEY, enabled ? "1" : "0");
  } catch {
    // ignore
  }
  if (!enabled) {
    stopOrbiSpeech();
  }
};

export type DictationHandle = {
  stop: () => void;
  abort: () => void;
};

const pickSupportedMimeType = (): string => {
  if (typeof MediaRecorder === "undefined") return "";
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/ogg;codecs=opus",
    "audio/webm",
    "audio/ogg",
    "audio/mp4",
  ];
  for (const mime of candidates) {
    if (MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }
  return "";
};

export const startOrbiRecording = async (opts: {
  lang: OrbiVoiceLang;
  onLevel: (level: number) => void;
  onTranscribing: () => void;
  onComplete: (finalText: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): Promise<DictationHandle | null> => {
  if (!isVoiceRecordingSupported()) {
    opts.onError("Microphone recording is not supported in this browser.");
    opts.onEnd();
    return null;
  }

  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
  } catch (err) {
    const name = err instanceof Error ? err.name : "";
    if (name === "NotAllowedError" || name === "PermissionDeniedError") {
      opts.onError(
        "Microphone permission denied. Please allow mic access in your browser.",
      );
    } else if (name === "NotFoundError") {
      opts.onError("No microphone found. Check your audio input device.");
    } else {
      opts.onError("Could not access microphone. Please try again.");
    }
    opts.onEnd();
    return null;
  }

  // Live audio level meter so user can see mic input in real time
  let meterCtx: AudioContext | null = null;
  let rafId: number | null = null;
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtx) {
      meterCtx = new AudioCtx();
      const source = meterCtx.createMediaStreamSource(stream);
      const analyser = meterCtx.createAnalyser();
      analyser.fftSize = 256;
      source.connect(analyser);
      const buffer = new Uint8Array(analyser.frequencyBinCount);

      const tick = () => {
        analyser.getByteTimeDomainData(buffer);
        let sumSq = 0;
        for (let i = 0; i < buffer.length; i++) {
          const norm = (buffer[i] - 128) / 128;
          sumSq += norm * norm;
        }
        const rms = Math.sqrt(sumSq / buffer.length);
        // Scale to 0..1 with gentle sensitivity boost
        opts.onLevel(Math.min(1, rms * 5));
        rafId = requestAnimationFrame(tick);
      };
      rafId = requestAnimationFrame(tick);
    }
  } catch {
    // Non-fatal: continue recording without meter
  }

  const cleanupMedia = () => {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    opts.onLevel(0);
    stream.getTracks().forEach((t) => t.stop());
    if (meterCtx) {
      void meterCtx.close().catch(() => {});
      meterCtx = null;
    }
  };

  const mimeType = pickSupportedMimeType();
  const chunks: Blob[] = [];
  let aborted = false;
  let maxTimer: ReturnType<typeof setTimeout> | null = null;

  const recorder = mimeType
    ? new MediaRecorder(stream, { mimeType })
    : new MediaRecorder(stream);

  recorder.ondataavailable = (e) => {
    if (e.data && e.data.size > 0) {
      chunks.push(e.data);
    }
  };

  recorder.onerror = () => {
    if (maxTimer) clearTimeout(maxTimer);
    cleanupMedia();
    opts.onError("Recording failed. Please try again.");
    opts.onEnd();
  };

  recorder.onstop = async () => {
    if (maxTimer) clearTimeout(maxTimer);
    cleanupMedia();

    if (aborted) {
      opts.onEnd();
      return;
    }

    const finalMime = recorder.mimeType || mimeType || "audio/webm";
    const blob = new Blob(chunks, { type: finalMime });
    if (blob.size < 600) {
      opts.onError("Recording was too short — tap the mic and speak again.");
      opts.onEnd();
      return;
    }

    opts.onTranscribing();

    try {
      const res = await fetch(`${API_URL}/assistant/transcribe`, {
        method: "POST",
        headers: {
          "Content-Type": finalMime,
          "x-audio-lang": opts.lang,
        },
        body: blob,
      });

      const payload = (await res.json().catch(() => ({}))) as {
        text?: string;
        message?: string;
      };

      if (!res.ok) {
        opts.onError(
          payload.message || "Voice transcription failed. Please try again.",
        );
        return;
      }

      const text = (payload.text || "").trim();
      if (!text) {
        opts.onError("Didn't catch that — tap the mic and try again.");
        return;
      }

      opts.onComplete(text);
    } catch {
      opts.onError("Could not reach transcription server. Please try again.");
    } finally {
      opts.onEnd();
    }
  };

  try {
    recorder.start(250);
  } catch {
    cleanupMedia();
    opts.onError("Could not start microphone recording.");
    opts.onEnd();
    return null;
  }

  maxTimer = setTimeout(() => {
    if (recorder.state === "recording") {
      recorder.stop();
    }
  }, MAX_RECORDING_MS);

  return {
    stop: () => {
      if (recorder.state === "recording") {
        recorder.stop();
      }
    },
    abort: () => {
      aborted = true;
      if (recorder.state === "recording") {
        recorder.stop();
      } else {
        cleanupMedia();
      }
    },
  };
};

let activeAudio: HTMLAudioElement | null = null;
let activeAudioUrl: string | null = null;
let speechAbortController: AbortController | null = null;

export const stopOrbiSpeech = () => {
  if (speechAbortController) {
    speechAbortController.abort();
    speechAbortController = null;
  }
  if (activeAudio) {
    activeAudio.pause();
    activeAudio.src = "";
    activeAudio = null;
  }
  if (activeAudioUrl) {
    URL.revokeObjectURL(activeAudioUrl);
    activeAudioUrl = null;
  }
  if (typeof window !== "undefined" && "speechSynthesis" in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
  }
};

const fallbackBrowserSpeak = (
  cleaned: string,
  lang: OrbiVoiceLang,
  onStart?: () => void,
  onEnd?: () => void,
) => {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) {
    onEnd?.();
    return;
  }

  const utterance = new SpeechSynthesisUtterance(cleaned);
  utterance.lang = lang;
  utterance.rate = 1.03;
  utterance.pitch = 1.1;

  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) {
    const prefix = lang.slice(0, 2).toLowerCase();
    const preferred =
      voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith(prefix) &&
          /female|samantha|aria|jenny|zira|google us english/i.test(v.name),
      ) || voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
    if (preferred) {
      utterance.voice = preferred;
    }
  }

  utterance.onstart = () => onStart?.();
  utterance.onend = () => onEnd?.();
  utterance.onerror = () => onEnd?.();

  try {
    window.speechSynthesis.speak(utterance);
  } catch {
    onEnd?.();
  }
};

export const speakOrbiReply = (
  text: string,
  lang: OrbiVoiceLang,
  onStart?: () => void,
  onEnd?: () => void,
) => {
  if (typeof window === "undefined") return;
  const cleaned = text
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return;

  stopOrbiSpeech();

  const controller = new AbortController();
  speechAbortController = controller;

  void (async () => {
    try {
      const res = await fetch(`${API_URL}/assistant/speak`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: cleaned, lang }),
        signal: controller.signal,
      });

      if (!res.ok) {
        throw new Error(`TTS failed (${res.status})`);
      }

      const blob = await res.blob();
      if (controller.signal.aborted || blob.size < 100) {
        return;
      }

      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      activeAudio = audio;
      activeAudioUrl = url;

      audio.onplay = () => onStart?.();
      audio.onended = () => {
        if (activeAudio === audio) {
          activeAudio = null;
        }
        if (activeAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeAudioUrl = null;
        }
        onEnd?.();
      };
      audio.onerror = () => {
        if (activeAudio === audio) {
          activeAudio = null;
        }
        if (activeAudioUrl === url) {
          URL.revokeObjectURL(url);
          activeAudioUrl = null;
        }
        onEnd?.();
      };

      await audio.play();
    } catch (err) {
      if (controller.signal.aborted) return;
      if (err instanceof Error && err.name === "AbortError") return;
      fallbackBrowserSpeak(cleaned, lang, onStart, onEnd);
    }
  })();
};
