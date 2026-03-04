import { useRef, useState, useEffect, useCallback } from "react";
import { TalkingHead } from "@met4citizen/talkinghead";
import "./App.css";

// ─── Avatar ──────────────────────────────────────────────────────────────────
const AVATAR_URL = "/avatars/avaturn.glb";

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

// Azure blend shape ordering — each visemeReceived frame is an array of 55
// floats in this order. We map them to morph-target names for TalkingHead.
const AZURE_BLENDSHAPE_MAP = [
  /* 0  */ "eyeBlinkLeft",
  /* 1  */ "eyeLookDownLeft",
  /* 2  */ "eyeLookInLeft",
  /* 3  */ "eyeLookOutLeft",
  /* 4  */ "eyeLookUpLeft",
  /* 5  */ "eyeSquintLeft",
  /* 6  */ "eyeWideLeft",
  /* 7  */ "eyeBlinkRight",
  /* 8  */ "eyeLookDownRight",
  /* 9  */ "eyeLookInRight",
  /* 10 */ "eyeLookOutRight",
  /* 11 */ "eyeLookUpRight",
  /* 12 */ "eyeSquintRight",
  /* 13 */ "eyeWideRight",
  /* 14 */ "jawForward",
  /* 15 */ "jawLeft",
  /* 16 */ "jawRight",
  /* 17 */ "jawOpen",
  /* 18 */ "mouthClose",
  /* 19 */ "mouthFunnel",
  /* 20 */ "mouthPucker",
  /* 21 */ "mouthLeft",
  /* 22 */ "mouthRight",
  /* 23 */ "mouthSmileLeft",
  /* 24 */ "mouthSmileRight",
  /* 25 */ "mouthFrownLeft",
  /* 26 */ "mouthFrownRight",
  /* 27 */ "mouthDimpleLeft",
  /* 28 */ "mouthDimpleRight",
  /* 29 */ "mouthStretchLeft",
  /* 30 */ "mouthStretchRight",
  /* 31 */ "mouthRollLower",
  /* 32 */ "mouthRollUpper",
  /* 33 */ "mouthShrugLower",
  /* 34 */ "mouthShrugUpper",
  /* 35 */ "mouthPressLeft",
  /* 36 */ "mouthPressRight",
  /* 37 */ "mouthLowerDownLeft",
  /* 38 */ "mouthLowerDownRight",
  /* 39 */ "mouthUpperUpLeft",
  /* 40 */ "mouthUpperUpRight",
  /* 41 */ "browDownLeft",
  /* 42 */ "browDownRight",
  /* 43 */ "browInnerUp",
  /* 44 */ "browOuterUpLeft",
  /* 45 */ "browOuterUpRight",
  /* 46 */ "cheekPuff",
  /* 47 */ "cheekSquintLeft",
  /* 48 */ "cheekSquintRight",
  /* 49 */ "noseSneerLeft",
  /* 50 */ "noseSneerRight",
  /* 51 */ "tongueOut",
  /* 52 */ "headRotateZ",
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
}

function splitIntoSentences(input: string): Sentence[] {
  const raw = input.match(/[^.!?\n]+[.!?\n]*/g) || [input];
  const sentences: Sentence[] = [];
  for (const s of raw) {
    const trimmed = s.trim();
    if (!trimmed) continue;
    sentences.push({ text: trimmed, emotion: detectEmotion(trimmed), langKey: detectLang(trimmed) });
  }
  return sentences.length ? sentences : [{ text: input.trim(), emotion: "neutral", langKey: detectLang(input) }];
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
    SpeechSDK.SpeechSynthesisOutputFormat.Raw22050Hz16BitMonoPcm;

  cachedSynthesizer = new SpeechSDK.SpeechSynthesizer(config, null);
  return cachedSynthesizer;
}

