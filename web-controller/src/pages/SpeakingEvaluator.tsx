import { useRef, useState, useEffect, useCallback } from "react";
import Navbar from "../components/Navbar";
import "./SpeakingEvaluator.css";

/* eslint-disable @typescript-eslint/no-explicit-any */

// ── Feedback helpers ──────────────────────────────────────────────────────────
function getFeedback(metric: string, value: number) {
  switch (metric) {
    case "eyeContact":
      if (value > 80) return { status: "good" as const, message: "Excellent eye contact! You appear confident and engaged." };
      if (value > 60) return { status: "average" as const, message: "Good eye contact. Try to maintain it more consistently." };
      return { status: "poor" as const, message: "Work on improving your eye contact to engage better with your audience." };
    case "fillerWords":
      if (value < 3) return { status: "good" as const, message: "Minimal use of filler words. Your speech sounds clear and purposeful." };
      if (value < 8) return { status: "average" as const, message: "Moderate use of filler words. Try to reduce them for more impact." };
      return { status: "poor" as const, message: "High use of filler words. Practice speaking with more deliberate pauses instead." };
    case "wpm":
      if (value > 130 && value < 170) return { status: "good" as const, message: "Ideal speaking pace that's easy to follow." };
      if (value > 100 && value < 190) return { status: "average" as const, message: "Your pace is reasonable but could be optimized for better comprehension." };
      if (value < 100) return { status: "poor" as const, message: "Your speaking pace is a bit slow. Try to be more dynamic." };
      return { status: "poor" as const, message: "You're speaking too quickly. Slow down for better clarity." };
    default:
      return { status: "average" as const, message: "" };
  }
}

const STATUS_ICON: Record<string, string> = {
  good: "\u2714",
  average: "\u26A0",
  poor: "\u2716",
};

// ═══════════════════════════════════════════════════════════════════════════════
type Step = "record" | "analyze" | "report";

interface Report {
  "Eye Contact": string;
  "Filler Words": number;
  WPM: number;
  Transcript: string;
}

