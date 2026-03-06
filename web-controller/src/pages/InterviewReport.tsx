import { useState, useEffect } from "react";
import { useSearchParams, Link } from "react-router-dom";
import Navbar from "../components/Navbar";
import * as api from "../services/interviewService";
import "./InterviewReport.css";

interface ReportData {
  ats_score?: number;
  matched_keywords?: string[];
  missing_keywords?: string[];
  technical_score?: number;
  communication_score?: number;
  confidence_level?: string;
  overall_readiness?: string;
  strengths?: string[];
  weak_areas?: string[];
  recommendations?: string[];
  psychometric_traits?: Record<string, string>;
  stage_scores?: Record<string, number>;
  interview_summary?: string;
  domain?: string;
  [key: string]: unknown;
}

function pct(v: number | undefined) {
  return v != null ? `${v}%` : "–";
}

export default function InterviewReport() {
  const [params] = useSearchParams();
  const sessionId = params.get("session_id") || "";
  const [report, setReport] = useState<ReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  useEffect(() => {
    // Try localStorage first, then fetch
    const cached = localStorage.getItem("latestInterviewReport");
    const cachedSid = localStorage.getItem("latestInterviewSessionId");

    if (cached && cachedSid === sessionId) {
      try {
        setReport(JSON.parse(cached));
        setLoading(false);
        return;
      } catch { /* fall through */ }
    }

    if (!sessionId) {
      setError("No session ID provided.");
      setLoading(false);
      return;
    }

    api.getFinalReport(sessionId)
      .then((data) => setReport(data.final_report || data))
      .catch((err) => setError(err instanceof Error ? err.message : "Failed to load report"))
      .finally(() => setLoading(false));
  }, [sessionId]);

  if (loading) {
    return (
      <div className="ir-page">
        <Navbar />
        <main className="ir-container"><p className="ir-loading">Loading report…</p></main>
      </div>
    );
  }

  if (error || !report) {
    return (
      <div className="ir-page">
        <Navbar />
        <main className="ir-container">
          <p className="ir-error">{error || "No report data found."}</p>
          <Link to="/interview" className="ir-back">← Back to Interview</Link>
        </main>
      </div>
    );
  }

  const traits = report.psychometric_traits ? Object.entries(report.psychometric_traits) : [];
  const stages = report.stage_scores ? Object.entries(report.stage_scores) : [];

  return (
    <div className="ir-page">
      <Navbar />
      <main className="ir-container">
        <header className="ir-header">
          <p className="ir-kicker">Interview Performance</p>
          <h1>Your Interview Report</h1>
          {report.domain && <p className="ir-domain">Domain: {report.domain}</p>}
        </header>

        {/* Score cards */}
        <div className="ir-scores">
          <div className="ir-score-card">
            <span className="ir-score-label">ATS Score</span>
            <span className="ir-score-value">{pct(report.ats_score)}</span>
          </div>
          <div className="ir-score-card">
            <span className="ir-score-label">Technical</span>
            <span className="ir-score-value">{pct(report.technical_score)}</span>
          </div>
          <div className="ir-score-card">
            <span className="ir-score-label">Communication</span>
            <span className="ir-score-value">{pct(report.communication_score)}</span>
          </div>
          <div className="ir-score-card">
            <span className="ir-score-label">Confidence</span>
            <span className="ir-score-value">{report.confidence_level || "–"}</span>
          </div>
          <div className="ir-score-card ir-score-wide">
            <span className="ir-score-label">Overall Readiness</span>
            <span className="ir-score-value">{report.overall_readiness || "–"}</span>
          </div>
        </div>

        {/* Keywords */}
        {(report.matched_keywords?.length || report.missing_keywords?.length) && (
          <section className="ir-card">
            <h2>ATS Keywords</h2>
            <div className="ir-kw-grid">
              <div>
                <h3 className="ir-kw-title ir-kw-match">Matched</h3>
                <ul className="ir-kw-list">
                  {(report.matched_keywords || []).map((k, i) => <li key={i}>{k}</li>)}
                </ul>
              </div>
              <div>
                <h3 className="ir-kw-title ir-kw-miss">Missing</h3>
                <ul className="ir-kw-list">
                  {(report.missing_keywords || []).map((k, i) => <li key={i}>{k}</li>)}
                </ul>
              </div>
            </div>
          </section>
        )}

        {/* Summary */}
        {report.interview_summary && (
          <section className="ir-card">
            <h2>Interview Summary</h2>
            <p className="ir-summary">{report.interview_summary}</p>
          </section>
        )}

        {/* Strengths & Weak areas */}
        <div className="ir-two-col">
          {report.strengths?.length ? (
            <section className="ir-card">
              <h2>Strengths</h2>
              <ul className="ir-bullet-list ir-strengths">
                {report.strengths.map((s, i) => <li key={i}>{s}</li>)}
              </ul>
            </section>
          ) : null}
          {report.weak_areas?.length ? (
            <section className="ir-card">
              <h2>Areas to Improve</h2>
              <ul className="ir-bullet-list ir-weaks">
                {report.weak_areas.map((w, i) => <li key={i}>{w}</li>)}
              </ul>
            </section>
          ) : null}
        </div>

        {/* Recommendations */}
        {report.recommendations?.length ? (
          <section className="ir-card">
            <h2>Recommendations</h2>
            <ol className="ir-rec-list">
              {report.recommendations.map((r, i) => <li key={i}>{r}</li>)}
            </ol>
          </section>
        ) : null}

        {/* Psychometric traits */}
        {traits.length > 0 && (
          <section className="ir-card">
            <h2>Psychometric Traits</h2>
            <div className="ir-trait-grid">
              {traits.map(([k, v]) => (
                <div key={k} className="ir-trait">
                  <span className="ir-trait-name">{k}</span>
                  <span className="ir-trait-val">{v}</span>
                </div>
              ))}
            </div>
          </section>
        )}

        {/* Stage breakdown */}
        {stages.length > 0 && (
          <section className="ir-card">
            <h2>Stage Breakdown</h2>
            <div className="ir-stage-grid">
              {stages.map(([k, v]) => (
                <div key={k} className="ir-stage-row">
                  <span className="ir-stage-name">{k.replace(/_/g, " ")}</span>
                  <div className="ir-stage-bar-bg">
                    <div className="ir-stage-bar" style={{ width: `${Math.min(v, 100)}%` }} />
                  </div>
                  <span className="ir-stage-score">{v}%</span>
                </div>
              ))}
            </div>
          </section>
        )}

        <div className="ir-actions">
          <Link to="/interview" className="ir-back">← Start New Interview</Link>
          <Link to="/dashboard" className="ir-back">← Dashboard</Link>
        </div>
      </main>
    </div>
  );
}
