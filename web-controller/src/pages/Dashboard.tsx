import { Link } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import Navbar from "../components/Navbar";
import "./Dashboard.css";

const FEATURES = [
  {
    title: "RAG Tutor",
    description: "Upload a document and let your AI tutor teach you topic by topic with a 3D avatar, speech, and interactive Q&A.",
    icon: "tutor",
    path: "/tutor",
    tags: ["3D Avatar", "Azure TTS", "Document Upload", "Interactive"],
  },
  {
    title: "Mock Interview",
    description: "Upload your resume, paste a job description, and face an AI interviewer with voice, adaptive questions, and a detailed report.",
    icon: "interview",
    path: "/interview",
    tags: ["Voice First", "ATS Driven", "Adaptive Q&A", "Detailed Report"],
  },
  {
    title: "Speaking Evaluator",
    description: "Record yourself speaking on camera and get instant feedback on eye contact, filler words, speaking pace, and a full transcript.",
    icon: "speaking",
    path: "/speaking-evaluator",
    tags: ["Eye Contact", "Filler Words", "WPM Analysis", "Transcript"],
  },
];

export default function Dashboard() {
  const { user } = useAuth();

  return (
    <div className="dashboard-page">
      <Navbar />
      <main className="dashboard-main">
        <header className="dashboard-header">
          <h1 className="dashboard-greeting">
            Welcome back, <span className="dashboard-username">{user?.name}</span>
          </h1>
          <p className="dashboard-subtitle">Choose a tool to get started</p>
        </header>

        <div className="dashboard-grid">
          {FEATURES.map((f) => (
            <Link to={f.path} key={f.path} className="feature-card">
              <div className="feature-icon">
                {f.icon === "tutor" ? (
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M2 3h6a4 4 0 0 1 4 4v14a3 3 0 0 0-3-3H2z"/><path d="M22 3h-6a4 4 0 0 0-4 4v14a3 3 0 0 1 3-3h7z"/></svg>
                ) : f.icon === "interview" ? (
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/><line x1="8" y1="23" x2="16" y2="23"/></svg>
                ) : (
                  <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><circle cx="12" cy="10" r="3"/><path d="M7 21l5-4 5 4"/></svg>
                )}
              </div>
              <h2 className="feature-title">{f.title}</h2>
              <p className="feature-desc">{f.description}</p>
              <div className="feature-tags">
                {f.tags.map((t) => (
                  <span key={t} className="feature-tag">{t}</span>
                ))}
              </div>
              <span className="feature-cta">Get Started →</span>
            </Link>
          ))}
        </div>
      </main>
    </div>
  );
}
