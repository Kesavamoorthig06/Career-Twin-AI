import { useState, useRef, useCallback, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { TalkingHead } from "@met4citizen/talkinghead";
import Navbar from "../components/Navbar";
import * as api from "../services/interviewService";
import "./MockInterview.css";

/* eslint-disable @typescript-eslint/no-explicit-any */
declare const SpeechSDK: any;

const STAGE_LABELS: Record<string, string> = {
  candidate_introduction: "Candidate Introduction",
  resume_project_discussion: "Resume & Project Discussion",
  core_technical_questions: "Core Technical Questions",
  coding_problem_solving: "Coding / Problem Solving",
  system_architecture_discussion: "System / Architecture Discussion",
  scenario_based_questions: "Scenario-Based Questions",
  candidate_questions: "Candidate Questions",
  interview_evaluation: "Interview Evaluation",
  round_end: "Round End",
};

const INTERVIEW_FLOW = [
  "candidate_introduction",
  "resume_project_discussion",
  "core_technical_questions",
  "coding_problem_solving",
  "system_architecture_discussion",
  "scenario_based_questions",
  "candidate_questions",
  "interview_evaluation",
  "round_end",
];

// ── Interviewer avatar ───────────────────────────────────────────────────────
const INTERVIEWER_AVATAR = {
  id: "avaturn", label: "Avaturn", url: "/avatars/avaturn.glb", body: "F" as const,
};

// ── Azure viseme ID → TalkingHead viseme name ───────────────────────────────
const VISEME_MAP = [
  /* 0  */ "sil",   /* 1  */ "aa",  /* 2  */ "aa",  /* 3  */ "O",
  /* 4  */ "E",    /* 5  */ "RR",  /* 6  */ "I",   /* 7  */ "U",
  /* 8  */ "O",    /* 9  */ "O",   /* 10 */ "O",   /* 11 */ "I",
  /* 12 */ "kk",   /* 13 */ "RR",  /* 14 */ "nn",  /* 15 */ "SS",
  /* 16 */ "CH",   /* 17 */ "TH",  /* 18 */ "FF",  /* 19 */ "DD",
  /* 20 */ "kk",   /* 21 */ "PP",
];

// ── STT language mapping ─────────────────────────────────────────────────────
const STT_LANG: Record<string, string> = {
  "en-IN": "en-IN",
  "hi-IN": "hi-IN",
  "ta-IN": "ta-IN",
  "te-IN": "te-IN",
};

// ── Azure TTS voices per language ────────────────────────────────────────────
const LANG_VOICES: Record<string, { lang: string; voice: string }> = {
  "en-IN": { lang: "en-IN", voice: "en-IN-NeerjaNeural" },
  "hi-IN": { lang: "hi-IN", voice: "hi-IN-SwaraNeural" },
  "ta-IN": { lang: "ta-IN", voice: "ta-IN-PallaviNeural" },
  "te-IN": { lang: "te-IN", voice: "te-IN-ShrutiNeural" },
};

// ── TTS synthesizer management ───────────────────────────────────────────────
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
  tokenExpiry = now + 9 * 60 * 1000;
  sessionStorage.setItem("azure-region", data.region);
  return data;
}

function getAtsLabel(score: number) {
  if (score >= 80) return "Highly Relevant";
  if (score >= 60) return "Moderately Relevant";
  if (score >= 40) return "Partially Relevant";
  return "Low Relevance";
}

