import { useRef, useState, useEffect, useCallback } from "react";
import { TalkingHead } from "@met4citizen/talkinghead";
import { motion, AnimatePresence } from "framer-motion";
import Navbar from "../components/Navbar";
import "./RagTutor.css";

// ─── Multi-language Azure TTS voices ─────────────────────────────────────────
interface LangVoice {
  lang: string;
  voice: string;
  supportsStyles: boolean; // only some voices support mstts:express-as
}

const DEFAULT_LANG_KEY = "en";

const LANG_VOICES: Record<string, LangVoice> = {
  en: { lang: "en-IN", voice: "en-IN-NeerjaNeural",   supportsStyles: true  },
  hi: { lang: "hi-IN", voice: "hi-IN-SwaraNeural",    supportsStyles: false },
  ta: { lang: "ta-IN", voice: "ta-IN-PallaviNeural",  supportsStyles: false },
  te: { lang: "te-IN", voice: "te-IN-ShrutiNeural",   supportsStyles: false },
  kn: { lang: "kn-IN", voice: "kn-IN-SapnaNeural",    supportsStyles: false },
  ml: { lang: "ml-IN", voice: "ml-IN-SobhanaNeural",  supportsStyles: false },
  bn: { lang: "bn-IN", voice: "bn-IN-TanishaaNeural", supportsStyles: false },
  gu: { lang: "gu-IN", voice: "gu-IN-DhwaniNeural",   supportsStyles: false },
  mr: { lang: "mr-IN", voice: "mr-IN-AarohiNeural",   supportsStyles: false },
  ur: { lang: "ur-IN", voice: "ur-IN-GulNeural",      supportsStyles: false },
};

// Unicode script ranges → language key (unique scripts first, Devanagari last)
const SCRIPT_DETECT: Array<{ re: RegExp; key: string }> = [
  { re: /[\u0B80-\u0BFF]/, key: "ta" },  // Tamil
  { re: /[\u0C00-\u0C7F]/, key: "te" },  // Telugu
  { re: /[\u0C80-\u0CFF]/, key: "kn" },  // Kannada
  { re: /[\u0D00-\u0D7F]/, key: "ml" },  // Malayalam
  { re: /[\u0980-\u09FF]/, key: "bn" },  // Bengali
  { re: /[\u0A80-\u0AFF]/, key: "gu" },  // Gujarati
  { re: /[\u0600-\u06FF]/, key: "ur" },  // Urdu (Arabic script)
  { re: /[\u0900-\u097F]/, key: "hi" },  // Devanagari → Hindi (default)
];

function detectLang(text: string): string {
  for (const { re, key } of SCRIPT_DETECT) {
    if (re.test(text)) return key;
  }
  return DEFAULT_LANG_KEY;
}

// ─── Azure Speech SDK (loaded via CDN in index.html) ─────────────────────────
declare const SpeechSDK: typeof import("microsoft-cognitiveservices-speech-sdk");

// Azure viseme IDs (0-21) → Oculus OVR viseme names for TalkingHead.
// Using Oculus visemes + TalkingHead's internal lip-sync engine produces
// more natural results than raw Azure ARKit blendshapes (per TalkingHead docs).
const VISEME_MAP = [
  /* 0  */ "sil",   // Silence
  /* 1  */ "aa",    // æ, ə, ʌ
  /* 2  */ "aa",    // ɑ
  /* 3  */ "O",     // ɔ
  /* 4  */ "E",     // ɛ, ʊ
  /* 5  */ "RR",    // ɝ
  /* 6  */ "I",     // j, i, ɪ
  /* 7  */ "U",     // w, u
  /* 8  */ "O",     // o
  /* 9  */ "O",     // aʊ
  /* 10 */ "O",     // ɔɪ
  /* 11 */ "I",     // aɪ
  /* 12 */ "kk",    // h
  /* 13 */ "RR",    // ɹ
  /* 14 */ "nn",    // l
  /* 15 */ "SS",    // s, z
  /* 16 */ "CH",    // ʃ, tʃ, dʒ, ʒ
  /* 17 */ "TH",    // ð
  /* 18 */ "FF",    // f, v
  /* 19 */ "DD",    // d, t, n, θ
  /* 20 */ "kk",    // k, g, ŋ
  /* 21 */ "PP",    // p, b, m
];

// ─── NLP: simple rule-based emotion detector ─────────────────────────────────
type Emotion = "neutral" | "happy" | "angry" | "sad" | "fear" | "love" | "disgust";

const EMOTION_RULES: { emotion: Emotion; patterns: RegExp }[] = [
  {
    emotion: "happy",
    patterns:
      /\b(happy|glad|great|wonderful|awesome|fantastic|amazing|excited|yay|haha|lol|joy|love it|brilliant|good news|congrat|thank|welcome|cheers|delighted|pleased)\b|[😀😃😄😁😆😂🤣😊😍🥰🎉👏💪✨🌟❤️]/i,
  },
  {
    emotion: "angry",
    patterns:
      /\b(angry|furious|mad|hate|damn|hell|stupid|idiot|shut up|pissed|rage|annoyed|irritated|outraged|disgusted|terrible|worst)\b|[😡🤬😠💢👊]/i,
  },
  {
    emotion: "sad",
    patterns:
      /\b(sad|sorry|unfortunately|miss you|cry|crying|tears|depressed|heartbroken|lonely|grief|mourn|lost|regret|apolog|forgive|painful|hurt)\b|[😢😭😞😔💔😿]/i,
  },
  {
    emotion: "fear",
    patterns:
      /\b(scared|afraid|fear|terrified|horror|panic|anxious|worried|nervous|dread|frighten|creepy|spooky|danger|threat|alarm)\b|[😨😱😰🫣😬]/i,
  },
  {
    emotion: "love",
    patterns:
      /\b(love|darling|sweetheart|babe|honey|kiss|hug|romance|adore|cherish|forever|beautiful|gorgeous|handsome|my heart)\b|[❤️💕💖💗💘😘🥰😍💑💏]/i,
  },
  {
    emotion: "disgust",
    patterns:
      /\b(gross|disgusting|eww|yuck|nasty|vile|repulsive|revolting|sick|vomit|nausea|abhor|detest|loathe)\b|[🤢🤮😖💩]/i,
  },
];

function detectEmotion(text: string): Emotion {
  for (const rule of EMOTION_RULES) {
    if (rule.patterns.test(text)) return rule.emotion;
  }
  return "neutral";
}

