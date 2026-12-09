/**
 * Web Speech API dictation (Step 11, web-only).
 *
 * The browser-native caption engine. Unlike Whisper it cannot
 * transcribe a file: `SpeechRecognition` only hears the microphone,
 * so this engine is live dictation — the user speaks, final
 * results become caption segments at the playhead. The UI labels
 * it exactly that way ("Dictate (microphone)"), and the option is
 * disabled with its reason where the API is absent (headless
 * Chromium, Firefox, and any browser without a speech service).
 *
 * Availability is probed at runtime; nothing here assumes the API
 * exists. Final results arrive in order; interim results are shown
 * live but never committed.
 */

export interface DictationHandlers {
  /** A final (committed) transcript fragment, in order. */
  onFinal: (text: string) => void;
  /** Live interim transcript (not committed). */
  onInterim?: (text: string) => void;
  /** The recogniser stopped by itself (end of speech / error). */
  onEnd?: (error: string | null) => void;
}

export interface DictationSession {
  stop: () => void;
  /** True while the recogniser is listening. */
  readonly listening: boolean;
}

interface SpeechRecognitionResultItem {
  transcript: string;
  confidence: number;
}

interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  0: SpeechRecognitionResultItem;
}

interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: ArrayLike<SpeechRecognitionResultLike>;
}

interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
}

interface SpeechRecognitionLike extends EventTarget {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((event: SpeechRecognitionEventLike) => void) | null;
  onerror: ((event: SpeechRecognitionErrorEventLike) => void) | null;
  onend: (() => void) | null;
}

type SpeechRecognitionConstructor = new () => SpeechRecognitionLike;

declare global {
  interface Window {
    SpeechRecognition?: SpeechRecognitionConstructor;
    webkitSpeechRecognition?: SpeechRecognitionConstructor;
  }
}

/** True when this browser offers the Web Speech API. */
export function isSpeechRecognitionAvailable(): boolean {
  if (typeof window === "undefined") return false;
  return (
    typeof window.SpeechRecognition === "function" ||
    typeof window.webkitSpeechRecognition === "function"
  );
}

/**
 * Start dictation. Throws when the API is unavailable. The session
 * keeps listening (`continuous`) until `stop()` or the recogniser
 * ends on its own; `onEnd` reports the reason (null = clean stop).
 */
export function startDictation(handlers: DictationHandlers): DictationSession {
  const Constructor =
    window.SpeechRecognition ?? window.webkitSpeechRecognition;
  if (Constructor === undefined) {
    throw new Error("Web Speech API is not available in this browser");
  }
  const recognition = new Constructor();
  recognition.continuous = true;
  recognition.interimResults = true;
  recognition.lang = "en-US";
  let stopped = false;
  let listening = true;

  recognition.onresult = (event: SpeechRecognitionEventLike) => {
    let interim = "";
    for (let i = event.resultIndex; i < event.results.length; i += 1) {
      const result = event.results[i];
      if (result === undefined) continue;
      const text = result[0]?.transcript ?? "";
      if (text === "") continue;
      if (result.isFinal) handlers.onFinal(text.trim());
      else interim += text;
    }
    if (interim !== "") handlers.onInterim?.(interim.trim());
  };
  recognition.onerror = (event: SpeechRecognitionErrorEventLike) => {
    listening = false;
    handlers.onEnd?.(event.error);
  };
  recognition.onend = () => {
    listening = false;
    if (!stopped) handlers.onEnd?.(null);
  };
  recognition.start();
  return {
    stop: () => {
      stopped = true;
      listening = false;
      try {
        recognition.stop();
      } catch {
        // Already stopped; nothing to do.
      }
    },
    get listening() {
      return listening;
    },
  };
}
