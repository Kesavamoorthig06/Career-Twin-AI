const API = "/api/interview";

export async function startInterview(formData: FormData) {
  const res = await fetch(`${API}/upload-and-analyze`, {
    method: "POST",
    body: formData,
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to start interview" }));
    throw new Error(err.detail || "Failed to start interview");
  }
  return res.json();
}

export async function submitAnswer(sessionId: string, answer: string) {
  const res = await fetch(`${API}/answer`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ session_id: sessionId, answer }),
  });
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to submit answer" }));
    throw new Error(err.detail || "Failed to submit answer");
  }
  return res.json();
}

export async function getSessionState(sessionId: string) {
  const res = await fetch(`${API}/session/${encodeURIComponent(sessionId)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Session not found" }));
    throw new Error(err.detail || "Session not found");
  }
  return res.json();
}

export async function getFinalReport(sessionId: string) {
  const res = await fetch(`${API}/final-report/${encodeURIComponent(sessionId)}`);
  if (!res.ok) {
    const err = await res.json().catch(() => ({ detail: "Failed to get report" }));
    throw new Error(err.detail || "Failed to get report");
  }
  return res.json();
}

export async function checkEnvironment(payload: {
  noise_level: number;
  speech_supported: boolean;
  mic_api_supported: boolean;
  audio_processing_supported: boolean;
  secure_context: boolean;
}) {
  const res = await fetch(`${API}/environment-check`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
  if (!res.ok) throw new Error("Environment check failed");
  return res.json();
}
