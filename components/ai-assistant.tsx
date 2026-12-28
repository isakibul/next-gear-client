"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  CheckCircleIcon,
  MicIcon,
  SendIcon,
  SparklesIcon,
  SquareIcon,
  TrashIcon,
  Volume2Icon,
  VolumeXIcon,
  XIcon,
} from "@/components/icons";
import { Badge, btnPrimaryCls, btnSecondaryCls } from "@/components/ui";
import {
  clearPendingGreetingTone,
  isOrbiMuted,
  playOrbiGreetingTone,
  playOrbiMessageTone,
  setOrbiMuted,
  startOrbiTypingSound,
  stopOrbiTypingSound,
  unlockOrbiAudio,
} from "@/lib/orbi-sound";
import {
  type DictationHandle,
  type OrbiVoiceLang,
  getOrbiVoiceLang,
  isOrbiTtsEnabled,
  isVoiceRecordingSupported,
  setOrbiTtsEnabled,
  setOrbiVoiceLang,
  speakOrbiReply,
  startOrbiRecording,
  stopOrbiSpeech,
} from "@/lib/orbi-voice";
import { showToast } from "@/lib/toast";
import { useAssistantStore } from "@/store/assistant-store";

const GREETED_SESSION_KEY = "nextgear-orbi-greeted";

const QUICK_COMMANDS = [
  "What's on sale?",
  "Keyboards under $150",
  "Open my bag",
  "Checkout my bag",
];

