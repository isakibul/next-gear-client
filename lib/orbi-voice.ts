const TTS_PREF_KEY = "velocity-orbi-tts";
const LANG_PREF_KEY = "velocity-orbi-lang";

export type OrbiVoiceLang = "en-US" | "bn-BD";

interface SpeechRecognitionAlternativeLike {
  transcript: string;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  0: SpeechRecognitionAlternativeLike;
}

interface SpeechRecognitionEventLike {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike {
  error: string;
}

interface SpeechRecognitionInstance {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  onresult: ((e: SpeechRecognitionEventLike) => void) | null;
  onerror: ((e: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionInstance;

const getSpeechRecognitionCtor = (): SpeechRecognitionConstructor | null => {
  if (typeof window === "undefined") return null;
  const w = window as unknown as {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  };
  return w.SpeechRecognition || w.webkitSpeechRecognition || null;
};

export const isSpeechRecognitionSupported = (): boolean =>
  Boolean(getSpeechRecognitionCtor());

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

export const startOrbiDictation = (opts: {
  lang: OrbiVoiceLang;
  onTranscript: (text: string, isFinal: boolean) => void;
  onComplete: (finalText: string) => void;
  onError: (message: string) => void;
  onEnd: () => void;
}): DictationHandle | null => {
  const Ctor = getSpeechRecognitionCtor();
  if (!Ctor) {
    opts.onError(
      "Voice dictation is supported in Chrome, Edge, and Brave.",
    );
    return null;
  }

  const recognition = new Ctor();
  recognition.lang = opts.lang;
  recognition.continuous = false;
  recognition.interimResults = true;
  recognition.maxAlternatives = 1;

  let finalized = "";
  let latestInterim = "";
  let aborted = false;
  let hadError = false;

  recognition.onresult = (event) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i++) {
      const res = event.results[i];
      const text = res[0]?.transcript || "";
      if (res.isFinal) {
        finalized += text;
      } else {
        interim += text;
      }
    }
    latestInterim = interim;
    const combined = `${finalized}${interim}`.trim();
    if (combined) {
      opts.onTranscript(combined, !interim && Boolean(finalized.trim()));
    }
  };

  recognition.onerror = (event) => {
    if (event.error === "aborted") {
      aborted = true;
      return;
    }
    hadError = true;
    const messages: Record<string, string> = {
      "not-allowed":
        "Microphone permission denied. Please allow mic access in your browser.",
      "no-speech": "Didn't hear anything — tap the mic and try again.",
      "audio-capture": "No microphone found. Check your audio input device.",
      network: "Speech service needs an internet connection.",
    };
    opts.onError(
      messages[event.error] || `Voice dictation error (${event.error})`,
    );
  };

  recognition.onend = () => {
    const finalText = (finalized || latestInterim).trim();
    opts.onEnd();
    if (!aborted && !hadError && finalText) {
      opts.onComplete(finalText);
    }
  };

  try {
    recognition.start();
  } catch {
    opts.onError("Could not start microphone. Please try again.");
    opts.onEnd();
    return null;
  }

  return {
    stop: () => {
      try {
        recognition.stop();
      } catch {
        // ignore
      }
    },
    abort: () => {
      aborted = true;
      try {
        recognition.abort();
      } catch {
        // ignore
      }
    },
  };
};

export const stopOrbiSpeech = () => {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore
  }
};

export const speakOrbiReply = (
  text: string,
  lang: OrbiVoiceLang,
  onStart?: () => void,
  onEnd?: () => void,
) => {
  if (typeof window === "undefined" || !("speechSynthesis" in window)) return;
  const cleaned = text
    .replace(/[*_`#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return;

  stopOrbiSpeech();

  const utterance = new SpeechSynthesisUtterance(cleaned);
  utterance.lang = lang;
  utterance.rate = 1.03;
  utterance.pitch = 1.0;

  const voices = window.speechSynthesis.getVoices();
  if (voices.length > 0) {
    const prefix = lang.slice(0, 2).toLowerCase();
    const preferred =
      voices.find(
        (v) =>
          v.lang.toLowerCase().startsWith(prefix) &&
          /google|natural|samantha|aria|jenny/i.test(v.name),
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