export default function SpeakingEvaluator() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);

  const [step, setStep] = useState<Step>("record");
  const [cameraLoading, setCameraLoading] = useState(true);
  const [permissionDenied, setPermissionDenied] = useState(false);
  const [isRecording, setIsRecording] = useState(false);
  const [recordingTime, setRecordingTime] = useState(0);
  const [countdown, setCountdown] = useState(0);

  const [videoBlob, setVideoBlob] = useState<Blob | null>(null);
  const [processing, setProcessing] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [report, setReport] = useState<Report | null>(null);

  // ── Initialize camera on mount ──────────────────────────────────────────────
  useEffect(() => {
    let stream: MediaStream | null = null;

    (async () => {
      setCameraLoading(true);
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: true });
        streamRef.current = stream;
        if (videoRef.current) videoRef.current.srcObject = stream;
        setPermissionDenied(false);
      } catch {
        setPermissionDenied(true);
      } finally {
        setCameraLoading(false);
      }
    })();

    return () => {
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (streamRef.current) streamRef.current.getTracks().forEach((t) => t.stop());
    };
  }, []);

  // ── Recording timer ─────────────────────────────────────────────────────────
  useEffect(() => {
    if (isRecording) {
      timerRef.current = setInterval(() => setRecordingTime((t) => t + 1), 1000);
    } else if (timerRef.current) {
      clearInterval(timerRef.current);
    }
    return () => { if (timerRef.current) clearInterval(timerRef.current); };
  }, [isRecording]);

  // ── Countdown handler ──────────────────────────────────────────────────────
  useEffect(() => {
    if (countdown <= 0) return;
    const id = setTimeout(() => {
      if (countdown === 1) {
        setCountdown(0);
        beginRecording();
      } else {
        setCountdown((c) => c - 1);
      }
    }, 1000);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [countdown]);

  const formatTime = (s: number) => {
    const m = Math.floor(s / 60).toString().padStart(2, "0");
    const sec = (s % 60).toString().padStart(2, "0");
    return `${m}:${sec}`;
  };

  // ── Recording logic ─────────────────────────────────────────────────────────
  const beginRecording = useCallback(() => {
    const stream = streamRef.current;
    if (!stream) return;

    chunksRef.current = [];
    const recorder = new MediaRecorder(stream, { mimeType: "video/webm" });
    recorder.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
    recorder.onstop = () => {
      const blob = new Blob(chunksRef.current, { type: "video/webm" });
      setVideoBlob(blob);
      setStep("analyze");
    };
    mediaRecorderRef.current = recorder;
    setRecordingTime(0);
    recorder.start();
    setIsRecording(true);
  }, []);

  const startRecording = () => { setCountdown(3); };

  const stopRecording = () => {
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== "inactive") {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  // ── Upload & analyze ────────────────────────────────────────────────────────
  const analyzeRecording = useCallback(async () => {
    if (!videoBlob) return;
    setProcessing(true);
    setError(null);
    setUploadProgress(0);

    try {
      const fd = new FormData();
      fd.append("video", videoBlob, "recording.webm");
      fd.append("audio", videoBlob, "audio.webm"); // webm contains audio track

      const xhr = new XMLHttpRequest();
      const result = await new Promise<Report>((resolve, reject) => {
        xhr.upload.onprogress = (e) => {
          if (e.lengthComputable) setUploadProgress(Math.round((e.loaded / e.total) * 100));
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            const data = JSON.parse(xhr.responseText);
            resolve(data.report);
          } else {
            reject(new Error(`Server returned ${xhr.status}`));
          }
        };
        xhr.onerror = () => reject(new Error("Network error"));
        xhr.open("POST", "/speaking-evaluator/upload");
        xhr.send(fd);
      });

      setReport(result);
      setStep("report");
    } catch (err: any) {
      setError(err.message || "Analysis failed. Please try again.");
    } finally {
      setProcessing(false);
    }
  }, [videoBlob]);

  // ── Reset ───────────────────────────────────────────────────────────────────
  const resetAll = () => {
    setStep("record");
    setVideoBlob(null);
    setReport(null);
    setError(null);
    setUploadProgress(0);
    // Re-attach camera to live view
    if (streamRef.current && videoRef.current) {
      videoRef.current.srcObject = streamRef.current;
    }
  };

  // ═══════════════════════════════════════════════════════════════════════════
  const eyeVal = report ? parseFloat(report["Eye Contact"]) : 0;
  const fillerVal = report ? report["Filler Words"] : 0;
  const wpmVal = report ? report["WPM"] : 0;

  const eyeFb = getFeedback("eyeContact", eyeVal);
  const fillerFb = getFeedback("fillerWords", fillerVal);
  const wpmFb = getFeedback("wpm", wpmVal);

  return (
    <div className="se-page">
      <Navbar />
      <main className="se-main">
        <h1 className="se-title">Speaking Evaluator</h1>

        {/* Step indicator */}
        <div className="se-steps">
          {(["record", "analyze", "report"] as Step[]).map((s, i) => (
            <div
              key={s}
              className={`se-step ${
                step === s ? "active" : (["record", "analyze", "report"].indexOf(step) > i ? "done" : "")
              }`}
            >
              <span className="se-step-num">{i + 1}</span>
              {s === "record" ? "Record" : s === "analyze" ? "Analyze" : "Report"}
            </div>
          ))}
        </div>

        {/* ── STEP 1: Record ─────────────────────────────────────────────── */}
        {step === "record" && (
          <div className="se-card">
            {cameraLoading && (
              <div className="se-camera-loading">
                <div className="se-spinner" />
                <span>Initializing camera…</span>
              </div>
            )}

            {permissionDenied && (
              <div className="se-permission-error">
                <p>Camera access denied. Please allow camera &amp; mic access and reload.</p>
                <button className="se-btn se-btn-primary" onClick={() => window.location.reload()}>
                  Try Again
                </button>
              </div>
            )}

            {!cameraLoading && !permissionDenied && (
              <>
                <div className="se-video-wrap">
                  <video ref={videoRef} autoPlay playsInline muted />
                  {countdown > 0 && <div className="se-countdown">{countdown}</div>}
                  {isRecording && (
                    <div className="se-rec-badge">
                      <span className="se-rec-dot" />
                      {formatTime(recordingTime)}
                    </div>
                  )}
                </div>

                <div className="se-actions">
                  {!isRecording ? (
                    <button
                      className="se-btn se-btn-primary"
                      onClick={startRecording}
                      disabled={countdown > 0}
                    >
                      Start Recording
                    </button>
                  ) : (
                    <button className="se-btn se-btn-danger" onClick={stopRecording}>
                      Stop Recording
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        )}

        {/* ── STEP 2: Analyze ────────────────────────────────────────────── */}
        {step === "analyze" && (
          <div className="se-card">
            {videoBlob && (
              <div className="se-preview">
                <h3>Recording Preview</h3>
                <video src={URL.createObjectURL(videoBlob)} controls />
              </div>
            )}

            {error && <div className="se-error">{error}</div>}

            <div className="se-actions">
              <button className="se-btn se-btn-secondary" onClick={resetAll} disabled={processing}>
                Re-record
              </button>
              <button
                className="se-btn se-btn-primary"
                onClick={analyzeRecording}
                disabled={processing || !videoBlob}
              >
                {processing ? "Analyzing…" : "Analyze My Speech"}
              </button>
            </div>

            {uploadProgress > 0 && uploadProgress < 100 && (
              <div className="se-progress-bar">
                <div className="se-progress-track">
                  <div className="se-progress-fill" style={{ width: `${uploadProgress}%` }} />
                </div>
                <div className="se-progress-label">{uploadProgress}% uploaded</div>
              </div>
            )}
          </div>
        )}

        {/* ── STEP 3: Report ─────────────────────────────────────────────── */}
        {step === "report" && report && (
          <div className="se-card">
            <h2 className="se-report-header">Performance Analysis</h2>

            <div className="se-metrics">
              <div className={`se-metric-card ${eyeFb.status}`}>
                <div className="se-metric-title">
                  Eye Contact <span>{STATUS_ICON[eyeFb.status]}</span>
                </div>
                <div className="se-metric-value">{eyeVal}%</div>
                <div className="se-metric-desc">{eyeFb.message}</div>
              </div>

              <div className={`se-metric-card ${fillerFb.status}`}>
                <div className="se-metric-title">
                  Filler Words <span>{STATUS_ICON[fillerFb.status]}</span>
                </div>
                <div className="se-metric-value">{fillerVal}</div>
                <div className="se-metric-desc">{fillerFb.message}</div>
              </div>

              <div className={`se-metric-card ${wpmFb.status}`}>
                <div className="se-metric-title">
                  Speaking Rate <span>{STATUS_ICON[wpmFb.status]}</span>
                </div>
                <div className="se-metric-value">{wpmVal} WPM</div>
                <div className="se-metric-desc">{wpmFb.message}</div>
              </div>
            </div>

            <div className="se-transcript">
              <h3>Speech Transcript</h3>
              <div className="se-transcript-text">
                {report["Transcript"] || "No transcript available."}
              </div>
            </div>

            <div className="se-recommendations">
              <h3>Improvement Recommendations</h3>
              <div className="se-rec-list">
                <div className={`se-rec-item ${eyeFb.status}`}>
                  {STATUS_ICON[eyeFb.status]} {eyeFb.message}
                </div>
                <div className={`se-rec-item ${fillerFb.status}`}>
                  {STATUS_ICON[fillerFb.status]} {fillerFb.message}
                </div>
                <div className={`se-rec-item ${wpmFb.status}`}>
                  {STATUS_ICON[wpmFb.status]} {wpmFb.message}
                </div>
              </div>
            </div>

            <div className="se-actions">
              <button className="se-btn se-btn-primary" onClick={resetAll}>
                Try Again
              </button>
            </div>
          </div>
        )}
      </main>
    </div>
  );
}