export function AiAssistant() {
  const router = useRouter();
  const {
    open,
    thinking,
    messages,
    pendingCheckout,
    openDock,
    closeDock,
    toggleDock,
    cancelPendingCheckout,
    clearChat,
    sendMessage,
  } = useAssistantStore();

  const [input, setInput] = useState("");
  const [showBubble, setShowBubble] = useState(true);
  const [showGreeting, setShowGreeting] = useState(false);
  const [muted, setMuted] = useState(false);
  const [ttsEnabled, setTtsEnabled] = useState(true);
  const [voiceLang, setVoiceLang] = useState<OrbiVoiceLang>("en-US");
  const [listening, setListening] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [speaking, setSpeaking] = useState(false);
  const [speechSupported, setSpeechSupported] = useState(true);
  const inputRef = useRef<HTMLInputElement>(null);
  const dictationRef = useRef<DictationHandle | null>(null);
  const lastPlayedMsgIdRef = useRef<string | null>(
    messages[messages.length - 1]?.id ?? null,
  );

  // Initialize audio/voice preferences & audio unlock listener on mount
  useEffect(() => {
    setMuted(isOrbiMuted());
    setTtsEnabled(isOrbiTtsEnabled());
    setVoiceLang(getOrbiVoiceLang());
    setSpeechSupported(isVoiceRecordingSupported());
    unlockOrbiAudio();
    return () => {
      stopOrbiTypingSound();
      stopOrbiSpeech();
      dictationRef.current?.abort();
    };
  }, []);

  // Proactive first-visit greeting after 2.5 seconds (once per browser session)
  useEffect(() => {
    if (open) {
      setShowGreeting(false);
      clearPendingGreetingTone();
      return;
    }

    try {
      if (window.sessionStorage.getItem(GREETED_SESSION_KEY) === "1") {
        return;
      }
    } catch {
      // ignore storage errors
    }

    const timer = setTimeout(() => {
      try {
        window.sessionStorage.setItem(GREETED_SESSION_KEY, "1");
      } catch {
        // ignore storage errors
      }
      setShowGreeting(true);
      playOrbiGreetingTone();
    }, 2500);

    return () => clearTimeout(timer);
  }, [open]);

  // Typing sound while Orbi is thinking
  useEffect(() => {
    if (thinking && !muted) {
      startOrbiTypingSound();
    } else {
      stopOrbiTypingSound();
    }
    return () => {
      stopOrbiTypingSound();
    };
  }, [thinking, muted]);

  // Message notification chime + optional TTS when Orbi sends a new reply
  useEffect(() => {
    const latest = messages[messages.length - 1];
    if (!latest || latest.id === lastPlayedMsgIdRef.current) return;
    lastPlayedMsgIdRef.current = latest.id;

    if (latest.role === "assistant" && latest.id !== "welcome") {
      if (!muted) {
        playOrbiMessageTone();
      }
      if (ttsEnabled && !muted) {
        speakOrbiReply(
          latest.content,
          voiceLang,
          () => setSpeaking(true),
          () => setSpeaking(false),
        );
      }
    }
  }, [messages, muted, ttsEnabled, voiceLang]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    setOrbiMuted(next);
    if (next) {
      stopOrbiSpeech();
      setSpeaking(false);
    }
  };

  const toggleTts = () => {
    const next = !ttsEnabled;
    setTtsEnabled(next);
    setOrbiTtsEnabled(next);
    if (!next) {
      setSpeaking(false);
    }
  };

  const toggleVoiceLang = () => {
    const next: OrbiVoiceLang = voiceLang === "en-US" ? "bn-BD" : "en-US";
    setVoiceLang(next);
    setOrbiVoiceLang(next);
  };

  const handleStopSpeaking = () => {
    stopOrbiSpeech();
    setSpeaking(false);
  };

  const handleToggleMic = async () => {
    if (thinking || transcribing) return;

    if (listening) {
      dictationRef.current?.stop();
      dictationRef.current = null;
      setListening(false);
      return;
    }

    if (!speechSupported) {
      showToast(
        "Microphone recording is not supported in this browser.",
        "info",
      );
      return;
    }

    stopOrbiSpeech();
    setSpeaking(false);
    setShowBubble(true);
    setListening(true);

    const handle = await startOrbiRecording({
      lang: voiceLang,
      onLevel: (level) => setMicLevel(level),
      onTranscribing: () => {
        setListening(false);
        setTranscribing(true);
      },
      onComplete: (finalText) => {
        setInput("");
        void handleDispatch(finalText);
      },
      onError: (msg) => {
        showToast(msg, "info");
      },
      onEnd: () => {
        dictationRef.current = null;
        setListening(false);
        setTranscribing(false);
        setMicLevel(0);
      },
    });

    if (!handle) {
      setListening(false);
      return;
    }
    dictationRef.current = handle;
  };

  const dismissGreeting = () => {
    setShowGreeting(false);
    clearPendingGreetingTone();
  };

  const handleOpenFromGreeting = () => {
    setShowGreeting(false);
    clearPendingGreetingTone();
    openDock();
    setShowBubble(true);
  };

  const handleDispatch = useCallback(
    async (text: string, opts?: { confirmOrder?: boolean }) => {
      stopOrbiSpeech();
      setSpeaking(false);
      setShowBubble(true);
      const res = await sendMessage(text, opts);
      if (!res) return;
      if (res.navigateTo) {
        router.push(res.navigateTo);
      }
    },
    [sendMessage, router],
  );

  // Global shortcut (Ctrl/Cmd + Shift + K) and Escape to minimize
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        toggleDock();
      } else if (e.key === "Escape" && open) {
        closeDock();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, toggleDock, closeDock]);

  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 60);
    }
  }, [open]);

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    const trimmed = input.trim();
    if (!trimmed || thinking) return;
    setInput("");
    void handleDispatch(trimmed);
  };

  const lastAssistantMsg = [...messages]
    .reverse()
    .find((m) => m.role === "assistant");
  const lastUserMsg = [...messages]
    .reverse()
    .find((m) => m.role === "user");
  const isInitialState = messages.length <= 1;

  if (!open) {
    return (
      <div className="fixed bottom-5 right-5 z-40 flex flex-col items-end gap-2.5 print:hidden">
        {showGreeting && (
          <div className="w-[calc(100vw-2.5rem)] max-w-[310px] rounded-2xl border border-brand/25 bg-surface-solid/95 backdrop-blur-xl p-3.5 shadow-2xl animate-fade-up">
            <div className="flex items-start justify-between gap-2.5">
              <button
                type="button"
                onClick={handleOpenFromGreeting}
                className="flex-1 text-left space-y-1 cursor-pointer group"
              >
                <div className="flex items-center gap-1.5">
                  <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-accent text-accent-fg">
                    <SparklesIcon className="h-3 w-3" />
                  </span>
                  <span className="text-xs font-semibold text-text">Orbi</span>
                  <span className="h-1.5 w-1.5 rounded-full bg-emerald-500 animate-pulse" />
                </div>
                <p className="text-xs leading-relaxed text-text-muted group-hover:text-text transition-colors">
                  Hey, I&apos;m <strong className="text-text">Orbi</strong> — your
                  NextGear shopping concierge. Tell me what you&apos;re looking
                  for and I&apos;ll handle the rest!
                </p>
                <span className="inline-block text-[11px] font-medium text-accent-text">
                  Tap to chat →
                </span>
              </button>
              <button
                type="button"
                onClick={dismissGreeting}
                aria-label="Dismiss Orbi greeting"
                className="rounded-md p-1 text-text-subtle hover:bg-surface-hover hover:text-text transition-colors cursor-pointer shrink-0"
              >
                <XIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        <button
          type="button"
          onClick={handleOpenFromGreeting}
          aria-label="Open Orbi Assistant"
          className="relative group inline-flex items-center gap-2 rounded-full bg-accent px-4 py-3 text-sm font-semibold capitalize text-accent-fg shadow-xl shadow-accent/30 ring-1 ring-white/15 hover:bg-accent-hover hover:scale-[1.03] active:scale-[0.98] transition-all cursor-pointer"
        >
          {showGreeting && (
            <span className="absolute -top-1 -right-1 flex h-5 w-5 items-center justify-center rounded-full bg-rose-500 text-[10px] font-bold text-white ring-2 ring-surface-solid shadow-sm">
              1
            </span>
          )}
          <SparklesIcon className="h-4 w-4" />
          <span className="hidden sm:inline">Ask Orbi</span>
        </button>
      </div>
    );
  }

  return (
    <div className="pointer-events-none fixed bottom-5 right-5 z-40 flex flex-col items-end w-[calc(100vw-2.5rem)] max-w-[360px] print:hidden">
      <div className="pointer-events-auto w-full space-y-2">
        {/* Floating Checkout Confirmation Card */}
        {pendingCheckout && (
          <div className="rounded-2xl border border-brand/35 bg-surface-solid/95 backdrop-blur-xl p-4 shadow-2xl space-y-3 animate-fade-up">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <SparklesIcon className="h-4 w-4 text-accent-text" />
                <span className="text-xs font-semibold text-text">
                  Confirm Order
                </span>
              </div>
              <Badge tone="accent">Cash on Delivery</Badge>
            </div>
            <div className="space-y-1 text-xs text-text-muted border-y border-border py-2 max-h-28 overflow-y-auto">
              {pendingCheckout.items.map((item) => (
                <div
                  key={item.productId}
                  className="flex justify-between gap-2"
                >
                  <span className="truncate">
                    {item.quantity} × {item.name}
                  </span>
                  <span className="font-mono text-text shrink-0">
                    ${item.total.toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="text-text-muted truncate max-w-[65%]">
                <strong className="text-text">To:</strong>{" "}
                {pendingCheckout.shippingAddress}
              </div>
              <div className="font-mono text-sm font-bold text-text">
                ${pendingCheckout.grandTotal.toFixed(2)}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={thinking}
                onClick={() =>
                  void handleDispatch("Confirm order", { confirmOrder: true })
                }
                className={`${btnPrimaryCls} flex-1 text-xs py-2`}
              >
                Confirm & Place Order
              </button>
              <button
                type="button"
                disabled={thinking}
                onClick={cancelPendingCheckout}
                className={`${btnSecondaryCls} text-xs py-2`}
              >
                Cancel
              </button>
            </div>
          </div>
        )}

        {/* Compact Floating Reply Bubble */}
        {showBubble && (lastAssistantMsg || thinking) && (
          <div className="rounded-2xl border border-border bg-surface-solid/95 backdrop-blur-xl px-4 py-3 shadow-xl space-y-2 animate-fade-up">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1 space-y-1">
                {lastUserMsg && !isInitialState && (
                  <div className="text-[11px] text-text-subtle truncate">
                    You: “{lastUserMsg.content}”
                  </div>
                )}

                {thinking ? (
                  <div className="flex items-center gap-1.5 text-xs text-text-muted">
                    <span>Orbi is typing</span>
                    <span className="h-1.5 w-1.5 rounded-full bg-accent animate-bounce" />
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-accent animate-bounce"
                      style={{ animationDelay: "120ms" }}
                    />
                    <span
                      className="h-1.5 w-1.5 rounded-full bg-accent animate-bounce"
                      style={{ animationDelay: "240ms" }}
                    />
                  </div>
                ) : lastAssistantMsg ? (
                  <p className="text-xs leading-relaxed text-text">
                    {lastAssistantMsg.content}
                  </p>
                ) : null}

                {lastAssistantMsg?.requiresAuth && (
                  <div className="pt-1">
                    <Link
                      href="/login"
                      className={`${btnPrimaryCls} text-xs py-1 px-3`}
                    >
                      Sign In To Continue
                    </Link>
                  </div>
                )}

                {lastAssistantMsg?.orderCreated && (
                  <div className="flex items-center gap-1.5 pt-1 text-xs font-medium text-emerald-600 dark:text-emerald-400">
                    <CheckCircleIcon className="h-3.5 w-3.5 shrink-0" />
                    <span>
                      Order #
                      {lastAssistantMsg.orderCreated.id.slice(0, 8).toUpperCase()}{" "}
                      confirmed!
                    </span>
                  </div>
                )}
              </div>

              <div className="flex items-center gap-0.5 shrink-0">
                {speaking && (
                  <button
                    type="button"
                    onClick={handleStopSpeaking}
                    aria-label="Stop Orbi speaking"
                    title="Stop speaking"
                    className="rounded-md px-1.5 py-0.5 text-[10px] font-medium text-accent-text hover:bg-surface-hover cursor-pointer"
                  >
                    Stop
                  </button>
                )}
                <button
                  type="button"
                  onClick={toggleTts}
                  aria-label={
                    ttsEnabled ? "Disable Orbi voice replies" : "Enable Orbi voice replies"
                  }
                  title={ttsEnabled ? "Voice replies: On" : "Voice replies: Off"}
                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition-colors cursor-pointer ${
                    ttsEnabled && !muted
                      ? "bg-accent/15 text-accent-text"
                      : "text-text-subtle hover:bg-surface-hover hover:text-text"
                  }`}
                >
                  TTS
                </button>
                <button
                  type="button"
                  onClick={toggleMute}
                  aria-label={muted ? "Unmute Orbi sounds" : "Mute Orbi sounds"}
                  title={muted ? "Unmute sounds" : "Mute sounds"}
                  className="rounded-md p-1 text-text-subtle hover:bg-surface-hover hover:text-text cursor-pointer"
                >
                  {muted ? (
                    <VolumeXIcon className="h-3.5 w-3.5" />
                  ) : (
                    <Volume2Icon className="h-3.5 w-3.5" />
                  )}
                </button>
                {!isInitialState && (
                  <button
                    type="button"
                    onClick={clearChat}
                    aria-label="Clear chat"
                    title="Clear chat"
                    className="rounded-md p-1 text-text-subtle hover:bg-surface-hover hover:text-text cursor-pointer"
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowBubble(false)}
                  aria-label="Hide reply"
                  className="rounded-md p-1 text-text-subtle hover:bg-surface-hover hover:text-text cursor-pointer"
                >
                  <XIcon className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {isInitialState && !thinking && (
              <div className="flex flex-wrap gap-1.5 pt-1">
                {QUICK_COMMANDS.map((cmd) => (
                  <button
                    key={cmd}
                    type="button"
                    onClick={() => void handleDispatch(cmd)}
                    className="rounded-full border border-border bg-surface px-2.5 py-1 text-[11px] font-medium text-text-muted hover:bg-accent hover:text-accent-fg hover:border-accent transition-colors cursor-pointer"
                  >
                    {cmd}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Main Floating Bottom-Right Text + Voice Dictation Pill */}
        <form
          onSubmit={handleFormSubmit}
          className={`flex items-center gap-1.5 rounded-full border bg-surface-solid/95 backdrop-blur-xl px-2 py-1.5 shadow-2xl ring-1 transition-colors ${
            listening
              ? "border-rose-500/60 ring-rose-500/20"
              : "border-border-strong ring-brand/15"
          }`}
        >
          <button
            type="button"
            onClick={() => void handleToggleMic()}
            disabled={thinking || transcribing}
            aria-label={
              listening ? "Stop recording and send" : "Start voice dictation"
            }
            title={
              !speechSupported
                ? "Microphone recording is not supported"
                : listening
                  ? "Recording… tap to stop & send"
                  : transcribing
                    ? "Transcribing…"
                    : `Tap to speak (${voiceLang === "bn-BD" ? "Bangla" : "English"})`
            }
            className={`inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition-all cursor-pointer disabled:opacity-40 ${
              listening
                ? "bg-rose-500 text-white animate-pulse shadow-md shadow-rose-500/40"
                : "bg-accent text-accent-fg hover:bg-accent-hover"
            }`}
          >
            {listening ? (
              <SquareIcon className="h-3 w-3" />
            ) : (
              <MicIcon className="h-4 w-4" />
            )}
          </button>

          {listening ? (
            <div className="flex flex-1 min-w-0 items-center gap-2 px-1.5 py-1">
              <div className="flex items-end gap-0.5 h-4 shrink-0" aria-hidden="true">
                {[0.5, 0.85, 1, 0.7, 0.45].map((scale, idx) => {
                  const h = Math.max(
                    3,
                    Math.round(3 + micLevel * 13 * scale),
                  );
                  return (
                    <span
                      key={idx}
                      className="w-0.5 rounded-full bg-rose-500 transition-[height] duration-75"
                      style={{ height: `${h}px` }}
                    />
                  );
                })}
              </div>
              <span className="text-xs font-medium text-rose-500 truncate">
                Recording… tap stop to send
              </span>
            </div>
          ) : transcribing ? (
            <div className="flex flex-1 min-w-0 items-center gap-1.5 px-1.5 py-1 text-xs text-text-muted">
              <span>Transcribing…</span>
            </div>
          ) : (
            <input
              ref={inputRef}
              type="text"
              value={input}
              onFocus={() => setShowBubble(true)}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask Orbi or tap mic to speak..."
              className="flex-1 min-w-0 bg-transparent px-1 py-1 text-xs text-text placeholder:text-text-subtle focus:outline-none"
            />
          )}

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={toggleVoiceLang}
              disabled={listening || transcribing}
              aria-label="Switch dictation language"
              title={
                voiceLang === "en-US"
                  ? "Dictation language: English (click for Bangla)"
                  : "Dictation language: Bangla (click for English)"
              }
              className="rounded-full border border-border px-2 py-1 text-[10px] font-semibold text-text-muted hover:bg-surface-hover hover:text-text disabled:opacity-40 transition-colors cursor-pointer"
            >
              {voiceLang === "bn-BD" ? "BN" : "EN"}
            </button>
            <button
              type="submit"
              disabled={!input.trim() || thinking || listening || transcribing}
              aria-label="Send message"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-accent text-accent-fg hover:bg-accent-hover disabled:opacity-40 transition-colors cursor-pointer"
            >
              <SendIcon className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => {
                dictationRef.current?.abort();
                setListening(false);
                stopOrbiSpeech();
                setSpeaking(false);
                closeDock();
              }}
              aria-label="Close Orbi"
              title="Close (Esc)"
              className="rounded-full p-1 text-text-muted hover:bg-surface-hover hover:text-text transition-colors cursor-pointer"
            >
              <XIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