export default function App() {
  const avatarRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<TalkingHead | null>(null);

  const [loading, setLoading] = useState(true);
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState("Hello! I am your virtual assistant.");
  const [speaking, setSpeaking] = useState(false);
  const [detectedMood, setDetectedMood] = useState<Emotion>("neutral");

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
            url: AVATAR_URL,
            body: "F",
            avatarMood: "neutral",
            lipsyncLang: "en",
          },
          (ev: ProgressEvent) => {
            if (ev.lengthComputable) {
              setProgress(Math.round((ev.loaded / ev.total) * 100));
            }
          }
        );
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
  }, []);

  // ─── Main speak handler (Azure Speech SDK + streaming blendshape visemes) ─
  const handleSpeak = useCallback(async () => {
    const head = headRef.current;
    if (!head || !text.trim()) return;

    // If already speaking, interrupt and start fresh
    if (speaking && head.isStreaming) {
      head.streamInterrupt();
    }

    setSpeaking(true);

    try {
      // 1. Detect emotion & set mood
      const sentences = splitIntoSentences(text);
      const dominantEmotion = sentences[0]?.emotion ?? "neutral";
      setDetectedMood(dominantEmotion);

      // 2. Build SSML with emotion styles + viseme request
      const ssml = buildFullSsml(sentences);

      // 3. Get Speech SDK synthesizer (token-authed, key stays server-side)
      const synthesizer = await getSynthesizer();

      // 4. Blendshape anim buffer — visemeReceived pushes here,
      //    synthesizing event splices and streams with audio chunks
      const animBuffer: Array<{
        name: string;
        delay: number;
        dt: number[];
        vs: Record<string, number[]>;
      }> = [];

      // 5. Start streaming session — audio plays as soon as first chunk arrives
      await head.streamStart(
        {
          sampleRate: 22050,
          mood: dominantEmotion,
          lipsyncType: "blendshapes",
          waitForAudioChunks: true,
        },
        () => {
          /* onAudioStart — playback has begun */
        },
        () => {
          /* onAudioEnd — all audio finished playing */
          setSpeaking(false);
          head.setMood("neutral");
          setDetectedMood("neutral");
        }
      );

      // 6. visemeReceived — parse blendshape frames, push to buffer
      synthesizer.visemeReceived = (
        _s: unknown,
        e: { animation?: string }
      ) => {
        try {
          if (!e.animation) return;
          const animation = JSON.parse(e.animation) as {
            FrameIndex: number;
            BlendShapes: number[][];
          };

          const vs: Record<string, number[]> = {};
          AZURE_BLENDSHAPE_MAP.forEach((mtName, i) => {
            vs[mtName] = animation.BlendShapes.map((frame) => frame[i]);
          });

          animBuffer.push({
            name: "blendshapes",
            delay: (animation.FrameIndex * 1000) / 60,
            dt: Array.from(
              { length: animation.BlendShapes.length },
              () => 1000 / 60
            ),
            vs,
          });
        } catch (err) {
          console.error("Viseme data error:", err);
        }
      };

      // 7. synthesizing — fires with each audio chunk BEFORE full synthesis
      //    completes, enabling near-instant playback start
      synthesizer.synthesizing = (
        _s: unknown,
        e: { result: { audioData: ArrayBuffer } }
      ) => {
        if (!head.isStreaming) return;
        head.streamAudio({
          audio: e.result.audioData,
          anims: animBuffer.splice(0, animBuffer.length),
        });
      };

      // 8. Kick off synthesis — audio streams incrementally via events above
      await new Promise<void>((resolve, reject) => {
        synthesizer.speakSsmlAsync(
          ssml,
          (result: { reason: number }) => {
            if (
              result.reason ===
              SpeechSDK.ResultReason.SynthesizingAudioCompleted
            ) {
              // Flush any remaining buffered anims
              if (animBuffer.length) {
                head.streamAudio({
                  audio: new ArrayBuffer(0),
                  anims: animBuffer.splice(0, animBuffer.length),
                });
              }
              // Tell worklet no more data is coming — it will fire
              // onAudioEnd after the last sample plays
              head.streamNotifyEnd();
              resolve();
            } else {
              reject(
                new Error(`Speech synthesis failed: reason ${result.reason}`)
              );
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
    }
  }, [text, speaking]);

  // Mood controls
  const setMoodManual = useCallback((mood: string) => {
    headRef.current?.setMood(mood);
    setDetectedMood(mood as Emotion);
  }, []);

  // Update detected mood live as user types
  const handleTextChange = useCallback(
    (e: React.ChangeEvent<HTMLInputElement>) => {
      const val = e.target.value;
      setText(val);
      if (val.trim()) setDetectedMood(detectEmotion(val));
    },
    []
  );

  return (
    <div id="app-container">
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

      {!loading && !error && (
        <div className="overlay">
          <div className="controls-row">
            <input
              type="text"
              value={text}
              onChange={handleTextChange}
              placeholder="Type something to say…"
              className="text-input"
              onKeyDown={(e) => e.key === "Enter" && handleSpeak()}
            />
            <button
              className={`speak-btn ${speaking ? "active" : ""}`}
              onClick={handleSpeak}
              disabled={speaking}
            >
              {speaking ? "Speaking…" : "Speak"}
            </button>
          </div>

          {detectedMood !== "neutral" && (
            <div className="mood-indicator">
              Detected:{" "}
              <span className={`mood-tag mood-${detectedMood}`}>
                {detectedMood}
              </span>
            </div>
          )}

          <div className="mood-bar">
            {["neutral", "happy", "angry", "sad", "love", "fear"].map(
              (mood) => (
                <button
                  key={mood}
                  className={`mood-btn ${detectedMood === mood ? "mood-active" : ""}`}
                  onClick={() => setMoodManual(mood)}
                >
                  {mood}
                </button>
              )
            )}
          </div>
        </div>
      )}
    </div>
  );
}