// Azure SSML emotion/style mapping for NeerjaNeural
// Supported express-as styles: cheerful, empathetic, angry, sad, excited, friendly, hopeful
// We push prosody HARD so emotions sound raw and unmistakable.
interface VoiceStyle {
  style: string | null;   // mstts:express-as style (null = no style wrapper)
  degree?: number;        // styledegree 0.01–2 (default 1)
  pitchHz?: number;       // prosody pitch shift
  ratePct?: number;       // prosody rate % change
  volume?: string;        // prosody volume: "x-soft" | "soft" | "medium" | "loud" | "x-loud" | "+xdB"
}

const EMOTION_TO_VOICE: Record<Emotion, VoiceStyle> = {
  neutral: { style: null },

  // HAPPY  → bright, energetic, fast — sounds genuinely excited
  happy: { style: "excited", degree: 2, pitchHz: 50, ratePct: 20, volume: "loud" },

  // ANGRY  → aggressive, loud, fast, low-pitched growl
  angry: { style: "angry", degree: 2, pitchHz: -30, ratePct: 25, volume: "x-loud" },

  // SAD    → dull, lifeless, slow, quiet, low energy
  sad: { style: "sad", degree: 2, pitchHz: -40, ratePct: -30, volume: "x-soft" },

  // FEAR   → panicked, high-pitched, rushed, breathless
  fear: { style: "hopeful", degree: 2, pitchHz: 60, ratePct: 35, volume: "loud" },

  // LOVE   → warm, soft, slow, gentle, intimate whisper-like
  love: { style: "friendly", degree: 2, pitchHz: -15, ratePct: -25, volume: "soft" },

  // DISGUST → contemptuous, slow, low, sneering
  disgust: { style: "angry", degree: 1, pitchHz: -50, ratePct: -20, volume: "medium" },
};

// ─── Sentence splitting ──────────────────────────────────────────────────────
interface Sentence {
  text: string;
  emotion: Emotion;
  langKey: string;
  /** True when this sentence follows a paragraph break (\n) in the original
   *  text, so the SSML builder can insert a <break/> for a natural pause. */
  paragraphBreak: boolean;
}

function splitIntoSentences(input: string): Sentence[] {
  // Split on sentence-ending punctuation and newlines
  const raw = input.match(/[^.!?\n]+[.!?\n]*/g) || [input];
  const sentences: Sentence[] = [];
  let prevEndedWithNewline = false;
  for (const s of raw) {
    const trimmed = s.trim();
    if (!trimmed) { prevEndedWithNewline = true; continue; }
    sentences.push({
      text: trimmed,
      emotion: detectEmotion(trimmed),
      langKey: detectLang(trimmed),
      paragraphBreak: prevEndedWithNewline,
    });
    // Check if this chunk ended with a newline (means next sentence
    // is a different line/paragraph)
    prevEndedWithNewline = /\n\s*$/.test(s);
  }
  return sentences.length
    ? sentences
    : [{ text: input.trim(), emotion: "neutral", langKey: detectLang(input), paragraphBreak: false }];
}

// ─── Build SSML with Azure emotion styles + viseme request ───────────────────
function buildFullSsml(sentences: Sentence[]): string {
  // Group consecutive sentences by detected language to minimise voice switches
  type LangGroup = { langKey: string; items: Sentence[] };
  const groups: LangGroup[] = [];
  for (const s of sentences) {
    const last = groups[groups.length - 1];
    if (last && last.langKey === s.langKey) {
      last.items.push(s);
    } else {
      groups.push({ langKey: s.langKey, items: [s] });
    }
  }

  const primaryLang =
    LANG_VOICES[sentences[0]?.langKey]?.lang ?? "en-IN";

  let voiceBlocks = "";
  for (const group of groups) {
    const lv = LANG_VOICES[group.langKey] ?? LANG_VOICES[DEFAULT_LANG_KEY];
    let inner = "";
    for (const s of group.items) {
      const escaped = s.text
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;")
        .replace(/>/g, "&gt;");
      const vs = EMOTION_TO_VOICE[s.emotion];

      // Prosody works with every voice
      let content = escaped;
      if (vs.pitchHz || vs.ratePct || vs.volume) {
        const pitchAttr = vs.pitchHz
          ? ` pitch="${vs.pitchHz > 0 ? "+" : ""}${vs.pitchHz}Hz"`
          : "";
        const rateAttr = vs.ratePct
          ? ` rate="${vs.ratePct > 0 ? "+" : ""}${vs.ratePct}%"`
          : "";
        const volAttr = vs.volume ? ` volume="${vs.volume}"` : "";
        content = `<prosody${pitchAttr}${rateAttr}${volAttr}>${escaped}</prosody>`;
      }

      // Insert a pause between paragraphs / different lines
      if (s.paragraphBreak) {
        inner += `<break time="600ms"/> `;
      }

      // express-as only for voices that support it (English)
      if (vs.style && lv.supportsStyles) {
        const deg = vs.degree ?? 1;
        inner += `<mstts:express-as style="${vs.style}" styledegree="${deg}">${content}</mstts:express-as> `;
      } else {
        inner += `${content} `;
      }
    }
    voiceBlocks += `<voice name="${lv.voice}"><mstts:viseme type="FacialExpression"/>${inner.trim()}</voice>`;
  }

  return [
    `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis"`,
    ` xmlns:mstts="http://www.w3.org/2001/mstts" xml:lang="${primaryLang}">`,
    voiceBlocks,
    `</speak>`,
  ].join("");
}

// ─── Synthesizer management ──────────────────────────────────────────────────
let cachedSynthesizer: InstanceType<typeof SpeechSDK.SpeechSynthesizer> | null = null;
let cachedToken: string | null = null;
let tokenExpiry = 0;

async function getAuthToken(): Promise<{ token: string; region: string }> {
  const now = Date.now();
  if (cachedToken && now < tokenExpiry) {
    const region = sessionStorage.getItem("azure-region") || "eastus";
    return { token: cachedToken, region };
  }
  const res = await fetch("/api/tts-token");
  if (!res.ok) throw new Error(`Token endpoint returned ${res.status}`);
  const data = await res.json();
  cachedToken = data.token;
  tokenExpiry = now + 9 * 60 * 1000; // refresh 1 min before 10 min expiry
  sessionStorage.setItem("azure-region", data.region);
  return data;
}

async function getSynthesizer() {
  const { token, region } = await getAuthToken();

  // Reuse synthesizer if token hasn't changed
  if (cachedSynthesizer && cachedToken === token) return cachedSynthesizer;

  const config = SpeechSDK.SpeechConfig.fromAuthorizationToken(token, region);
  config.speechSynthesisOutputFormat =
    SpeechSDK.SpeechSynthesisOutputFormat.Raw48Khz16BitMonoPcm;

  cachedSynthesizer = new SpeechSDK.SpeechSynthesizer(config, null);
  return cachedSynthesizer;
}

