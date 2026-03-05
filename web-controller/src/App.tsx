import { useRef, useState, useEffect, useCallback } from "react";
import { TalkingHead } from "@met4citizen/talkinghead";
import { motion, AnimatePresence } from "framer-motion";
import "./App.css";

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
  { id: "brunette",   label: "Brunette",   url: "/avatars/brunette.glb",   body: "F" as const },
  { id: "brunette-t", label: "Brunette T", url: "/avatars/brunette-t.glb", body: "F" as const },
  { id: "avatarsdk",  label: "AvatarSDK",  url: "/avatars/avatarsdk.glb",  body: "M" as const },
  { id: "mpfb",       label: "MPFB",       url: "/avatars/mpfb.glb",       body: "M" as const },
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

export default function App() {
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
  const [selectedModel, setSelectedModel] = useState(AVATAR_MODELS[0]);
  const [uploading, setUploading] = useState(false);
  const [hasDocument, setHasDocument] = useState(false);
  const [micActive, setMicActive] = useState(false);
  const [lastHeard, setLastHeard] = useState<string | null>(null);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historySessions, setHistorySessions] = useState<HistorySession[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [highlightSentenceIndex, setHighlightSentenceIndex] = useState(-1);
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

  // ─── Realistic tutor animation system ─────────────────────────────────────
  // Mixes deliberate teaching gestures with natural IK hand movements,
  // head nods, eye-contact glances, and occasional micro-expressions
  // for a lifelike tutor experience.

  // Deliberate teaching gestures — used sparingly between natural moves
  const TEACHING_GESTURES: { name: string; dur: number; weight: number; mirror?: boolean }[] = [
    { name: 'handup', dur: 2.5, weight: 3 },                // open palm — explaining
    { name: 'handup', dur: 2.5, weight: 2, mirror: true },  // right hand palm up
    { name: 'index',  dur: 2,   weight: 3 },                // pointing — emphasising
    { name: 'index',  dur: 2,   weight: 2, mirror: true },  // right hand pointing
    { name: 'side',   dur: 2.5, weight: 2 },                // arm to side — presenting
    { name: 'side',   dur: 2.5, weight: 1, mirror: true },  // right side present
    { name: 'ok',     dur: 1.8, weight: 1 },                // OK sign — confirming
    { name: 'shrug',  dur: 2.2, weight: 1 },                // questioning (both arms)
    { name: 'thumbup', dur: 1.8, weight: 1 },               // approval
  ];

  // Weighted random pick
  const pickWeightedGesture = useCallback(() => {
    const total = TEACHING_GESTURES.reduce((s, g) => s + g.weight, 0);
    let r = Math.random() * total;
    for (const g of TEACHING_GESTURES) {
      r -= g.weight;
      if (r <= 0) return g;
    }
    return TEACHING_GESTURES[0];
  }, []);

  useEffect(() => {
    const head = headRef.current;
    if (!head) return;

    if (speaking) {
      // Animation action types — cycled with weighted randomness
      // for natural variety. The tutor:
      //   - Mostly talks with natural IK hand movements (speakWithHands)
      //   - Sometimes makes deliberate gestures (pointing, palm up, etc.)
      //   - Occasionally nods or shakes head
      //   - Periodically makes eye contact with camera
      type AnimAction = 'hands' | 'gesture' | 'nod';
      const actions: { type: AnimAction; weight: number }[] = [
        { type: 'hands',   weight: 5 },  // natural IK hand movements
        { type: 'gesture', weight: 3 },  // deliberate teaching gesture
        { type: 'nod',     weight: 2 },  // head nod (agreement/emphasis)
      ];
      const totalWeight = actions.reduce((s, a) => s + a.weight, 0);
      let lastAction: AnimAction | null = null;

      const pickAction = (): AnimAction => {
        // Avoid repeating the same action twice in a row
        let picked: AnimAction;
        for (let attempt = 0; attempt < 5; attempt++) {
          let r = Math.random() * totalWeight;
          for (const a of actions) {
            r -= a.weight;
            if (r <= 0) { picked = a.type; break; }
          }
          picked = picked! || 'hands';
          if (picked !== lastAction || attempt === 4) break;
        }
        lastAction = picked!;
        return picked!;
      };

      const doAction = () => {
        if (!speakingRef.current || !head) return;
        const action = pickAction();

        switch (action) {
          case 'hands':
            // Natural IK-based hand movement — looks most organic
            head.speakWithHands(0, 0.9);
            break;
          case 'gesture': {
            const g = pickWeightedGesture();
            // Use the gesture's preferred mirror side if set,
            // otherwise randomise for variety
            const mirror = g.mirror ?? Math.random() > 0.5;
            head.playGesture(g.name, g.dur, mirror, 800);
            break;
          }
          case 'nod':
            // Head nod for emphasis/agreement — very human
            head.playGesture('yes', 1.5, false, 500);
            break;
        }
      };

      // Initial natural hand movement after a short delay
      const firstTimer = setTimeout(() => {
        if (!speakingRef.current) return;
        head.speakWithHands(0, 0.95);
      }, 600 + Math.random() * 800);

      // Cycle animation actions at varying intervals (2.5–5.5s)
      // Shorter intervals = more alive; varied = more natural
      let actionTimer: ReturnType<typeof setTimeout> | null = null;
      const scheduleNext = () => {
        const delay = 2500 + Math.random() * 3000;
        actionTimer = setTimeout(() => {
          if (!speakingRef.current) return;
          doAction();
          scheduleNext();
        }, delay);
      };
      scheduleNext();

      return () => {
        clearTimeout(firstTimer);
        if (actionTimer) clearTimeout(actionTimer);
        head.stopGesture(500);
      };
    } else {
      // Cleanup when speaking stops
      head.stopGesture(500);
    }
  }, [speaking, pickWeightedGesture]);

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
    setActiveSpokenText("");
    wordToSentenceMapRef.current = [];
  }, []);

  // Scroll to show the START of the latest content when messages change
  useEffect(() => {
    const container = boardContentRef.current;
    if (!container || messages.length === 0) return;

    // Find the last rendered message element and scroll its TOP into view
    const allMsgEls = container.querySelectorAll(
      '.chalk-section, .chalk-question, .chalk-system'
    );
    const lastEl = allMsgEls[allMsgEls.length - 1];
    if (lastEl) {
      lastEl.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      chatEndRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages]);

  // Auto-scroll to keep the currently-spoken sentence visible during speech
  useEffect(() => {
    if (highlightSentenceIndex < 0) return;
    const container = boardContentRef.current;
    if (!container) return;
    const activeEl = container.querySelector('.active-sentence') as HTMLElement | null;
    if (!activeEl) return;

    // Check if the active sentence is outside the visible area of the container
    const containerRect = container.getBoundingClientRect();
    const sentRect = activeEl.getBoundingClientRect();
    if (sentRect.bottom > containerRect.bottom - 20 || sentRect.top < containerRect.top + 20) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [highlightSentenceIndex]);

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
        setLoading(false);
        head.start();
      } catch (err: unknown) {
        console.error("Failed to load avatar:", err);
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    })();

    return () => {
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

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      const rec = recognizerRef.current;
      if (rec) { try { rec.stop(); } catch { /* noop */ } }
    };
  }, []);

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

  // Switch avatar model
  const handleModelChange = useCallback(
    async (model: (typeof AVATAR_MODELS)[number]) => {
      const head = headRef.current;
      if (!head || loading) return;
      setSelectedModel(model);
      setLoading(true);
      setProgress(0);
      try {
        await head.showAvatar(
          {
            url: model.url,
            body: model.body,
            avatarMood: "neutral",
            lipsyncLang: "en",
          },
          (ev: ProgressEvent) => {
            if (ev.lengthComputable)
              setProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        );
        // Set neutral upright pose for new model
        await head.playPose('straight', null, 60);
        setLoading(false);
      } catch (err: unknown) {
        console.error("Failed to load avatar:", err);
        setError(err instanceof Error ? err.message : String(err));
        setLoading(false);
      }
    },
    [loading]
  );

  // ─── TTS streaming helper — speaks text through the avatar ─────────────────
  // displayText: the text to show in the chat bubble (may differ from spoken text,
  //   e.g. includes "[Topic]\n\n" prefix). If omitted, responseText is used.
  // Text is revealed in the bubble ONLY when the first audio chunk arrives, so
  // the user sees text + lip sync begin at the exact same moment.
  const speakText = useCallback(
    async (responseText: string, twinMsgId: number, displayText?: string) => {
      const head = headRef.current;
      if (!head) return;

      // Interrupt any running speech
      if (speakingRef.current && head.isStreaming) {
        cancelSpeech();
        head.streamInterrupt();
      }

      const sentences = splitIntoSentences(responseText);
      const dominantEmotion = sentences[0]?.emotion ?? "neutral";
      setDetectedMood(dominantEmotion);
      setSpeaking(true);
      setActiveSpokenText(displayText ?? responseText);
      setHighlightSentenceIndex(-1);

      // Build word-to-sentence map from the display text body.
      // We strip the [Topic] prefix since it's not spoken.
      const spokenBody = (() => {
        const topicMatch = (displayText ?? responseText).match(/^\[.+?\]\s*\n\n([\s\S]*)$/);
        return topicMatch ? topicMatch[1] : (displayText ?? responseText);
      })();
      const sentenceTexts = spokenBody.match(/[^.!?\n]+[.!?\n]*/g) || [spokenBody];
      const wordMap: number[] = [];
      sentenceTexts.forEach((sent, sIdx) => {
        const wordsInSent = sent.trim().split(/\s+/).filter(w => w.length > 0);
        wordsInSent.forEach(() => wordMap.push(sIdx));
      });
      wordToSentenceMapRef.current = wordMap;

      // Track first audio chunk — text + "speaking" status are revealed there
      let firstChunk = true;
      const revealText = displayText ?? responseText;

      try {
        const ssml = buildFullSsml(sentences);
        const synthesizer = await getSynthesizer();

        // Viseme buffers — we collect Oculus viseme IDs with timing,
        // then flush them alongside each audio chunk.
        const visemeBuf = { visemes: [] as string[], vtimes: [] as number[], vdurations: [] as number[] };
        let prevViseme: { viseme: string; vtime: number } | null = null;

        // Word buffers — we collect word boundaries from Azure and flush
        // them alongside each audio chunk for TalkingHead lip-sync.
        const wordBuf = { words: [] as string[], wtimes: [] as number[], wdurations: [] as number[] };
        let prevWord: { text: string; wtime: number } | null = null;

        // ── Timer-based sentence highlighting ──────────────────────────
        // We schedule setTimeout calls directly from Azure's wordBoundary
        // events, bypassing TalkingHead's animation queue entirely.
        // This guarantees highlighting fires reliably.
        let hlWordCounter = 0;               // counts only accepted word events
        let hlLastSentIdx = -1;              // last sentence we scheduled
        let hlPlaybackStart = 0;             // performance.now() at playback start
        const hlPending: { sentIdx: number; wtime: number }[] = [];
        const hlTimers: ReturnType<typeof setTimeout>[] = [];

        const scheduleHighlight = (sentIdx: number, wtime: number) => {
          if (sentIdx === hlLastSentIdx) return; // same sentence, skip
          hlLastSentIdx = sentIdx;
          if (hlPlaybackStart === 0) {
            // Playback hasn't started yet — buffer
            hlPending.push({ sentIdx, wtime });
          } else {
            const elapsed = performance.now() - hlPlaybackStart;
            const delay = Math.max(0, wtime - elapsed);
            hlTimers.push(setTimeout(() => {
              setHighlightSentenceIndex(sentIdx);
            }, delay));
          }
        };

        await head.streamStart(
          {
            sampleRate: 48000,
            mood: dominantEmotion,
            waitForAudioChunks: true,
          },
          // ── onAudioStart — worklet reports first audio sample played
          () => {
            hlPlaybackStart = performance.now();
            // Flush any word highlights that arrived before playback started
            for (const { sentIdx, wtime } of hlPending) {
              const delay = Math.max(0, wtime);
              hlTimers.push(setTimeout(() => {
                setHighlightSentenceIndex(sentIdx);
              }, delay));
            }
            hlPending.length = 0;
          },
          // ── onAudioEnd
          () => {
            // Clear pending highlight timers
            hlTimers.forEach(t => clearTimeout(t));
            hlTimers.length = 0;
            setSpeaking(false);
            setHighlightSentenceIndex(-1);
            setActiveSpokenText("");
            wordToSentenceMapRef.current = [];
            head.setMood("neutral");
            setDetectedMood("neutral");
            setMessages((prev) =>
              prev.map((m) =>
                m.id === twinMsgId ? { ...m, status: "done" } : m
              )
            );
          },
          // ── onSubtitles — not used; highlighting is handled by our
          // timer system above for maximum reliability
          null
        );

        synthesizer.visemeReceived = (
          _s: unknown,
          e: { visemeId?: number; audioOffset?: number }
        ) => {
          if (e.visemeId == null || e.audioOffset == null) return;
          const vtime = e.audioOffset / 10000; // 100-ns ticks → ms
          const viseme = VISEME_MAP[e.visemeId] ?? "sil";

          // Duration = gap to next viseme; we push the *previous* viseme
          // once we know how long it lasted.
          if (prevViseme) {
            let vduration = vtime - prevViseme.vtime;
            if (vduration < 20) vduration = 20; // minimum 20 ms
            visemeBuf.visemes.push(prevViseme.viseme);
            visemeBuf.vtimes.push(prevViseme.vtime);
            visemeBuf.vdurations.push(vduration);
          }
          prevViseme = { viseme, vtime };
        };

        // Word boundary — collect words into a buffer. They will be flushed
        // alongside each audio chunk so TalkingHead can schedule subtitle
        // events on its own internal clock (perfectly synced with lip-sync).
        synthesizer.wordBoundary = (
          _s: unknown,
          e: { textOffset?: number; wordLength?: number; audioOffset?: number; text?: string; boundaryType?: number }
        ) => {
          try {
            if (e.audioOffset == null) return;

            // Azure SDK (v1.25+) fires wordBoundary for punctuation (1) and
            // sentence markers (2) too — not just words (0).  We must skip
            // non-word boundaries so our subtitle word counter stays in sync
            // with the whitespace-delimited word-to-sentence map.
            if (e.boundaryType != null && e.boundaryType !== 0) return;
            const text = e.text ?? "";
            // Fallback for older SDK versions without boundaryType:
            // skip entries that contain no word characters (pure punctuation).
            if (!/\w/.test(text)) return;

            const wtime = e.audioOffset / 10000; // 100-ns → ms

            // Duration = gap to next word; push the *previous* word
            // once we know how long it lasted.
            if (prevWord) {
              let wduration = wtime - prevWord.wtime;
              if (wduration < 50) wduration = 50;
              wordBuf.words.push(prevWord.text);
              wordBuf.wtimes.push(prevWord.wtime);
              wordBuf.wdurations.push(wduration);
            }
            prevWord = { text, wtime };
          } catch { /* don't let word tracking break speech */ }
        };

        synthesizer.synthesizing = (
          _s: unknown,
          e: { result: { audioData: ArrayBuffer } }
        ) => {
          if (!head.isStreaming) return;

          // Reveal answer text on the very first audio chunk so the user
          // sees text appear at the same moment lip-sync begins.
          if (firstChunk) {
            firstChunk = false;
            setMessages((prev) =>
              prev.map((m) =>
                m.id === twinMsgId
                  ? { ...m, text: revealText, emotion: dominantEmotion, status: "speaking" }
                  : m
              )
            );
          }

          // Offset subtitle word times so highlighting matches actual
          // audio output (compensates for AudioWorklet buffering latency).
          const SUBTITLE_DELAY_MS = 800;
          const wt = wordBuf.wtimes.splice(0, wordBuf.wtimes.length);
          const wtShifted = wt.map(t => t + SUBTITLE_DELAY_MS);

          head.streamAudio({
            audio: e.result.audioData,
            visemes: visemeBuf.visemes.splice(0, visemeBuf.visemes.length),
            vtimes: visemeBuf.vtimes.splice(0, visemeBuf.vtimes.length),
            vdurations: visemeBuf.vdurations.splice(0, visemeBuf.vdurations.length),
            words: wordBuf.words.splice(0, wordBuf.words.length),
            wtimes: wtShifted,
            wdurations: wordBuf.wdurations.splice(0, wordBuf.wdurations.length),
          });
        };

        await new Promise<void>((resolve, reject) => {
          synthesizer.speakSsmlAsync(
            ssml,
            (result: { reason: number }) => {
              if (result.reason === SpeechSDK.ResultReason.SynthesizingAudioCompleted) {
                // Push the final viseme with a reasonable default duration
                if (prevViseme) {
                  visemeBuf.visemes.push(prevViseme.viseme);
                  visemeBuf.vtimes.push(prevViseme.vtime);
                  visemeBuf.vdurations.push(100);
                  prevViseme = null;
                }
                // Push the final word with a reasonable default duration
                if (prevWord) {
                  wordBuf.words.push(prevWord.text);
                  wordBuf.wtimes.push(prevWord.wtime);
                  wordBuf.wdurations.push(200);
                  prevWord = null;
                }
                // Flush any remaining visemes + words
                if (visemeBuf.visemes.length || wordBuf.words.length) {
                  const SUBTITLE_DELAY_MS = 800;
                  const finalWt = wordBuf.wtimes.splice(0, wordBuf.wtimes.length);
                  const finalWtShifted = finalWt.map(t => t + SUBTITLE_DELAY_MS);
                  head.streamAudio({
                    audio: new ArrayBuffer(0),
                    visemes: visemeBuf.visemes.splice(0, visemeBuf.visemes.length),
                    vtimes: visemeBuf.vtimes.splice(0, visemeBuf.vtimes.length),
                    vdurations: visemeBuf.vdurations.splice(0, visemeBuf.vdurations.length),
                    words: wordBuf.words.splice(0, wordBuf.words.length),
                    wtimes: finalWtShifted,
                    wdurations: wordBuf.wdurations.splice(0, wordBuf.wdurations.length),
                  });
                }
                head.streamNotifyEnd();
                resolve();
              } else {
                reject(new Error(`Speech synthesis failed: reason ${result.reason}`));
              }
            },
            (error: string) => {
              reject(new Error(`Speech synthesis error: ${error}`));
            }
          );
        });
      } catch (err) {
        console.error("Speak error:", err);
        setSpeaking(false);
        // On error, still reveal the text so the user can read the answer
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
        setMessages((prev) =>
          prev.map((m) =>
            m.id === sysId
              ? { ...m, text: `"${file.name}" uploaded — ${data.total_topics} topics extracted. Starting lecture…` }
              : m
          )
        );

        // Auto-start first lecture
        const lectureRes = await fetch("/lesson/start", { method: "POST" });
        const lectureData = await lectureRes.json();
        if (lectureRes.ok && lectureData.lesson) {
          const twinId = ++msgIdCounter;
          const topicDisplay = `[${lectureData.current_topic}]\n\n${lectureData.lesson}`;
          setMessages((prev) => [
            ...prev,
            {
              id: twinId,
              role: "twin",
              text: "Preparing lecture…",
              status: "thinking",
            },
          ]);
          await speakText(lectureData.lesson, twinId, topicDisplay);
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

      // Don't reveal answer text yet — speakText will show it on
      // the first audio chunk so text + lip sync appear together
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
    setMessages((prev) => [
      ...prev,
      { id: twinId, role: "twin", text: "Loading next topic…", status: "thinking" },
    ]);

    try {
      prewarmSynthesizer();

      const res = await fetch("/lesson/next", { method: "POST" });
      const data = await res.json();

      const lesson = data.lesson || "All topics completed.";
      const topicLabel = data.current_topic ? `[${data.current_topic}]\n\n` : "";
      const topicDisplay = `${topicLabel}${lesson}`;

      // Don't reveal text yet — speakText shows it on first audio chunk
      await speakText(lesson, twinId, topicDisplay);
    } catch (err) {
      console.error("Next lecture error:", err);
      setMessages((prev) =>
        prev.map((m) =>
          m.id === twinId ? { ...m, text: `Error: ${err}`, status: "done" } : m
        )
      );
    }
  }, [speakText]);

  // Mood controls
  const setMoodManual = useCallback((mood: string) => {
    headRef.current?.setMood(mood);
    setDetectedMood(mood as Emotion);
  }, []);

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
    return sentences.map((sent, sIdx) => {
      let cls = "chalk-sentence";
      if (isSpeaking && highlightSentenceIndex >= 0) {
        if (sIdx === highlightSentenceIndex) cls += " active-sentence";
        else if (sIdx < highlightSentenceIndex) cls += " spoken-sentence";
        else cls += " upcoming-sentence";
      }
      return (
        <span key={sIdx} className={cls}>
          {sent}
        </span>
      );
    });
  };

  return (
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

        {/* Model selector bar */}
        {!loading && !error && (
          <div className="model-bar">
            {AVATAR_MODELS.map((m) => (
              <button
                key={m.id}
                className={`model-btn ${selectedModel.id === m.id ? "model-active" : ""}`}
                onClick={() => handleModelChange(m)}
                disabled={loading}
              >
                {m.label}
              </button>
            ))}
          </div>
        )}

        {/* Mood bar */}
        {!loading && !error && (
          <div className="mood-bar">
            {["neutral", "happy", "angry", "sad", "love", "fear"].map((mood) => (
              <button
                key={mood}
                className={`mood-btn ${detectedMood === mood ? "mood-active" : ""}`}
                onClick={() => setMoodManual(mood)}
              >
                {mood}
              </button>
            ))}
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
  );
}