export default function MockInterview() {
  const navigate = useNavigate();
  const resumeRef = useRef<HTMLInputElement>(null);
  const avatarRef = useRef<HTMLDivElement>(null);
  const headRef = useRef<TalkingHead | null>(null);

  // ── Setup state ──
  const [jd, setJd] = useState("");
  const [language, setLanguage] = useState("en-IN");
  const [starting, setStarting] = useState(false);
  const [selectedAvatar] = useState(INTERVIEWER_AVATAR);

  // ── Avatar loading state ──
  const [avatarLoading, setAvatarLoading] = useState(true);
  const [avatarProgress, setAvatarProgress] = useState(0);
  const [avatarReady, setAvatarReady] = useState(false);

  // ── Interview state ──
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState("");
  const [answerSource, setAnswerSource] = useState<"none" | "voice">("none");
  const [submitting, setSubmitting] = useState(false);
  const [recording, setRecording] = useState(false);
  const [speaking, setSpeaking] = useState(false);

  const [atsScore, setAtsScore] = useState<number | null>(null);
  const [atsRelevance, setAtsRelevance] = useState("-");
  const [matchedKw, setMatchedKw] = useState("-");
  const [missingKw, setMissingKw] = useState("-");
  const [domain, setDomain] = useState("-");
  const [stage, setStage] = useState("-");

  const recognitionRef = useRef<any>(null);
  const synthGenRef = useRef(0);

  // ── Session persistence helpers ────────────────────────────────────────────
  const SESSION_KEY = "mi_active_session";

  const persistSession = useCallback(
    (sid: string, data: Record<string, unknown>) => {
      sessionStorage.setItem(SESSION_KEY, JSON.stringify({ sessionId: sid, ...data }));
    },
    []
  );

  // Restore session from sessionStorage on mount (handles page reload)
  useEffect(() => {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return;
    try {
      const saved = JSON.parse(raw);
      if (!saved.sessionId) return;
      // Re-fetch live state from backend to confirm session still exists
      api.getSessionState(saved.sessionId)
        .then((data) => {
          setSessionId(data.session_id);
          setQuestion(data.current_question || "");
          setStage(STAGE_LABELS[data.stage] || data.stage);
          setAtsScore(data.ats_score);
          setAtsRelevance(getAtsLabel(data.ats_score));
          setMatchedKw((data.matched_keywords || []).slice(0, 20).join(", ") || "-");
          setMissingKw((data.missing_keywords || []).slice(0, 20).join(", ") || "-");
          setDomain(data.domain);
        })
        .catch(() => {
          // Session expired or not found — clear storage
          sessionStorage.removeItem(SESSION_KEY);
        });
    } catch {
      sessionStorage.removeItem(SESSION_KEY);
    }
  }, []);

  // Warn before unload during active interview
  useEffect(() => {
    if (!sessionId) return;
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [sessionId]);

  // ── Initialize TalkingHead avatar ──────────────────────────────────────────
  useEffect(() => {
    if (!avatarRef.current || headRef.current) return;

    const head = new TalkingHead(avatarRef.current, {
      lipsyncModules: ["en"],
      cameraView: "upper",
      cameraRotateEnable: true,
      cameraPanEnable: false,
      cameraZoomEnable: true,
    });
    headRef.current = head;

    (async () => {
      try {
        await head.showAvatar(
          {
            url: selectedAvatar.url,
            body: selectedAvatar.body,
            avatarMood: "neutral",
            lipsyncLang: "en",
          },
          (ev: ProgressEvent) => {
            if (ev.lengthComputable) {
              setAvatarProgress(Math.round((ev.loaded / ev.total) * 100));
            }
          }
        );
        await head.playPose("straight", null, 60);
        setAvatarLoading(false);
        setAvatarReady(true);
        head.start();
      } catch (err: unknown) {
        console.error("Failed to load avatar:", err);
        setAvatarLoading(false);
      }
    })();

    return () => { head.stop(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Pre-warm TTS token on mount
  useEffect(() => { getAuthToken().catch(() => {}); }, []);

  // Track active synthesizer so we can cancel it
  const activeSynthRef = useRef<any>(null);

  // ── Speak question with 3D avatar + Azure TTS ─────────────────────────────
  const speakWithAvatar = useCallback(async (text: string) => {
    const head = headRef.current;
    if (!head || !text) return;

    // Cancel any in-progress speech / streaming
    if (activeSynthRef.current) {
      try { activeSynthRef.current.close(); } catch {}
      activeSynthRef.current = null;
    }
    head.stopSpeaking();
    if (head.isStreaming) {
      head.streamInterrupt();
    }

    // Generation ID — ignore callbacks from stale synthesizers
    const gen = ++synthGenRef.current;
    setSpeaking(true);

    const lv = LANG_VOICES[language] || LANG_VOICES["en-IN"];
    const escaped = text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
    const ssml = [
      `<speak version="1.0" xmlns="http://www.w3.org/2001/10/synthesis"`,
      ` xml:lang="${lv.lang}">`,
      `<voice name="${lv.voice}">`,
      `<prosody rate="-5%">${escaped}</prosody>`,
      `</voice></speak>`,
    ].join("");

    try {
      // Create a FRESH synthesizer every time to avoid stale event handler issues
      const { token, region } = await getAuthToken();
      if (gen !== synthGenRef.current) return; // cancelled while fetching token
      const config = SpeechSDK.SpeechConfig.fromAuthorizationToken(token, region);
      config.speechSynthesisOutputFormat =
        SpeechSDK.SpeechSynthesisOutputFormat.Raw48Khz16BitMonoPcm;
      const synthesizer = new SpeechSDK.SpeechSynthesizer(config, null);
      activeSynthRef.current = synthesizer;

      // Viseme buffer — collect Azure visemes and flush with each audio chunk
      const visemeBuf = { visemes: [] as string[], vtimes: [] as number[], vdurations: [] as number[] };
      let prevViseme: { viseme: string; vtime: number } | null = null;

      // Set up viseme handler BEFORE starting stream or synthesis
      synthesizer.visemeReceived = (
        _s: unknown,
        e: { visemeId?: number; audioOffset?: number }
      ) => {
        if (gen !== synthGenRef.current) return;
        if (e.visemeId == null || e.audioOffset == null) return;
        const vtime = e.audioOffset / 10000; // 100-ns ticks → ms
        const viseme = VISEME_MAP[e.visemeId] ?? "sil";
        if (prevViseme) {
          let vduration = vtime - prevViseme.vtime;
          if (vduration < 20) vduration = 20;
          visemeBuf.visemes.push(prevViseme.viseme);
          visemeBuf.vtimes.push(prevViseme.vtime);
          visemeBuf.vdurations.push(vduration);
        }
        prevViseme = { viseme, vtime };
      };

      // Set up audio chunk handler BEFORE starting synthesis
      synthesizer.synthesizing = (
        _s: unknown,
        e: { result?: { audioData?: ArrayBuffer } }
      ) => {
        if (gen !== synthGenRef.current) return;
        try {
          if (e.result?.audioData?.byteLength) {
            console.log("[TTS] audio chunk:", e.result.audioData.byteLength, "bytes, visemes queued:", visemeBuf.visemes.length);
            head.streamAudio({
              audio: e.result.audioData,
              visemes: visemeBuf.visemes.splice(0),
              vtimes: visemeBuf.vtimes.splice(0),
              vdurations: visemeBuf.vdurations.splice(0),
            });
          }
        } catch (err) {
          console.error("[TTS] streamAudio error:", err);
        }
      };

      // Now start the TalkingHead stream
      await head.streamStart(
        { sampleRate: 48000, mood: "neutral", waitForAudioChunks: true },
        () => { head.speakWithHands(0, 0.8); },
        () => {
          setSpeaking(false);
          head.setMood("neutral");
        },
        null
      );

      if (gen !== synthGenRef.current) return; // cancelled during streamStart

      // Safety timeout — if no audio arrives within 15s, abort
      const ttsTimeout = setTimeout(() => {
        if (gen !== synthGenRef.current) return;
        console.warn("[TTS] Timeout — no audio after 15s, aborting");
        try { synthesizer.close(); } catch {}
        if (activeSynthRef.current === synthesizer) activeSynthRef.current = null;
        if (head.isStreaming) head.streamInterrupt();
        setSpeaking(false);
      }, 15000);

      // Now start synthesis — audio chunks will flow into streamAudio
      synthesizer.speakSsmlAsync(
        ssml,
        () => {
          clearTimeout(ttsTimeout);
          if (gen !== synthGenRef.current) { try { synthesizer.close(); } catch {} return; }
          console.log("[TTS] synthesis complete");
          // Flush the last pending viseme
          if (prevViseme) {
            visemeBuf.visemes.push(prevViseme.viseme);
            visemeBuf.vtimes.push(prevViseme.vtime);
            visemeBuf.vdurations.push(100);
            prevViseme = null;
          }
          if (visemeBuf.visemes.length) {
            try {
              head.streamAudio({
                audio: new ArrayBuffer(0),
                visemes: visemeBuf.visemes.splice(0),
                vtimes: visemeBuf.vtimes.splice(0),
                vdurations: visemeBuf.vdurations.splice(0),
              });
            } catch {}
          }
          head.streamNotifyEnd();
          // Close this synthesizer — we'll create a new one next time
          try { synthesizer.close(); } catch {}
          if (activeSynthRef.current === synthesizer) activeSynthRef.current = null;
        },
        (err: unknown) => {
          clearTimeout(ttsTimeout);
          console.error("TTS error:", err);
          if (head.isStreaming) head.streamInterrupt();
          setSpeaking(false);
          try { synthesizer.close(); } catch {}
          if (activeSynthRef.current === synthesizer) activeSynthRef.current = null;
        }
      );
    } catch (err) {
      console.error("speakWithAvatar error:", err);
      setSpeaking(false);
    }
  }, [language]);

  // ── Start interview ───────────────────────────────────────────────────────
  const handleStart = useCallback(async () => {
    const files = resumeRef.current?.files;
    if (!files?.length || !jd.trim()) {
      alert("Please upload resume and paste job description.");
      return;
    }
    setStarting(true);
    try {
      const fd = new FormData();
      fd.append("resume", files[0]);
      fd.append("job_description", jd.trim());
      fd.append("language", language);
      const data = await api.startInterview(fd);
      setSessionId(data.session_id);
      setQuestion(data.current_question);
      setStage(STAGE_LABELS[data.stage] || data.stage);
      setAtsScore(data.ats_score);
      setAtsRelevance(getAtsLabel(data.ats_score));
      setMatchedKw((data.matched_keywords || []).slice(0, 20).join(", ") || "-");
      setMissingKw((data.missing_keywords || []).slice(0, 20).join(", ") || "-");
      setDomain(data.domain);
      persistSession(data.session_id, { stage: data.stage });
      speakWithAvatar(data.current_question);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to start");
    } finally {
      setStarting(false);
    }
  }, [jd, language, speakWithAvatar, persistSession]);

  // ── Submit answer ──────────────────────────────────────────────────────────
  const handleSubmitAnswer = useCallback(async () => {
    console.log("[SUBMIT] handleSubmitAnswer called, sessionId =", sessionId, ", answer length =", answer.length, ", answerSource =", answerSource);
    if (!sessionId) { alert("Interview not started."); return; }
    if (!answer.trim()) {
      console.warn("[SUBMIT] Blocked — answer empty.");
      alert("Please provide your answer before submitting.");
      return;
    }
    setSubmitting(true);
    try {
      const data = await api.submitAnswer(sessionId, answer.trim());
      if (data.stage === "complete" || data.stage === "round_end" || data.stage === "interview_evaluation" || data.final_report) {
        setStage(STAGE_LABELS[data.stage] || "Round End");
        setQuestion("Interview completed.");
        sessionStorage.removeItem(SESSION_KEY);
        localStorage.setItem("latestInterviewReport", JSON.stringify(data.final_report || {}));
        localStorage.setItem("latestInterviewSessionId", sessionId);
        navigate(`/interview/report?session_id=${encodeURIComponent(sessionId)}`);
        return;
      }
      setStage(STAGE_LABELS[data.stage] || data.stage);
      setQuestion(data.next_question);
      setAnswer("");
      setAnswerSource("none");
      persistSession(sessionId, { stage: data.stage });
      speakWithAvatar(data.next_question);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Failed to submit");
    } finally {
      setSubmitting(false);
    }
  }, [sessionId, answer, answerSource, navigate, speakWithAvatar, persistSession]);

  // ── Mic recording (Web Speech API) ─────────────────────────────────────────
  const recordingRef = useRef(false);
  const handleRecord = useCallback(() => {
    console.log("[MIC] handleRecord called, recording =", recordingRef.current);

    if (recordingRef.current) {
      console.log("[MIC] Stopping recognition...");
      recordingRef.current = false;
      const rec = recognitionRef.current;
      if (rec) { try { rec.abort(); } catch {} }
      recognitionRef.current = null;
      setRecording(false);
      return;
    }

    const SR = (window as any).SpeechRecognition || (window as any).webkitSpeechRecognition;
    console.log("[MIC] SpeechRecognition API available:", !!SR);
    if (!SR) {
      alert("Speech recognition not supported in this browser. Please use Chrome or Edge.");
      return;
    }

    setAnswer("");
    setAnswerSource("none");
    recordingRef.current = true;
    setRecording(true);

    let finalTranscript = "";

    function createAndStart() {
      if (!recordingRef.current) return;

      const rec = new SR();
      const sttLang = STT_LANG[language] || "en-US";
      rec.lang = sttLang;
      rec.continuous = true;
      rec.interimResults = true;
      rec.maxAlternatives = 1;
      recognitionRef.current = rec;
      console.log("[MIC] Created SpeechRecognition, lang =", sttLang);

      rec.onstart = () => {
        console.log("[MIC] onstart — recognition service started");
      };

      rec.onaudiostart = () => console.log("[MIC] onaudiostart — mic capturing");
      rec.onspeechstart = () => console.log("[MIC] onspeechstart — speech detected");
      rec.onspeechend = () => console.log("[MIC] onspeechend — speech stopped");

      rec.onresult = (e: any) => {
        let interim = "";
        for (let i = e.resultIndex; i < e.results.length; i++) {
          const t = e.results[i][0].transcript;
          if (e.results[i].isFinal) {
            const trimmed = t.trim();
            if (finalTranscript && trimmed && !finalTranscript.endsWith(" ")) {
              finalTranscript += " ";
            }
            finalTranscript += trimmed;
            console.log("[MIC] FINAL:", JSON.stringify(trimmed), "conf:", e.results[i][0].confidence);
          } else {
            interim += t;
          }
        }
        const display = (finalTranscript + (interim ? " " + interim : "")).trim();
        setAnswer(display);
        if (display) setAnswerSource("voice");
        console.log("[MIC] display:", JSON.stringify(display));
      };

      rec.onerror = (e: any) => {
        console.error("[MIC] ERROR:", e.error, e.message);
        if (e.error === "not-allowed") {
          alert("Microphone access denied. Please allow mic in browser settings and reload.");
          recordingRef.current = false;
          setRecording(false);
        } else if (e.error === "network") {
          alert("Network error — Chrome's speech recognition requires internet connection.");
          recordingRef.current = false;
          setRecording(false);
        } else if (e.error === "no-speech") {
          // Chrome fires "no-speech" after ~5s silence — just ignore and let onend restart
          console.log("[MIC] no-speech error — will auto-restart");
        }
      };

      rec.onend = () => {
        console.log("[MIC] onend — transcript so far:", JSON.stringify(finalTranscript));
        if (recordingRef.current) {
          // Chrome auto-stops after ~60s or silence — just restart
          console.log("[MIC] Auto-restarting...");
          setTimeout(() => createAndStart(), 100);
        } else {
          setRecording(false);
        }
      };

      try {
        rec.start();
        console.log("[MIC] rec.start() called");
      } catch (err) {
        console.error("[MIC] rec.start() threw:", err);
        alert("Could not start microphone. Check permissions.");
        recordingRef.current = false;
        setRecording(false);
      }
    }

    createAndStart();
  }, [language]);

  const interviewStarted = !!sessionId;
  const currentStageIdx = INTERVIEW_FLOW.indexOf(
    Object.entries(STAGE_LABELS).find(([, v]) => v === stage)?.[0] || ""
  );
  const stageProgress = currentStageIdx >= 0
    ? Math.round(((currentStageIdx + 1) / INTERVIEW_FLOW.length) * 100)
    : 0;

  // ─────────────────────────────── RENDER ────────────────────────────────────
  return (
    <div className="mi-page">
      <Navbar />

      <main className={`mi-main ${interviewStarted ? "mi-interview" : "mi-setup"}`}>
        {/* ── LEFT: persistent avatar column (never unmounts) ── */}
        <section className="mi-left-panel">
          <div className="mi-avatar-canvas" ref={avatarRef}>
            {avatarLoading && (
              <div className="mi-avatar-loading">
                <div className="mi-spinner" />
                <p>Loading interviewer… {avatarProgress}%</p>
              </div>
            )}
          </div>



          {/* Interview-only: badges, progress, stats */}
          {interviewStarted && (
            <>
              <div className="mi-interviewer-info">
                <span className="mi-interviewer-badge">
                  {speaking ? "Speaking…" : "Interviewer"}
                </span>
                <span className="mi-stage-badge">{stage}</span>
              </div>
              <div className="mi-progress-bar">
                <div className="mi-progress-fill" style={{ width: `${stageProgress}%` }} />
              </div>
              <div className="mi-progress-label">
                Stage {currentStageIdx + 1} of {INTERVIEW_FLOW.length}
              </div>
              <div className="mi-compact-stats">
                <div className="mi-mini-stat">
                  <span className="mi-mini-label">Domain</span>
                  <span className="mi-mini-value">{domain}</span>
                </div>
                {atsScore !== null && (
                  <div className="mi-mini-stat">
                    <span className="mi-mini-label">ATS Score</span>
                    <span className="mi-mini-value">{atsScore}%
                      <small className="mi-mini-sub">{atsRelevance}</small>
                    </span>
                  </div>
                )}
              </div>
            </>
          )}
        </section>

        {/* ── RIGHT: setup form OR Q&A panel ── */}
        {!interviewStarted && (
          <div className="mi-setup-right">
            <header className="mi-header">
              <p className="mi-kicker">AI INTERVIEW STUDIO</p>
              <h1>Mock Interview</h1>
              <p className="mi-subtitle">
                Upload your resume and job description. Your AI interviewer will conduct a
                structured, voice-first interview with real-time evaluation.
              </p>
            </header>

            <div className="mi-setup-form">
              <label className="mi-label">Upload Resume (PDF)
                <input ref={resumeRef} type="file" accept="application/pdf" className="mi-file-input" />
              </label>
              <label className="mi-label">Job Description
                <textarea
                  className="mi-textarea"
                  rows={6}
                  value={jd}
                  onChange={(e) => setJd(e.target.value)}
                  placeholder="Paste the job description here…"
                />
              </label>
              <label className="mi-label">Language
                <select className="mi-select" value={language} onChange={(e) => setLanguage(e.target.value)}>
                  <option value="en-IN">English</option>
                  <option value="hi-IN">Hindi</option>
                  <option value="ta-IN">Tamil</option>
                  <option value="te-IN">Telugu</option>
                </select>
              </label>
              <button
                className="mi-btn mi-btn-primary mi-btn-lg"
                onClick={handleStart}
                disabled={starting || !avatarReady}
              >
                {starting ? "Starting Interview…" : !avatarReady ? "Loading Avatar…" : "Start Interview"}
              </button>
            </div>
          </div>
        )}

        {interviewStarted && (
          <section className="mi-qa-panel">
            <div className={`mi-question-card ${speaking ? "mi-speaking" : ""}`}>
              <div className="mi-q-header">
                <svg className="mi-q-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>
                <span className="mi-q-title">Interviewer Question</span>
                <button
                  className="mi-replay-btn"
                  onClick={() => speakWithAvatar(question)}
                  disabled={speaking}
                  title="Replay question"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/></svg>
                </button>
              </div>
              <p className="mi-question-text">{question}</p>
            </div>

            <div className="mi-answer-card">
              <div className="mi-a-header">
                <svg className="mi-a-icon" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
                <span className="mi-a-title">Your Answer</span>
                {recording && <span className="mi-recording-dot" />}
              </div>
              <textarea
                className="mi-answer-box mi-textarea"
                value={answer}
                onChange={(e) => {
                  if (!recording) {
                    setAnswer(e.target.value);
                    if (e.target.value.trim()) setAnswerSource("voice");
                    else setAnswerSource("none");
                  }
                }}
                readOnly={recording}
                placeholder={recording ? "Listening… speak now" : "Press the mic button and speak your answer"}
                rows={4}
              />

              <div className="mi-controls">
                <button
                  className={`mi-ctrl-btn ${recording ? "mi-ctrl-stop" : "mi-ctrl-mic"}`}
                  onClick={handleRecord}
                  disabled={speaking}
                >
                  {recording ? "Stop Recording" : "Record Answer"}
                </button>
                <button
                  className="mi-ctrl-btn mi-ctrl-submit"
                  onClick={handleSubmitAnswer}
                  disabled={submitting || !answer.trim() || speaking}
                >
                  {submitting ? "Evaluating…" : "Submit"}
                </button>
              </div>
            </div>

            {atsScore !== null && (
              <details className="mi-ats-details">
                <summary>ATS Keywords</summary>
                <div className="mi-ats-grid">
                  <div>
                    <p className="mi-kw-title">Matched</p>
                    <p className="mi-kw-list">{matchedKw}</p>
                  </div>
                  <div>
                    <p className="mi-kw-title">Missing</p>
                    <p className="mi-kw-list">{missingKw}</p>
                  </div>
                </div>
              </details>
            )}

            <div className="mi-timeline">
              {INTERVIEW_FLOW.map((key, i) => (
                <div
                  key={key}
                  className={`mi-tl-step ${
                    i < currentStageIdx ? "mi-tl-done" :
                    i === currentStageIdx ? "mi-tl-active" : ""
                  }`}
                >
                  <div className="mi-tl-dot" />
                  <span className="mi-tl-label">{STAGE_LABELS[key]}</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