/** Immediately cancel any in-flight TTS synthesis and dispose the synthesizer.
 *  A fresh synthesizer will be created lazily by getSynthesizer() next time. */
function cancelSpeech() {
  if (cachedSynthesizer) {
    try { cachedSynthesizer.close(); } catch { /* already disposed */ }
    cachedSynthesizer = null;
  }
}

/** Pre-warm the TTS synthesizer so it's ready the instant an answer arrives */
function prewarmSynthesizer() {
  getSynthesizer().catch(() => {/* will retry in speakText */});
}

// ─── Voice command listener (Web Speech API) ────────────────────────────────
// Uses the browser's built-in SpeechRecognition (Chrome/Edge) to listen for
// interrupt/wake words. No tokens, no Azure credits — just the browser mic.
// Only reacts to specific command phrases so it doesn't fire randomly.

const INTERRUPT_PHRASES = [
  "stop", "twin stop", "be quiet", "shut up", "pause",
  "silence", "enough", "hold on", "wait", "quiet",
  "cancel", "hey stop", "okay stop", "please stop",
];

// Match any interrupt phrase as a whole word
const INTERRUPT_RE = new RegExp(
  "(?:^|\\b)(?:" + INTERRUPT_PHRASES.map(p => p.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")(?:\\b|$)",
  "i"
);

// Browser SpeechRecognition constructor (Chrome = webkitSpeechRecognition)
const BrowserSpeechRecognition =
  (window as unknown as Record<string, unknown>).SpeechRecognition ||
  (window as unknown as Record<string, unknown>).webkitSpeechRecognition;


// ─── Available 3D avatar models ──────────────────────────────────────────────
const AVATAR_MODELS = [
  { id: "avaturn",    label: "Avaturn",    url: "/avatars/avaturn.glb",    body: "F" as const },
];

// ─── Chat message type ───────────────────────────────────────────────────────
interface ChatMessage {
  id: number;
  role: "user" | "twin" | "system";
  text: string;
  emotion?: Emotion;
  status?: "thinking" | "speaking" | "done";
}

let msgIdCounter = 0;

// ─── History session type ────────────────────────────────────────────────────
interface HistorySession {
  id: string;
  title: string;
  topics: string[];
  current_index: number;
  created_at: number;
  updated_at: number;
}

export default function RagTutor() {
  const avatarRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<TalkingHead | null>(null);
  const chatEndRef = useRef<HTMLDivElement>(null);
  const boardContentRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [speaking, setSpeaking] = useState(false);
  const [detectedMood, setDetectedMood] = useState<Emotion>("neutral");
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [selectedModel] = useState(AVATAR_MODELS[0]);
  const [uploading, setUploading] = useState(false);
  const [hasDocument, setHasDocument] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [lastHeard, setLastHeard] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySessions, setHistorySessions] = useState<HistorySession[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [highlightSentenceIndex, setHighlightSentenceIndex] = useState(-1);
  const [highlightWordIndex, setHighlightWordIndex] = useState(-1);
  const [activeSpokenText, setActiveSpokenText] = useState("");
  // Maps word index → sentence index, built when speech starts
  const wordToSentenceMapRef = useRef<number[]>([]);
  const speakingRef = useRef(false);
  const micActiveRef = useRef(false);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const recognizerRef = useRef<any>(null);

  // Keep refs in sync with state so callbacks read latest value
  useEffect(() => { speakingRef.current = speaking; }, [speaking]);
  useEffect(() => { micActiveRef.current = micActive; }, [micActive]);

  // ─── Avatar animation on speech start/stop ────────────────────────────────
  // Minimal: point at board once when speech begins, then stay still.
  useEffect(() => {
    const head = headRef.current;
    if (!head) return;

    if (speaking) {
      // Point at the board briefly, then drop hand
      head.playGesture('index', 2, false, 800);
      // After pointing, stop the gesture so avatar stays still
      const timer = setTimeout(() => {
        head.stopGesture(500);
      }, 2500);
      return () => {
        clearTimeout(timer);
        head.stopGesture(500);
      };
    } else {
      head.stopGesture(500);
    }
  }, [speaking]);

  // ─── Manual stop speech ──────────────────────────────────────────────────
  const handleStopSpeaking = useCallback(() => {
    const head = headRef.current;
    if (!head) return;
    console.log("[stop] Manual stop triggered");
    cancelSpeech();
    if (head.isStreaming) head.streamInterrupt();
    head.stopGesture(300);
    setSpeaking(false);
    setHighlightSentenceIndex(-1);
    setHighlightWordIndex(-1);
    setActiveSpokenText("");
    wordToSentenceMapRef.current = [];
  }, []);

  // Scroll to keep latest content visible — scroll to bottom for new messages
  // BUT for new lectures, we scroll to top first (handled in speakText).
  useEffect(() => {
    const container = boardContentRef.current;
    if (!container || messages.length === 0) return;

    // Only auto-scroll to bottom for user/system messages:
    // Lecture text scroll is managed by the word highlight auto-scroll.
    const last = messages[messages.length - 1];
    if (last.role === 'user' || last.role === 'system') {
      requestAnimationFrame(() => {
        container.scrollTo({ top: container.scrollHeight, behavior: 'smooth' });
      });
    }
  }, [messages]);

  // Auto-scroll to keep the currently-spoken word/sentence visible during speech
  useEffect(() => {
    if (highlightWordIndex < 0 && highlightSentenceIndex < 0) return;
    const container = boardContentRef.current;
    if (!container) return;
    // Prefer active word, fall back to active sentence
    const activeEl = (container.querySelector('.active-word') ||
                      container.querySelector('.active-sentence')) as HTMLElement | null;
    if (!activeEl) return;

    const containerRect = container.getBoundingClientRect();
    const elRect = activeEl.getBoundingClientRect();
    // Scroll if the active element is near the bottom or above the top
    if (elRect.bottom > containerRect.bottom - 40 || elRect.top < containerRect.top + 40) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightWordIndex, highlightSentenceIndex]);

  /** Persist chat messages to Redis whenever they change meaningfully */
  const saveMessagesToRedis = useCallback(async (msgs: ChatMessage[]) => {
    const meaningful = msgs.filter((m) => m.role !== "system" || !m.text.includes("Uploading"));
    if (meaningful.length === 0) return;
    try {
      await fetch("/sessions/messages", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ messages: meaningful }),
      });
    } catch { /* ignore */ }
  }, []);

  // Auto-save messages to Redis when speaking finishes (debounced)
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    // Only save when not speaking and there are messages worth saving
    if (speaking) return;
    const msgs = messages.filter((m) => m.role !== "system" || !m.text.includes("Uploading"));
    if (msgs.length === 0) return;

    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      saveMessagesToRedis(msgs);
    }, 1500);

    return () => { if (saveTimerRef.current) clearTimeout(saveTimerRef.current); };
  }, [messages, speaking, saveMessagesToRedis]);

  // Initialize TalkingHead once
  useEffect(() => {
    if (!avatarRef.current || headRef.current) return;

    const head = new TalkingHead(avatarRef.current, {
      lipsyncModules: ["en"],
      cameraView: "upper",
      cameraRotateEnable: true,
      cameraPanEnable: true,
      cameraZoomEnable: true,
      // Keep avatar posture still and eyes looking straight at camera
      avatarIdleEyeContact: 1.0,
      avatarIdleHeadMove: 0,
      avatarSpeakingEyeContact: 1.0,
      avatarSpeakingHeadMove: 0,
    });

    headRef.current = head;

    (async () => {
      try {
        await head.showAvatar(
          {
            url: selectedModel.url,
            body: selectedModel.body,
            avatarMood: "neutral",
            lipsyncLang: "en",
          },
          (ev: ProgressEvent) => {
            if (ev.lengthComputable) {
              setProgress(Math.round((ev.loaded / ev.total) * 100));
            }
          }
        );
        // Set neutral upright pose — no hip-cocking or model-like stance
        await head.playPose('straight', null, 60);
        // Strip pose/head animations so avatar never cycles body positions
        if (head.animQueue) {
          head.animQueue = head.animQueue.filter(
            (a: any) => !['pose', 'head'].includes(a.template?.name)
          );
        }
        setLoading(false);
        head.start();
      } catch (err: unknown) {
        console.error("Failed to load avatar:", err);
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();

    return () => {
      cancelSpeech();
      if (head.isStreaming) head.streamInterrupt();
      head.stop();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pre-warm TTS synthesizer on mount so first speech is instant
  useEffect(() => { prewarmSynthesizer(); }, []);

  // ─── Always-on voice command listener (Web Speech API) ───────────────────
  const startMicListener = useCallback(() => {
    if (!BrowserSpeechRecognition) {
      console.error("[voice-cmd] SpeechRecognition not supported in this browser");
      alert("Voice commands require Chrome or Edge.");
      return;
    }

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const recognition = new (BrowserSpeechRecognition as any)();
    recognition.continuous = true;        // keep listening until explicitly stopped
    recognition.interimResults = true;    // fire on partial words for fast reaction
    recognition.lang = "en-US";
    recognition.maxAlternatives = 1;
    recognizerRef.current = recognition;

    recognition.onresult = (event: { resultIndex: number; results: SpeechRecognitionResultList }) => {
      // Only process NEW results (from resultIndex onward), not old ones
      for (let i = event.resultIndex; i < event.results.length; i++) {
        const result = event.results[i];
        const transcript = result[0]?.transcript?.trim();
        if (!transcript) continue;

        setLastHeard(transcript);
        console.log(`[voice-cmd] ${result.isFinal ? "Final" : "Interim"}: "${transcript}"`);

        if (INTERRUPT_RE.test(transcript)) {
          const head = headRef.current;
          // Fire interrupt whether avatar isStreaming or speakingRef is set
          if (head && (speakingRef.current || head.isStreaming)) {
            console.log(`[voice-cmd] \u{1F6D1} Interrupt: "${transcript}"`);
            cancelSpeech();                       // kill Azure TTS audio generation
            if (head.isStreaming) head.streamInterrupt(); // stop avatar lip-sync + buffered audio
            setSpeaking(false);
            setLastHeard(`\u{1F6D1} "${transcript}"`);
            setTimeout(() => setLastHeard(null), 2000);
            return; // handled \u2014 stop scanning results
          }
        }
      }
      // Clear non-interrupt text after a bit
      setTimeout(() => setLastHeard(null), 3000);
    };

    recognition.onerror = (event: { error: string }) => {
      console.warn("[voice-cmd] Error:", event.error);
      // "no-speech" and "aborted" are recoverable — auto-restart handles it
      if (event.error === "not-allowed" || event.error === "service-not-allowed") {
        setMicActive(false);
        alert("Microphone permission denied. Please allow mic access.");
      }
    };

    // Auto-restart: browser speech recognition can stop after silence.
    // We restart it automatically as long as micActiveRef is still true.
    // A small delay prevents tight restart loops on transient errors.
    recognition.onend = () => {
      if (micActiveRef.current) {
        console.log("[voice-cmd] Session ended, restarting in 300ms…");
        setTimeout(() => {
          if (micActiveRef.current) {
            try { recognition.start(); } catch { /* already running */ }
          }
        }, 300);
      } else {
        console.log("[voice-cmd] Stopped");
      }
    };

    try {
      recognition.start();
      setMicActive(true);
      console.log("[voice-cmd] Mic listening started (Web Speech API)");
    } catch (err) {
      console.error("[voice-cmd] Failed to start:", err);
      setMicActive(false);
    }
  }, []);

  const stopMicListener = useCallback(() => {
    const recognition = recognizerRef.current;
    setMicActive(false); // set FIRST so onend won't auto-restart
    setLastHeard(null);
    if (recognition) {
      try { recognition.stop(); } catch { /* already stopped */ }
      recognizerRef.current = null;
    }
    console.log("[voice-cmd] Mic listening stopped");
  }, []);

  const toggleMic = useCallback(() => {
    if (micActiveRef.current) {
      stopMicListener();
    } else {
      startMicListener();
    }
  }, [startMicListener, stopMicListener]);

  // Auto-start mic listener on mount so wake words work immediately
  useEffect(() => {
    startMicListener();
    return () => {
      micActiveRef.current = false;
      const rec = recognizerRef.current;
      if (rec) { try { rec.stop(); } catch { /* noop */ } }
    };
  }, [startMicListener]);

  // Load previous RAG session on mount — NO auto-restore now.
  // Sessions are loaded on-demand from the History panel.

  // ─── History helpers ────────────────────────────────────────────────────────
  const fetchHistory = useCallback(async () => {
    setHistoryLoading(true);
    try {
      const res = await fetch("/sessions");
      if (res.ok) {
        const data = await res.json();
        setHistorySessions(data.sessions || []);
      }
    } catch { /* backend not running */ }
    setHistoryLoading(false);
  }, []);

  const loadSession = useCallback(async (sessionId: string) => {
    try {
      const res = await fetch(`/sessions/${sessionId}/load`, { method: "POST" });
      if (!res.ok) return;
      const data = await res.json();

      setHasDocument(true);
      setHistoryOpen(false);

      // Restore chat messages if any were saved
      const savedMsgs: ChatMessage[] = (data.messages || []).map((m: ChatMessage) => {
        // Ensure each message has an id
        if (!m.id) m.id = ++msgIdCounter;
        else if (m.id > msgIdCounter) msgIdCounter = m.id;
        return { ...m, status: "done" as const };
      });

      if (savedMsgs.length > 0) {
        setMessages(savedMsgs);
      } else {
        // No saved messages — show a system message about the restored session
        const sysId = ++msgIdCounter;
        setMessages([{
          id: sysId,
          role: "system",
          text: `Session restored — ${data.total_topics} topics loaded. Topic ${(data.current_index ?? 0) + 1}: ${data.current_topic}`,
        }]);
      }
    } catch (err) {
      console.error("Failed to load session:", err);
    }
  }, []);

  const deleteSession = useCallback(async (sessionId: string) => {
    try {
      await fetch(`/sessions/${sessionId}`, { method: "DELETE" });
      setHistorySessions((prev) => prev.filter((s) => s.id !== sessionId));
    } catch { /* ignore */ }
  }, []);

  const startNewSession = useCallback(() => {
    setMessages([]);
    setHasDocument(false);
  }, []);

  // ─── TTS streaming helper — speaks text through the avatar ─────────────────
  // Segments the text for fast playback start: synthesizes first ~2 sentences,
  // starts playing immediately, then synthesizes the rest in parallel.
  // Text is revealed on the board IMMEDIATELY so the user can read along.
  const speakText = useCallback(
    async (responseText: string, twinMsgId: number, displayText?: string) => {
      const head = headRef.current;
      if (!head) return;

      // Interrupt any running speech
      if (speakingRef.current && head.isStreaming) {
        cancelSpeech();
        head.streamInterrupt();
      }

      const revealText = displayText ?? responseText;
      const sentences = splitIntoSentences(responseText);
      const dominantEmotion = sentences[0]?.emotion ?? "neutral";
      setDetectedMood(dominantEmotion);
      setHighlightSentenceIndex(-1);
      setHighlightWordIndex(-1);

      // ── Reveal text IMMEDIATELY — don't wait for synthesis ──
      setMessages((prev) =>
        prev.map((m) =>
          m.id === twinMsgId
            ? { ...m, text: revealText, emotion: dominantEmotion, status: "speaking" }
            : m
        )
      );

      // Scroll board to top so the lecture starts from the beginning
      requestAnimationFrame(() => {
        const container = boardContentRef.current;
        if (container) {
          // Find the chalk-section element for this message
          const sections = container.querySelectorAll('.chalk-section');
          const lastSection = sections[sections.length - 1] as HTMLElement | null;
          if (lastSection) {
            lastSection.scrollIntoView({ behavior: 'smooth', block: 'start' });
          } else {
            container.scrollTo({ top: 0, behavior: 'smooth' });
          }
        }
      });

      // Build word-to-sentence map from the display text body.
      const spokenBody = (() => {
        const topicMatch = revealText.match(/^\[.+?\]\s*\n\n([\s\S]*)$/);
        return topicMatch ? topicMatch[1] : revealText;
      })();
      const sentenceTexts = spokenBody.match(/[^.!?\n]+[.!?\n]*/g) || [spokenBody];
      const wordMap: number[] = [];
      sentenceTexts.forEach((sent, sIdx) => {
        const wordsInSent = sent.trim().split(/\s+/).filter(w => /\w/.test(w));
        wordsInSent.forEach(() => wordMap.push(sIdx));
      });
      wordToSentenceMapRef.current = wordMap;
      setActiveSpokenText(revealText);

      // ── Split sentences into segments for fast start ──
      // First segment: first 2 sentences (synthesizes fast, plays within ~1-2s)
      // Remaining segments: groups of 5 sentences each
      const FIRST_SEG = 2;
      const SEG_SIZE = 5;
      const segments: Sentence[][] = [];
      if (sentences.length <= FIRST_SEG) {
        segments.push(sentences);
      } else {
        segments.push(sentences.slice(0, FIRST_SEG));
        for (let i = FIRST_SEG; i < sentences.length; i += SEG_SIZE) {
          segments.push(sentences.slice(i, i + SEG_SIZE));
        }
      }

      // Shared refs for cross-segment highlight scheduling
      const hlTimers: ReturnType<typeof setTimeout>[] = [];
      const playbackStartTime = { value: 0 };
      const playbackStarted = { value: false };
      // Highlight timings waiting to be scheduled (before onAudioStart)
      const pendingHl: { wordIdx: number; sentIdx: number; wtime: number }[] = [];
      let globalWordCounter = 0;
      let cumulativeAudioMs = 0;

      /** Schedule highlight timers relative to playback start */
      const scheduleHl = (timings: { wordIdx: number; sentIdx: number; wtime: number }[]) => {
        const now = performance.now();
        const elapsed = now - playbackStartTime.value;
        for (const { wordIdx, sentIdx, wtime } of timings) {
          const delay = Math.max(0, wtime - elapsed);
          hlTimers.push(setTimeout(() => {
            setHighlightWordIndex(wordIdx);
            setHighlightSentenceIndex(sentIdx);
          }, delay));
        }
      };

      /** Synthesize one segment, returns audio data + timing info */
      const synthesizeSegment = (segSentences: Sentence[], timeOffset: number) => {
        return new Promise<{
          audioChunks: ArrayBuffer[];
          visemes: string[]; vtimes: number[]; vdurations: number[];
          words: string[]; wtimes: number[]; wdurations: number[];
          hlTimings: { wordIdx: number; sentIdx: number; wtime: number }[];
          durationMs: number;
        }>(async (resolve, reject) => {
          const synthesizer = await getSynthesizer();
          const ssml = buildFullSsml(segSentences);

          const audioChunks: ArrayBuffer[] = [];
          const visemes: string[] = []; const vtimes: number[] = []; const vdurations: number[] = [];
          const words: string[] = []; const wtimes: number[] = []; const wdurations: number[] = [];
          const hlTimings: { wordIdx: number; sentIdx: number; wtime: number }[] = [];
          let prevViseme: { viseme: string; vtime: number } | null = null;
          let prevWord: { text: string; wtime: number } | null = null;

          synthesizer.visemeReceived = (
            _s: unknown,
            e: { visemeId?: number; audioOffset?: number }
          ) => {
            if (e.visemeId == null || e.audioOffset == null) return;
            const vtime = e.audioOffset / 10000;
            const viseme = VISEME_MAP[e.visemeId] ?? "sil";
            if (prevViseme) {
              let vduration = vtime - prevViseme.vtime;
              if (vduration < 20) vduration = 20;
              visemes.push(prevViseme.viseme);
              vtimes.push(prevViseme.vtime);
              vdurations.push(vduration);
            }
            prevViseme = { viseme, vtime };
          };

          synthesizer.wordBoundary = (
            _s: unknown,
            e: { audioOffset?: number; text?: string; boundaryType?: number }
          ) => {
            try {
              if (e.audioOffset == null) return;
              if (e.boundaryType != null && e.boundaryType !== 0) return;
              const text = e.text ?? "";
              if (!/\w/.test(text)) return;
              const wtime = e.audioOffset / 10000;

              const sentIdx = wordToSentenceMapRef.current[globalWordCounter] ?? -1;
              hlTimings.push({ wordIdx: globalWordCounter, sentIdx, wtime: timeOffset + wtime });
              globalWordCounter++;

              if (prevWord) {
                let wduration = wtime - prevWord.wtime;
                if (wduration < 50) wduration = 50;
                words.push(prevWord.text);
                wtimes.push(prevWord.wtime);
                wdurations.push(wduration);
              }
              prevWord = { text, wtime };
            } catch { /* don't let word tracking break speech */ }
          };

          synthesizer.synthesizing = (
            _s: unknown,
            e: { result: { audioData: ArrayBuffer } }
          ) => {
            audioChunks.push(e.result.audioData);
          };

          synthesizer.speakSsmlAsync(
            ssml,
            (result: { reason: number }) => {
              if (result.reason === SpeechSDK.ResultReason.SynthesizingAudioCompleted) {
                if (prevViseme) {
                  visemes.push(prevViseme.viseme);
                  vtimes.push(prevViseme.vtime);
                  vdurations.push(100);
                }
                if (prevWord) {
                  words.push(prevWord.text);
                  wtimes.push(prevWord.wtime);
                  wdurations.push(200);
                }
                const totalBytes = audioChunks.reduce((s, c) => s + c.byteLength, 0);
                const durationMs = (totalBytes / (48000 * 2)) * 1000;
                resolve({ audioChunks, visemes, vtimes, vdurations, words, wtimes, wdurations, hlTimings, durationMs });
              } else {
                reject(new Error(`Speech synthesis failed: reason ${result.reason}`));
              }
            },
            (error: string) => reject(new Error(`Speech synthesis error: ${error}`))
          );
        });
      };

      /** Merge ArrayBuffer chunks into a single Uint8Array */
      const mergeChunks = (chunks: ArrayBuffer[]) => {
        const totalBytes = chunks.reduce((s, c) => s + c.byteLength, 0);
        const merged = new Uint8Array(totalBytes);
        let off = 0;
        for (const chunk of chunks) {
          merged.set(new Uint8Array(chunk), off);
          off += chunk.byteLength;
        }
        return merged;
      };

      try {
        // ── Segment 1: Synthesize first chunk for fast start ──
        const seg1 = await synthesizeSegment(segments[0], 0);
        cumulativeAudioMs = seg1.durationMs;

        // Start streaming — audio begins playing
        setSpeaking(true);

        await head.streamStart(
          { sampleRate: 48000, waitForAudioChunks: true },
          // ── onAudioStart
          () => {
            head.stopGesture(0);
            if (head.animQueue) {
              head.animQueue = head.animQueue.filter(
                (a: any) => !['pose', 'head'].includes(a.template?.name)
              );
            }
            playbackStartTime.value = performance.now();
            playbackStarted.value = true;
            // Schedule all highlights accumulated so far
            scheduleHl([...seg1.hlTimings, ...pendingHl]);
            pendingHl.length = 0;
          },
          // ── onAudioEnd
          () => {
            hlTimers.forEach(t => clearTimeout(t));
            hlTimers.length = 0;
            setSpeaking(false);
            setHighlightSentenceIndex(-1);
            setHighlightWordIndex(-1);
            setActiveSpokenText("");
            wordToSentenceMapRef.current = [];
            head.setMood("neutral");
            if (head.animQueue) {
              head.animQueue = head.animQueue.filter(
                (a: any) => !['pose', 'head'].includes(a.template?.name)
              );
            }
            setDetectedMood("neutral");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === twinMsgId ? { ...m, status: "done" } : m
              )
            );
          },
          null
        );

        // Feed segment 1 audio
        const merged1 = mergeChunks(seg1.audioChunks);
        head.streamAudio({
          audio: merged1.buffer,
          visemes: seg1.visemes, vtimes: seg1.vtimes, vdurations: seg1.vdurations,
          words: seg1.words, wtimes: seg1.wtimes, wdurations: seg1.wdurations,
        });

        // ── Remaining segments: synthesize + feed while segment 1 plays ──
        for (let i = 1; i < segments.length; i++) {
          const segData = await synthesizeSegment(segments[i], cumulativeAudioMs);

          // Schedule highlights for this segment
          if (playbackStarted.value) {
            scheduleHl(segData.hlTimings);
          } else {
            pendingHl.push(...segData.hlTimings);
          }

          const mergedSeg = mergeChunks(segData.audioChunks);
          head.streamAudio({
            audio: mergedSeg.buffer,
            visemes: segData.visemes, vtimes: segData.vtimes, vdurations: segData.vdurations,
            words: segData.words, wtimes: segData.wtimes, wdurations: segData.wdurations,
          });

          cumulativeAudioMs += segData.durationMs;
        }

        head.streamNotifyEnd();
      } catch (err) {
        console.error("Speak error:", err);
        setSpeaking(false);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === twinMsgId ? { ...m, text: revealText, status: "done" } : m
          )
        );
      }
    },
    []
  );

  // ─── File upload handler ───────────────────────────────────────────────────
  const handleFileUpload = useCallback(
    async (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;

      setUploading(true);
      prewarmSynthesizer(); // warm up TTS while uploading
      const sysId = ++msgIdCounter;
      setMessages((prev) => [
        ...prev,
        { id: sysId, role: "system", text: `Uploading "${file.name}"…` },
      ]);

      try {
        const formData = new FormData();
        formData.append("file", file);

        const res = await fetch("/upload", { method: "POST", body: formData });
        const data = await res.json();

        if (!res.ok || data.indexed === false) {
          setMessages((prev) =>
            prev.map((m) =>
              m.id === sysId
                ? { ...m, text: `Upload failed: ${data.error || data.message || "Unknown error"}` }
                : m
            )
          );
          setUploading(false);
          return;
        }

        setHasDocument(true);
        setUploading(false);

        // Auto-start first lecture — remove the system upload message
        const lectureRes = await fetch("/lesson/start", { method: "POST" });
        const lectureData = await lectureRes.json();
        if (lectureRes.ok && lectureData.lesson) {
          const twinId = ++msgIdCounter;
          const topicDisplay = `[${lectureData.current_topic}]\n\n${lectureData.lesson}`;
          // Replace system upload msg with the twin lecture msg
          setMessages((prev) =>
            prev.filter((m) => m.id !== sysId).concat({
              id: twinId,
              role: "twin",
              text: topicDisplay,
              status: "speaking",
            })
          );
          await speakText(lectureData.lesson, twinId, topicDisplay);
        } else {
          // No lecture — keep the upload message
          setMessages((prev) =>
            prev.map((m) =>
              m.id === sysId
                ? { ...m, text: `"${file.name}" uploaded — ${data.total_topics} topics extracted.` }
                : m
            )
          );
        }
      } catch (err) {
        console.error("Upload error:", err);
        setMessages((prev) =>
          prev.map((m) =>
            m.id === sysId ? { ...m, text: `Upload error: ${err}` } : m
          )
        );
      } finally {
        setUploading(false);
        // Reset file input so same file can be re-uploaded
        if (fileInputRef.current) fileInputRef.current.value = "";
      }
    },
    [speakText]
  );

  // ─── Send chat question to RAG backend ─────────────────────────────────────
  const handleSend = useCallback(async () => {
    const head = headRef.current;
    if (!head || !text.trim()) return;

    const userMsg = text.trim();
    setText("");

    const userId = ++msgIdCounter;
    const twinId = ++msgIdCounter;

    setMessages((prev) => [
      ...prev,
      { id: userId, role: "user", text: userMsg },
      { id: twinId, role: "twin", text: "Thinking…", status: "thinking" },
    ]);

    try {
      // Pre-warm TTS synthesizer while waiting for RAG answer
      prewarmSynthesizer();

      const res = await fetch("/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ question: userMsg }),
      });
      const data = await res.json();

      if (!res.ok) {
        setMessages((prev) =>
          prev.map((m) =>
            m.id === twinId
              ? { ...m, text: `Error: ${data.error || data.message || "Unknown"}`, status: "done" }
              : m
          )
        );
        return;
      }

      const answer = data.response || "I couldn't find an answer.";

      // speakText reveals text immediately and starts segmented TTS
      await speakText(answer, twinId);
    } catch (err) {
      console.error("Chat error:", err);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === twinId
            ? { ...m, text: `Error: ${err}`, status: "done" }
            : m
        )
      );
    }
  }, [text, speakText]);

  // ─── Next lecture topic ────────────────────────────────────────────────────
  const handleNextLecture = useCallback(async () => {
    const twinId = ++msgIdCounter;

    try {
      prewarmSynthesizer();

      const res = await fetch("/lesson/next", { method: "POST" });
      const data = await res.json();

      const lesson = data.lesson || "All topics completed.";
      const topicLabel = data.current_topic ? `[${data.current_topic}]\n\n` : "";
      const topicDisplay = `${topicLabel}${lesson}`;

      // Show text immediately — speakText will set status to "speaking"
      setMessages((prev) => [
        ...prev,
        { id: twinId, role: "twin", text: topicDisplay, status: "speaking" },
      ]);
      await speakText(lesson, twinId, topicDisplay);
    } catch (err) {
      console.error("Next lecture error:", err);
      setMessages((prev) => [
        ...prev,
        { id: twinId, role: "twin", text: `Error: ${err}`, status: "done" },
      ]);
    }
  }, [speakText]);

  // Helper: parse "[Topic]\n\nBody" format from tutor messages
  const parseTutorText = (text: string) => {
    const topicMatch = text.match(/^\[(.+?)\]\s*\n\n([\s\S]*)$/);
    if (topicMatch) return { topic: topicMatch[1], body: topicMatch[2] };
    return { topic: null, body: text };
  };

  // Helper: split text into sentences and highlight the one being spoken
  const renderChalkSentences = (text: string, isSpeaking: boolean) => {
    // Split into sentences, preserving trailing punctuation & whitespace
    const sentences = text.match(/[^.!?\n]+[.!?\n]*/g) || [text];
    let globalWordIdx = 0;
    return sentences.map((sent, sIdx) => {
      const sentCls = (() => {
        if (!isSpeaking || highlightSentenceIndex < 0) return "chalk-sentence";
        if (sIdx === highlightSentenceIndex) return "chalk-sentence active-sentence";
        if (sIdx < highlightSentenceIndex) return "chalk-sentence spoken-sentence";
        return "chalk-sentence upcoming-sentence";
      })();

      // Split sentence into words for word-level highlighting
      const parts = sent.split(/(\s+)/); // preserve whitespace
      const rendered = parts.map((part, pIdx) => {
        // Whitespace — render as-is
        if (/^\s+$/.test(part)) return <span key={`ws-${sIdx}-${pIdx}`}>{part}</span>;
        if (part.length === 0) return null;

        // Only count parts containing a word character (matches Azure wordBoundary filter)
        const isWord = /\w/.test(part);
        const wIdx = isWord ? globalWordIdx++ : -1;
        let wordCls = "chalk-word";
        if (isWord && isSpeaking && highlightWordIndex >= 0) {
          if (wIdx === highlightWordIndex) wordCls += " active-word";
          else if (wIdx < highlightWordIndex) wordCls += " spoken-word";
        }
        return <span key={`w-${sIdx}-${pIdx}`} className={wordCls}>{part}</span>;
      });

      return (
        <span key={sIdx} className={sentCls}>
          {rendered}
        </span>
      );
    });
  };

  return (
    <>
    <Navbar />
    <div id="app-container">
      {/* ─── Left: Avatar panel ─── */}
      <div id="avatar-panel">
        <div ref={avatarRef} id="avatar" />

        {loading && (
          <div className="loading-overlay">
            <div className="spinner" />
            <p>Loading avatar… {progress}%</p>
          </div>
        )}

        {error && (
          <div className="error-overlay">
            <p>Error: {error}</p>
          </div>
        )}


      </div>

      {/* ─── Right: Blackboard panel ─── */}
      <div id="blackboard-panel">
        <div className="blackboard-frame">
          <div className="blackboard-surface">
            {/* Header */}
            <div className="board-header">
              <h2>RAG Tutor</h2>
              <div className="header-actions">
                <button
                  className="header-icon-btn"
                  onClick={startNewSession}
                  title="New session"
                  disabled={speaking || uploading}
                >
                  ➕
                </button>
                <button
                  className="header-icon-btn"
                  onClick={() => { setHistoryOpen((v) => !v); if (!historyOpen) fetchHistory(); }}
                  title="Session history"
                >
                  📚
                </button>
                <button
                  className={`mic-btn ${micActive ? "mic-active" : ""}`}
                  onClick={toggleMic}
                  title={micActive ? 'Voice commands ON — say "stop" to interrupt' : "Enable voice commands"}
                >
                  {micActive ? "🎙️" : "🎤"}
                </button>
                {lastHeard && (
                  <span className="last-heard" title="Last heard">
                    🗣️ {lastHeard}
                  </span>
                )}
                {speaking && (
                  <button
                    className="stop-btn"
                    onClick={handleStopSpeaking}
                    title="Stop speaking"
                  >
                    ⏹ Stop
                  </button>
                )}
                {hasDocument && (
                  <button
                    className="next-btn"
                    onClick={handleNextLecture}
                    disabled={speaking || uploading}
                    title="Next lecture topic"
                  >
                    Next Topic ▶
                  </button>
                )}
              </div>
            </div>

            {/* Board content */}
            <div className="board-content" ref={boardContentRef}>
              {/* History drawer */}
              {historyOpen && (
                <div className="history-drawer">
                  <div className="history-header">
                    <h3>Session History</h3>
                    <button className="history-close" onClick={() => setHistoryOpen(false)}>✕</button>
                  </div>
                  {historyLoading && <p className="history-loading">Loading…</p>}
                  {!historyLoading && historySessions.length === 0 && (
                    <p className="history-empty">No saved sessions yet.</p>
                  )}
                  <div className="history-list">
                    {historySessions.map((s) => (
                      <div key={s.id} className="history-item">
                        <div className="history-item-info" onClick={() => loadSession(s.id)}>
                          <span className="history-title">{s.title}</span>
                          <span className="history-meta">
                            {s.topics.length} topics · Topic {(s.current_index ?? 0) + 1}
                          </span>
                          <span className="history-date">
                            {new Date(s.updated_at * 1000).toLocaleDateString()} {new Date(s.updated_at * 1000).toLocaleTimeString()}
                          </span>
                        </div>
                        <button className="history-delete" onClick={() => deleteSession(s.id)} title="Delete">🗑️</button>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Empty state — upload prompt */}
              {messages.length === 0 && !historyOpen && (
                <motion.div
                  className="board-empty"
                  initial={{ opacity: 0, y: 20 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.6 }}
                >
                  <div className="board-empty-icon">📖</div>
                  <p>Upload a document to begin</p>
                  <p className="board-empty-sub">
                    The tutor will extract topics, teach them one by one, and answer your questions.
                  </p>
                  <button
                    className="board-upload-btn"
                    onClick={() => fileInputRef.current?.click()}
                    disabled={uploading}
                  >
                    📎 Upload PDF
                  </button>
                </motion.div>
              )}

              {/* Uploading status */}
              {uploading && (
                <motion.div
                  className="board-uploading"
                  initial={{ opacity: 0, scale: 0.9 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ duration: 0.4 }}
                >
                  <div className="board-uploading-icon">⏳</div>
                  <p>Processing document…</p>
                  <p className="board-empty-sub">Extracting topics and indexing content</p>
                </motion.div>
              )}

              {/* Messages rendered as chalk on the blackboard */}
              <AnimatePresence mode="popLayout">
                {messages.map((msg) => {
                  if (msg.role === "system") {
                    return (
                      <motion.div
                        key={msg.id}
                        className="chalk-system"
                        initial={{ opacity: 0, y: 10 }}
                        animate={{ opacity: 1, y: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.3 }}
                      >
                        {msg.text}
                      </motion.div>
                    );
                  }

                  if (msg.role === "user") {
                    return (
                      <motion.div
                        key={msg.id}
                        className="chalk-question"
                        initial={{ opacity: 0, x: 30 }}
                        animate={{ opacity: 1, x: 0 }}
                        exit={{ opacity: 0 }}
                        transition={{ duration: 0.3 }}
                      >
                        <div className="chalk-question-label">You</div>
                        <div className="chalk-question-text">{msg.text}</div>
                      </motion.div>
                    );
                  }

                  // Twin (tutor) message
                  const { topic, body } = parseTutorText(msg.text);
                  const isSpeakingThis = msg.status === "speaking";

                  return (
                    <motion.div
                      key={msg.id}
                      className="chalk-section"
                      initial={{ opacity: 0, y: 15 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0 }}
                      transition={{ duration: 0.5, ease: "easeOut" }}
                    >
                      {msg.emotion && msg.emotion !== "neutral" && (
                        <span className={`mood-tag mood-${msg.emotion}`}>{msg.emotion}</span>
                      )}
                      {topic && (
                        <motion.div
                          className="chalk-topic"
                          initial={{ opacity: 0, x: -20 }}
                          animate={{ opacity: 1, x: 0 }}
                          transition={{ duration: 0.4, delay: 0.1 }}
                        >
                          {topic}
                        </motion.div>
                      )}
                      <div className="chalk-text">
                        {isSpeakingThis
                          ? renderChalkSentences(body, true)
                          : body}
                      </div>
                      {msg.status === "thinking" && (
                        <div className="chalk-status">
                          <span className="thinking-dots">⋯</span> Thinking…
                        </div>
                      )}
                      {msg.status === "speaking" && (
                        <div className="chalk-status">
                          <span className="speaking-dot" /> Speaking…
                        </div>
                      )}
                    </motion.div>
                  );
                })}
              </AnimatePresence>
              <div ref={chatEndRef} />
            </div>

            {/* Input row */}
            <div className="board-input-row">
              <input
                ref={fileInputRef}
                type="file"
                accept="application/pdf"
                style={{ display: "none" }}
                onChange={handleFileUpload}
              />
              <button
                className="board-attach-btn"
                onClick={() => fileInputRef.current?.click()}
                disabled={uploading || speaking}
                title="Upload PDF"
              >
                {uploading ? "⏳" : "📎"}
              </button>
              <input
                type="text"
                value={text}
                onChange={(e) => {
                  setText(e.target.value);
                  if (e.target.value.trim()) setDetectedMood(detectEmotion(e.target.value));
                }}
                placeholder={hasDocument ? "Ask a question…" : "Upload a PDF first…"}
                className="board-input"
                onKeyDown={(e) => e.key === "Enter" && handleSend()}
              />
              <button
                className="board-send-btn"
                onClick={handleSend}
                disabled={!text.trim() || speaking}
              >
                ➤
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
    </>
  );
}
