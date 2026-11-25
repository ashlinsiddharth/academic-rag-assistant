import { useCallback, useEffect, useRef, useState } from "react";
import {
  BrowserRouter,
  NavLink,
  Route,
  Routes,
  useLocation,
} from "react-router-dom";
import {
  FiActivity,
  FiAlertCircle,
  FiArrowRight,
  FiBookOpen,
  FiCheckCircle,
  FiChevronDown,
  FiChevronUp,
  FiClock,
  FiFileText,
  FiFolder,
  FiHome,
  FiMenu,
  FiMessageCircle,
  FiMoreHorizontal,
  FiPlus,
  FiSearch,
  FiSend,
  FiSettings,
  FiShield,
  FiUploadCloud,
  FiUser,
  FiX,
  FiZap,
} from "react-icons/fi";
import "./App.css";
import {
  MAX_PDF_SIZE_BYTES,
  askQuestion,
  checkHealth,
  extractErrorMessage,
  fetchDocuments,
  uploadDocument,
} from "./services/api";
import {
  cleanPassageText,
  extractStudyKeyPoints,
  tokenizeHighlightedText,
} from "./utils/studyNotes";

const SETTINGS_STORAGE_KEY = "academic_rag_preferences";

const defaultPreferences = {
  name: "Student",
  theme: "Light",
  answers: "Retrieval-grounded",
  citations: true,
  tips: true,
};

function loadPreferences() {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return defaultPreferences;
    const parsed = JSON.parse(raw);
    return { ...defaultPreferences, ...parsed };
  } catch {
    return defaultPreferences;
  }
}

function formatPageLabel(startPage, endPage) {
  if (startPage === null || startPage === undefined) return "Page N/A";
  if (endPage === null || endPage === undefined || endPage === startPage) {
    return `Page ${startPage}`;
  }
  return `Pages ${startPage}-${endPage}`;
}

const navItems = [
  { to: "/", label: "Dashboard", icon: FiHome, end: true },
  { to: "/ask", label: "Ask AI", icon: FiMessageCircle },
  { to: "/upload", label: "Upload Documents", icon: FiUploadCloud },
  { to: "/documents", label: "My Documents", icon: FiFolder },
  { to: "/settings", label: "Settings", icon: FiSettings },
];

function AppShell() {
  const location = useLocation();
  const [mobileMenu, setMobileMenu] = useState(false);
  const [documents, setDocuments] = useState([]);
  const [docsLoading, setDocsLoading] = useState(true);
  const [docsError, setDocsError] = useState("");
  const [backendStatus, setBackendStatus] = useState("checking"); // "checking" | "ready" | "offline"
  const [search, setSearch] = useState("");
  const [question, setQuestion] = useState("");
  const [messages, setMessages] = useState([]);
  const [asking, setAsking] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadMessage, setUploadMessage] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [activities, setActivities] = useState([]);
  const [preferences, setPreferences] = useState(loadPreferences);
  const [settingsSaved, setSettingsSaved] = useState(false);
  const fileInput = useRef(null);

  const titles = {
    "/": ["Dashboard", "Welcome back! Here's your learning overview."],
    "/ask": ["Ask AI", "Get answers grounded in your study materials."],
    "/upload": ["Upload Documents", "Add your PDF study materials to the FAISS index."],
    "/documents": ["My Documents", "Manage all your uploaded study materials."],
    "/settings": ["Settings", "Personalize your Academic Assistant experience."],
  };

  const [pageTitle, pageSubtitle] = titles[location.pathname] || titles["/"];

  const loadWorkspaceData = useCallback(async (showSpinner = true) => {
    if (showSpinner) {
      setDocsLoading(true);
      setDocsError("");
      setBackendStatus("checking");
    }

    const [healthResult, docsResult] = await Promise.allSettled([
      checkHealth(),
      fetchDocuments(),
    ]);

    if (healthResult.status === "fulfilled" && healthResult.value.healthy) {
      setBackendStatus("ready");
    } else {
      setBackendStatus("offline");
    }

    if (docsResult.status === "fulfilled") {
      setDocuments(docsResult.value.documents);
      if (healthResult.status !== "fulfilled") {
        setBackendStatus("ready");
      }
    } else {
      setDocsError(
        extractErrorMessage(
          docsResult.reason,
          "Failed to load documents from backend."
        )
      );
    }

    setDocsLoading(false);
  }, []);

  useEffect(() => {
    let active = true;

    Promise.allSettled([checkHealth(), fetchDocuments()]).then(
      ([healthResult, docsResult]) => {
        if (!active) return;

        if (
          healthResult.status === "fulfilled" &&
          healthResult.value.healthy
        ) {
          setBackendStatus("ready");
        } else {
          setBackendStatus("offline");
        }

        if (docsResult.status === "fulfilled") {
          setDocuments(docsResult.value.documents);
          if (healthResult.status !== "fulfilled") {
            setBackendStatus("ready");
          }
        } else {
          setDocsError(
            extractErrorMessage(
              docsResult.reason,
              "Failed to load documents from backend."
            )
          );
        }

        setDocsLoading(false);
      }
    );

    return () => {
      active = false;
    };
  }, []);

  function addActivity(entry) {
    setActivities((current) => [
      { ...entry, id: `${Date.now()}-${Math.random()}` },
      ...current.slice(0, 14),
    ]);
  }

  async function handleFiles(fileList) {
    const files = Array.from(fileList || []);
    if (!files.length) return;

    setUploadMessage("");
    setUploadError("");

    const validFiles = [];
    const validationErrors = [];

    for (const file of files) {
      const isPdf = file.name.toLowerCase().endsWith(".pdf");
      if (!isPdf) {
        validationErrors.push(`"${file.name}" skipped: only PDF files are accepted.`);
        continue;
      }
      if (file.size === 0) {
        validationErrors.push(`"${file.name}" skipped: file is empty.`);
        continue;
      }
      if (file.size > MAX_PDF_SIZE_BYTES) {
        validationErrors.push(`"${file.name}" skipped: exceeds the 10 MB upload limit.`);
        continue;
      }
      validFiles.push(file);
    }

    if (!validFiles.length) {
      setUploadError(validationErrors.join(" "));
      return;
    }

    setUploading(true);
    const uploadedDocs = [];
    const uploadErrors = [...validationErrors];

    for (const file of validFiles) {
      try {
        const res = await uploadDocument(file);
        if (res.document) {
          uploadedDocs.push(res.document);
          addActivity({
            icon: FiFileText,
            tone: "blue",
            title: `Uploaded ${res.document.name}`,
            detail: `Document upload · ${res.document.chunkCount} chunks indexed`,
            time: "Just now",
          });
        }
      } catch (err) {
        uploadErrors.push(
          `${file.name}: ${extractErrorMessage(err, "Upload failed.")}`
        );
      }
    }

    if (uploadedDocs.length > 0) {
      setBackendStatus("ready");
      try {
        const refreshed = await fetchDocuments();
        setDocuments(refreshed.documents);
      } catch {
        setDocuments((current) => {
          const existingIds = new Set(current.map((d) => d.id));
          const fresh = uploadedDocs.filter((d) => !existingIds.has(d.id));
          return [...fresh, ...current];
        });
      }

      setUploadMessage(
        `${uploadedDocs.length} PDF${uploadedDocs.length > 1 ? "s" : ""} uploaded, processed, and indexed in FAISS.`
      );
    }

    if (uploadErrors.length > 0) {
      setUploadError(uploadErrors.join(" "));
    }

    setUploading(false);
  }

  async function sendQuestion(event) {
    event.preventDefault();
    const text = question.trim();
    if (!text || asking) return;

    setMessages((current) => [...current, { role: "user", text }]);
    setQuestion("");
    setAsking(true);

    try {
      const result = await askQuestion(text, 3);
      setBackendStatus("ready");
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          text: result.answer,
          sources: result.sources,
          mode: result.mode,
          status: result.status,
          retrievalMs: result.retrievalMs,
        },
      ]);
      addActivity({
        icon: FiMessageCircle,
        tone: "purple",
        title: `Asked: ${text.length > 48 ? `${text.slice(0, 48)}...` : text}`,
        detail: `Study session · ${result.sources.length} source${result.sources.length === 1 ? "" : "s"} retrieved`,
        time: "Just now",
      });
    } catch (err) {
      const message = extractErrorMessage(
        err,
        "Unable to retrieve an answer from the backend."
      );
      if (!err?.response) {
        setBackendStatus("offline");
      }
      setMessages((current) => [
        ...current,
        {
          role: "assistant",
          text: message,
          isError: true,
          sources: [],
        },
      ]);
    } finally {
      setAsking(false);
    }
  }

  function savePreferences() {
    try {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(preferences));
    } catch {
      // Ignore storage quota errors
    }
    setSettingsSaved(true);
  }

  const questionCount = messages.filter((msg) => msg.role === "user").length;
  const totalChunks = documents.reduce(
    (sum, doc) => sum + (doc.chunkCount || 0),
    0
  );

  const statusText =
    backendStatus === "ready"
      ? "Backend connected"
      : backendStatus === "offline"
      ? "Backend offline"
      : "Checking backend...";

  const statusClass =
    backendStatus === "ready"
      ? ""
      : backendStatus === "offline"
      ? "status-offline"
      : "status-checking";

  return (
    <div className="app-shell">
      {mobileMenu && (
        <button
          className="mobile-overlay"
          aria-label="Close menu"
          onClick={() => setMobileMenu(false)}
        />
      )}

      <aside className={`sidebar ${mobileMenu ? "sidebar-open" : ""}`}>
        <div className="brand">
          <div className="brand-mark">
            <FiBookOpen size={23} />
          </div>

          <div>
            <div className="brand-name">Academic Assistant</div>
            <div className="brand-caption">ACADEMIC ASSISTANT</div>
          </div>

          <button
            className="mobile-close"
            onClick={() => setMobileMenu(false)}
            aria-label="Close menu"
          >
            <FiX />
          </button>
        </div>

        <div className="workspace-label">WORKSPACE</div>

        <nav className="side-nav">
          {navItems.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => setMobileMenu(false)}
              className={({ isActive }) =>
                `nav-item ${isActive ? "nav-active" : ""}`
              }
            >
              <Icon size={19} />
              <span>{label}</span>
              {to === "/documents" && (
                <span className="nav-count">{documents.length}</span>
              )}
            </NavLink>
          ))}
        </nav>

        <div className="sidebar-spacer" />

        {preferences.tips && (
          <div className="sidebar-tip">
            <div className="tip-icon"><FiZap /></div>
            <h4>Study smarter</h4>
            <p>
              Ask questions about your PDFs and inspect the exact retrieved passages and pages.
            </p>
            <NavLink
              to="/ask"
              className="tip-link"
              onClick={() => setMobileMenu(false)}
            >
              Try Ask AI <FiArrowRight />
            </NavLink>
          </div>
        )}

        <div className="sidebar-bottom">
          <div className="profile-avatar">
            {(preferences.name || "S").charAt(0).toUpperCase()}
          </div>
          <div className="profile-info">
            <strong>{preferences.name || "Student"} Workspace</strong>
            <span>Personal account</span>
          </div>
          <FiMoreHorizontal className="profile-more" />
        </div>
      </aside>

      <main className="main-area">
        <header className="topbar">
          <button
            className="mobile-menu-btn"
            onClick={() => setMobileMenu(true)}
            aria-label="Open menu"
          >
            <FiMenu />
          </button>

          <div className="breadcrumb">
            <span>Workspace</span>
            <span className="crumb-slash">/</span>
            <strong>{pageTitle}</strong>
          </div>

          <div className="topbar-actions">
            <div className={`status-pill ${statusClass}`}>
              <span /> {statusText}
            </div>
            <div className="top-avatar">
              {(preferences.name || "S").charAt(0).toUpperCase()}
            </div>
          </div>
        </header>

        <div className="page-content">
          <div className="page-heading">
            <div>
              <div className="eyebrow">YOUR LEARNING SPACE</div>
              <h1>{pageTitle}</h1>
              <p>{pageSubtitle}</p>
            </div>

            {location.pathname !== "/ask" &&
              location.pathname !== "/settings" && (
                <NavLink to="/ask" className="primary-button">
                  <FiZap /> Ask AI <FiArrowRight />
                </NavLink>
              )}
          </div>

          {docsError && (
            <div className="error-message" role="alert">
              <span>
                <FiAlertCircle /> {docsError}
              </span>
              <button
                type="button"
                className="retry-button"
                onClick={loadWorkspaceData}
              >
                Retry
              </button>
            </div>
          )}

          <Routes>
            <Route
              path="/"
              element={
                <Dashboard
                  documents={documents}
                  docsLoading={docsLoading}
                  questionCount={questionCount}
                  totalChunks={totalChunks}
                  activities={activities}
                />
              }
            />

            <Route
              path="/ask"
              element={
                <AskPage
                  messages={messages}
                  question={question}
                  setQuestion={setQuestion}
                  sendQuestion={sendQuestion}
                  asking={asking}
                  documents={documents}
                  includeCitations={preferences.citations}
                  showTips={preferences.tips}
                />
              }
            />

            <Route
              path="/upload"
              element={
                <UploadPage
                  fileInput={fileInput}
                  handleFiles={handleFiles}
                  uploading={uploading}
                  uploadMessage={uploadMessage}
                  uploadError={uploadError}
                />
              }
            />

            <Route
              path="/documents"
              element={
                <DocumentsPage
                  documents={documents}
                  docsLoading={docsLoading}
                  search={search}
                  setSearch={setSearch}
                  onRefresh={loadWorkspaceData}
                />
              }
            />

            <Route
              path="/settings"
              element={
                <SettingsPage
                  preferences={preferences}
                  setPreferences={setPreferences}
                  settingsSaved={settingsSaved}
                  setSettingsSaved={setSettingsSaved}
                  onSave={savePreferences}
                />
              }
            />

            <Route
              path="*"
              element={
                <Dashboard
                  documents={documents}
                  docsLoading={docsLoading}
                  questionCount={questionCount}
                  totalChunks={totalChunks}
                  activities={activities}
                />
              }
            />
          </Routes>

          <footer className="page-footer">
            <span>
              © 2026 Academic Assistant
              <span className="footer-dot"> · </span>
              Built for better learning
            </span>
            <span><FiShield /> Your learning workspace</span>
          </footer>
        </div>
      </main>
    </div>
  );
}

function Dashboard({
  documents,
  docsLoading,
  questionCount,
  totalChunks,
  activities,
}) {
  const [activityFilter, setActivityFilter] = useState("All activity");

  const visibleActivities = activities.filter(
    (item) =>
      activityFilter === "All activity" ||
      (activityFilter === "Documents"
        ? item.detail.includes("upload")
        : item.detail.includes("Study"))
  );

  return (
    <>
      <section className="welcome-banner">
        <div className="welcome-copy">
          <div className="welcome-tag">
            <FiZap /> YOUR AI STUDY COMPANION
          </div>

          <h2>
            Make every study session
            <br />
            count<span>.</span>
          </h2>

          <p>
            Your PDFs, semantic search, and grounded passages — all in one place.
          </p>

          <NavLink to="/ask" className="welcome-button">
            Start asking <FiArrowRight />
          </NavLink>
        </div>

        <div className="welcome-art" aria-hidden="true">
          <div className="orbit orbit-one" />
          <div className="orbit orbit-two" />
          <div className="art-paper paper-back"><FiFileText /></div>
          <div className="art-paper paper-front"><FiBookOpen /></div>
          <div className="art-spark spark-one">✦</div>
          <div className="art-spark spark-two">✧</div>
          <div className="art-mini-card">
            <FiCheckCircle /> Ready to learn
          </div>
        </div>
      </section>

      <div className="section-heading">
        <div>
          <h2>Your overview</h2>
          <p>A snapshot of your learning workspace</p>
        </div>
        <span className="period-label">
          <FiActivity /> Live backend data
        </span>
      </div>

      <div className="stats-grid">
        <StatCard
          icon={FiFolder}
          tone="blue"
          label="Total documents"
          value={docsLoading ? "..." : documents.length}
          note="Uploaded PDFs registered on backend"
        />
        <StatCard
          icon={FiMessageCircle}
          tone="purple"
          label="Questions asked"
          value={questionCount}
          note="Questions asked in this session"
        />
        <StatCard
          icon={FiBookOpen}
          tone="green"
          label="Indexed chunks"
          value={docsLoading ? "..." : totalChunks}
          note="Chunks from registered uploads"
        />
        <StatCard
          icon={FiClock}
          tone="orange"
          label="Retrieval engine"
          value="FAISS"
          note="all-MiniLM-L6-v2 semantic search"
        />
      </div>

      <div className="dashboard-columns">
        <section className="panel activity-panel">
          <div className="panel-heading">
            <div>
              <h3>Recent activity</h3>
              <p>Live actions from this study session</p>
            </div>

            <select
              aria-label="Activity filter"
              value={activityFilter}
              onChange={(e) => setActivityFilter(e.target.value)}
            >
              <option>All activity</option>
              <option>Study sessions</option>
              <option>Documents</option>
            </select>
          </div>

          <div className="activity-list">
            {visibleActivities.length > 0 ? (
              visibleActivities.map((item) => {
                const Icon = item.icon;

                return (
                  <div className="activity-row" key={item.id}>
                    <div className={`activity-icon ${item.tone}`}>
                      <Icon />
                    </div>
                    <div className="activity-copy">
                      <strong>{item.title}</strong>
                      <span>{item.detail}</span>
                    </div>
                    <time>{item.time}</time>
                  </div>
                );
              })
            ) : (
              <p className="empty-small">
                No session activity yet. Upload a PDF or ask a question to begin.
              </p>
            )}
          </div>

          <NavLink to="/ask" className="panel-footer-link">
            Continue learning <FiArrowRight />
          </NavLink>
        </section>

        <section className="panel quick-panel">
          <div className="panel-heading">
            <div>
              <h3>Quick actions</h3>
              <p>What would you like to do?</p>
            </div>
          </div>

          <NavLink to="/ask" className="quick-action">
            <div className="quick-icon purple"><FiMessageCircle /></div>
            <div>
              <strong>Ask your AI assistant</strong>
              <span>Search indexed academic PDFs</span>
            </div>
            <FiArrowRight className="quick-arrow" />
          </NavLink>

          <NavLink to="/upload" className="quick-action">
            <div className="quick-icon blue"><FiUploadCloud /></div>
            <div>
              <strong>Upload study materials</strong>
              <span>Add PDFs up to 10 MB</span>
            </div>
            <FiArrowRight className="quick-arrow" />
          </NavLink>

          <NavLink to="/documents" className="quick-action">
            <div className="quick-icon green"><FiFolder /></div>
            <div>
              <strong>Browse documents</strong>
              <span>Inspect uploaded PDFs and chunks</span>
            </div>
            <FiArrowRight className="quick-arrow" />
          </NavLink>
        </section>
      </div>

      <section className="panel recent-docs-panel">
        <div className="panel-heading">
          <div>
            <h3>Recent documents</h3>
            <p>Your latest uploaded study materials</p>
          </div>
          <NavLink to="/documents" className="text-link">
            View all <FiArrowRight />
          </NavLink>
        </div>

        {docsLoading ? (
          <p className="empty-small">Loading documents from backend...</p>
        ) : documents.length > 0 ? (
          <DocumentTable documents={documents.slice(0, 3)} compact />
        ) : (
          <p className="empty-small">
            No uploaded documents in registry yet. Upload a PDF or ask a question against pre-indexed files.
          </p>
        )}
      </section>
    </>
  );
}

function StatCard({ icon: Icon, tone, label, value, note }) {
  return (
    <div className="stat-card">
      <div className="stat-top">
        <div className={`stat-icon ${tone}`}><Icon /></div>
        <span className="stat-more"><FiMoreHorizontal /></span>
      </div>
      <div className="stat-value">{value}</div>
      <div className="stat-label">{label}</div>
      <div className="stat-note">{note}</div>
    </div>
  );
}

function formatShortPage(startPage, endPage) {
  if (startPage === null || startPage === undefined) return "";
  if (endPage === null || endPage === undefined || endPage === startPage) {
    return `p. ${startPage}`;
  }
  return `pp. ${startPage}-${endPage}`;
}

function HighlightedBullet({ text, question }) {
  const segments = tokenizeHighlightedText(text, question);
  return (
    <>
      {segments.map((seg, idx) =>
        seg.bold ? <strong key={idx}>{seg.text}</strong> : <span key={idx}>{seg.text}</span>
      )}
    </>
  );
}

function AskPage({
  messages,
  question,
  setQuestion,
  sendQuestion,
  asking,
  documents,
  includeCitations,
  showTips,
}) {
  const [expandedSources, setExpandedSources] = useState({});

  function toggleSource(key) {
    setExpandedSources((current) => ({
      ...current,
      [key]: !current[key],
    }));
  }

  return (
    <div className="ask-layout">
      <section className="panel chat-panel">
        <div className="chat-top">
          <div className="ai-avatar"><FiZap /></div>
          <div>
            <strong>Academic Assistant</strong>
            <span><i /> {asking ? "Searching indexed documents..." : "FAISS study notes ready"}</span>
          </div>
          <span className="chat-mode">Retrieval-Only</span>
        </div>

        <div className="chat-messages">
          {messages.length === 0 ? (
            <div className="chat-empty">
              <div className="empty-illustration"><FiMessageCircle /></div>
              <h2>What are you studying today?</h2>
              <p>
                Ask a question to extract concise study-note key points and inspect matching source passages.
              </p>

              <div className="suggestion-list">
                {[
                  "What is the minimum attendance requirement?",
                  "How does the credit structure work?",
                  "What library facilities are available on campus?",
                ].map((item) => (
                  <button
                    key={item}
                    type="button"
                    onClick={() => setQuestion(item)}
                  >
                    {item} <FiArrowRight />
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((message, index) => {
              const previousUserMsg =
                index > 0 && messages[index - 1]?.role === "user"
                  ? messages[index - 1].text
                  : "";
              const topSources = Array.isArray(message.sources)
                ? message.sources.slice(0, 3)
                : [];
              const keyPoints =
                message.role === "assistant" && !message.isError && topSources.length > 0
                  ? extractStudyKeyPoints(previousUserMsg, topSources, 4)
                  : [];

              return (
                <div
                  className={`message-row ${message.role}`}
                  key={`${message.role}-${index}`}
                >
                  <div className="message-avatar">
                    {message.role === "user" ? <FiUser /> : <FiZap />}
                  </div>
                  <div
                    className={`message-bubble ${message.isError ? "error-bubble" : ""}`}
                  >
                    <div className="message-header">
                      <span className="message-author">
                        {message.role === "user" ? "You" : "Study Notes"}
                      </span>
                      {message.role === "assistant" && !message.isError && topSources.length > 0 && (
                        <span className="extraction-badge">
                          Extracted · No LLM
                          {typeof message.retrievalMs === "number"
                            ? ` · ${Math.round(message.retrievalMs)} ms`
                            : ""}
                        </span>
                      )}
                    </div>

                    {message.role === "user" || message.isError || topSources.length === 0 ? (
                      <p>{message.text}</p>
                    ) : (
                      <div className="notes-block">
                        <div className="notes-heading">Key Points</div>
                        <ul className="study-notes-list">
                          {keyPoints.map((point, ptIndex) => {
                            const pageTag = formatShortPage(point.startPage, point.endPage);
                            return (
                              <li key={`${index}-pt-${ptIndex}`}>
                                <HighlightedBullet
                                  text={point.text}
                                  question={previousUserMsg}
                                />
                                {point.document && (
                                  <span className="note-inline-cite">
                                    {" "}
                                    ({point.document}
                                    {pageTag ? `, ${pageTag}` : ""})
                                  </span>
                                )}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    )}

                    {message.role === "assistant" &&
                      includeCitations &&
                      topSources.length > 0 && (
                        <div className="sources-section">
                          <div className="sources-heading">
                            Top {topSources.length} Relevant Sources
                          </div>
                          <div className="sources-list">
                            {topSources.map((src, srcIndex) => {
                              const toggleKey = `${index}-${srcIndex}`;
                              const isExpanded = Boolean(expandedSources[toggleKey]);
                              return (
                                <div
                                  className="source-card"
                                  key={toggleKey}
                                >
                                  <div className="source-meta">
                                    <span className="source-doc">
                                      #{src.rank ?? srcIndex + 1} · {src.document}
                                    </span>
                                    <span className="source-badge">
                                      {formatPageLabel(src.start_page, src.end_page)}
                                    </span>
                                    {typeof src.score === "number" && (
                                      <span className="source-score">
                                        {src.score.toFixed(3)}
                                      </span>
                                    )}
                                    <button
                                      type="button"
                                      className="source-toggle-btn"
                                      aria-expanded={isExpanded}
                                      onClick={() => toggleSource(toggleKey)}
                                    >
                                      {isExpanded ? (
                                        <>
                                          Hide <FiChevronUp />
                                        </>
                                      ) : (
                                        <>
                                          Passage <FiChevronDown />
                                        </>
                                      )}
                                    </button>
                                  </div>

                                  {isExpanded && (
                                    <p className="source-excerpt">
                                      {cleanPassageText(src.text)}
                                    </p>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                  </div>
                </div>
              );
            })
          )}

          {asking && (
            <div className="message-row assistant" role="status" aria-live="polite">
              <div className="message-avatar"><FiZap /></div>
              <div className="message-bubble">
                <span className="message-author">Study Notes</span>
                <div className="loading-row">
                  <span className="loading-spinner" aria-hidden="true" />
                  <span>Searching indexed PDFs...</span>
                </div>
              </div>
            </div>
          )}
        </div>

        <form className="chat-composer" onSubmit={sendQuestion}>
          <textarea
            value={question}
            onChange={(e) => setQuestion(e.target.value)}
            placeholder="Ask a question about your uploaded PDFs..."
            rows="2"
            disabled={asking}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                sendQuestion(e);
              }
            }}
          />

          <div className="composer-bottom">
            <span>
              <FiShield /> Retrieval grounded via FastAPI & FAISS
            </span>
            <button
              className="send-button"
              type="submit"
              disabled={!question.trim() || asking}
            >
              {asking ? (
                <>
                  <span className="loading-spinner" aria-hidden="true" />
                  Searching...
                </>
              ) : (
                <>
                  Send <FiSend />
                </>
              )}
            </button>
          </div>
        </form>
      </section>

      <aside className="ask-sidebar">
        <section className="panel context-panel">
          <div className="panel-heading">
            <div>
              <h3>Knowledge base</h3>
              <p>Uploaded documents in workspace</p>
            </div>
            <FiFolder className="muted-icon" />
          </div>

          <div className="context-count">
            <strong>{documents.length}</strong>
            <span>uploaded PDFs</span>
          </div>

          {documents.slice(0, 3).map((doc) => (
            <div className="context-file" key={doc.id}>
              <div className={`file-icon ${doc.color}`}><FiFileText /></div>
              <span>{doc.name}</span>
              <FiCheckCircle className="file-check" />
            </div>
          ))}

          {documents.length === 0 && (
            <p className="empty-small">
              Upload PDFs to add them to your workspace list.
            </p>
          )}

          <NavLink to="/upload" className="context-link">
            <FiPlus /> Add PDF documents
          </NavLink>
        </section>

        {showTips && (
          <section className="study-tip">
            <FiZap />
            <h3>Study tip</h3>
            <p>
              Ask specific questions with topic keywords to surface the highest-scoring passages and page numbers.
            </p>
          </section>
        )}
      </aside>
    </div>
  );
}

function UploadPage({
  fileInput,
  handleFiles,
  uploading,
  uploadMessage,
  uploadError,
}) {
  const [dragging, setDragging] = useState(false);

  return (
    <div className="upload-layout">
      <section className="panel upload-panel">
        <div className="upload-intro">
          <div className="upload-big-icon"><FiUploadCloud /></div>
          <h2>Bring your notes together</h2>
          <p>
            Upload text-based PDF study materials to extract text, chunk passages, and index them with FAISS.
          </p>
        </div>

        <div
          className={`drop-zone ${dragging ? "dragging" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragging(false);
            if (!uploading) {
              handleFiles(e.dataTransfer.files);
            }
          }}
        >
          <div className="drop-icon"><FiFileText /></div>
          <h3>
            {uploading
              ? "Uploading and indexing PDF..."
              : "Drag and drop your PDF files here"}
          </h3>
          <p>or click below to browse from your computer</p>

          <button
            className="primary-button"
            type="button"
            disabled={uploading}
            onClick={() => fileInput.current?.click()}
          >
            <FiPlus /> {uploading ? "Processing..." : "Choose PDF files"}
          </button>

          <span className="file-hint">
            PDF files only · Maximum 10 MB per file
          </span>

          <input
            ref={fileInput}
            type="file"
            multiple
            hidden
            disabled={uploading}
            accept=".pdf,application/pdf"
            onChange={(e) => {
              handleFiles(e.target.files);
              e.target.value = "";
            }}
          />
        </div>

        {uploadMessage && (
          <div className="success-message" role="status">
            <FiCheckCircle /> {uploadMessage}
          </div>
        )}

        {uploadError && (
          <div className="error-message" role="alert">
            <span>
              <FiAlertCircle /> {uploadError}
            </span>
          </div>
        )}

        <div className="upload-note">
          <FiShield />
          <span>
            <strong>Connected to FastAPI backend.</strong> Uploaded PDFs are validated, extracted with PyMuPDF, chunked, and indexed into FAISS automatically.
          </span>
        </div>
      </section>

      <aside className="upload-side">
        <section className="panel">
          <h3>Upload guidelines</h3>

          <div className="guideline">
            <FiCheckCircle />
            <div>
              <strong>PDF format up to 10 MB</strong>
              <p>Only non-empty, unencrypted PDF files are accepted.</p>
            </div>
          </div>

          <div className="guideline">
            <FiCheckCircle />
            <div>
              <strong>Choose readable PDFs</strong>
              <p>Text-based PDFs extract cleanly; scanned image PDFs require OCR.</p>
            </div>
          </div>

          <div className="guideline">
            <FiCheckCircle />
            <div>
              <strong>Clear filenames help</strong>
              <p>Original filenames are shown alongside retrieved page citations.</p>
            </div>
          </div>
        </section>

        <section className="upload-promo">
          <FiBookOpen />
          <h3>Build your study library</h3>
          <p>View uploaded PDFs, processing status, and indexed chunk counts.</p>
          <NavLink to="/documents">
            View documents <FiArrowRight />
          </NavLink>
        </section>
      </aside>
    </div>
  );
}

function DocumentsPage({
  documents,
  docsLoading,
  search,
  setSearch,
  onRefresh,
}) {
  const filtered = documents.filter((doc) =>
    doc.name.toLowerCase().includes(search.toLowerCase())
  );

  return (
    <section className="panel documents-panel">
      <div className="documents-toolbar">
        <div className="search-box">
          <FiSearch />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search documents..."
          />
        </div>

        <span className="document-total">
          {filtered.length} {filtered.length === 1 ? "document" : "documents"}
        </span>

        <button
          type="button"
          className="retry-button"
          onClick={onRefresh}
          disabled={docsLoading}
        >
          {docsLoading ? "Refreshing..." : "Refresh"}
        </button>

        <NavLink to="/upload" className="primary-button">
          <FiPlus /> Upload new
        </NavLink>
      </div>

      {docsLoading ? (
        <div className="no-results">
          <FiFolder />
          <h3>Loading documents...</h3>
          <p>Fetching uploaded PDFs from the FastAPI backend.</p>
        </div>
      ) : filtered.length ? (
        <DocumentTable documents={filtered} />
      ) : (
        <div className="no-results">
          <FiFolder />
          <h3>No documents found</h3>
          <p>
            {documents.length === 0
              ? "Upload a PDF document to add it to your knowledge base."
              : "Try a different search term or upload a new PDF."}
          </p>
          <NavLink to="/upload" className="text-link">
            Upload documents <FiArrowRight />
          </NavLink>
        </div>
      )}

      <div className="document-footnote">
        <FiShield /> Files listed here are synced with the FastAPI backend registry.
      </div>
    </section>
  );
}

function DocumentTable({ documents, compact = false }) {
  return (
    <div className={`table-scroll ${compact ? "compact-table" : ""}`}>
      <table className="document-table">
        <thead>
          <tr>
            <th>NAME</th>
            <th>TYPE</th>
            <th>SIZE</th>
            <th>CHUNKS</th>
            <th>STATUS</th>
            <th>ADDED</th>
          </tr>
        </thead>

        <tbody>
          {documents.map((doc) => (
            <tr key={doc.id}>
              <td>
                <div className="document-name">
                  <div className={`file-icon ${doc.color}`}>
                    <FiFileText />
                  </div>
                  <span>{doc.name}</span>
                </div>
              </td>
              <td><span className="type-badge">{doc.type}</span></td>
              <td>{doc.size}</td>
              <td>{doc.chunkCount ?? 0}</td>
              <td>
                <span
                  className={`status-badge ${
                    doc.status !== "Processed" ? "failed" : ""
                  }`}
                >
                  {doc.status}
                </span>
              </td>
              <td>{doc.date}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function SettingsPage({
  preferences,
  setPreferences,
  settingsSaved,
  setSettingsSaved,
  onSave,
}) {
  function update(key, value) {
    setPreferences((current) => ({ ...current, [key]: value }));
    setSettingsSaved(false);
  }

  return (
    <div className="settings-layout">
      <section className="panel settings-panel">
        <div className="settings-section-heading">
          <div className="settings-symbol"><FiUser /></div>
          <div>
            <h3>Profile preferences</h3>
            <p>Personalize your workspace</p>
          </div>
        </div>

        <label className="field-label" htmlFor="displayName">
          Display name
        </label>
        <input
          id="displayName"
          className="settings-input"
          value={preferences.name}
          onChange={(e) => update("name", e.target.value)}
        />

        <div className="settings-divider" />

        <div className="settings-section-heading">
          <div className="settings-symbol purple"><FiZap /></div>
          <div>
            <h3>AI preferences</h3>
            <p>Choose how retrieved results are displayed</p>
          </div>
        </div>

        <label className="field-label" htmlFor="answerStyle">
          Retrieval mode
        </label>
        <select
          id="answerStyle"
          className="settings-input"
          value={preferences.answers}
          onChange={(e) => update("answers", e.target.value)}
        >
          <option>Retrieval-grounded</option>
        </select>

        <div className="setting-toggle">
          <div>
            <strong>Include source citations</strong>
            <p>
              Show retrieved passages, document names, page numbers, and similarity scores.
            </p>
          </div>
          <button
            type="button"
            className={`toggle ${preferences.citations ? "toggle-on" : ""}`}
            onClick={() => update("citations", !preferences.citations)}
            role="switch"
            aria-checked={preferences.citations}
          >
            <span />
          </button>
        </div>

        <div className="setting-toggle">
          <div>
            <strong>Study tips</strong>
            <p>Show helpful suggestions throughout your workspace.</p>
          </div>
          <button
            type="button"
            className={`toggle ${preferences.tips ? "toggle-on" : ""}`}
            onClick={() => update("tips", !preferences.tips)}
            role="switch"
            aria-checked={preferences.tips}
          >
            <span />
          </button>
        </div>

        <div className="settings-divider" />

        <div className="settings-section-heading">
          <div className="settings-symbol orange"><FiActivity /></div>
          <div>
            <h3>Appearance</h3>
            <p>Workspace theme</p>
          </div>
        </div>

        <label className="field-label" htmlFor="theme">
          Color theme
        </label>
        <select
          id="theme"
          className="settings-input"
          value={preferences.theme}
          onChange={(e) => update("theme", e.target.value)}
        >
          <option>Light</option>
        </select>

        <div className="settings-save-row">
          <span>
            {settingsSaved ? (
              <><FiCheckCircle /> Preferences saved in browser</>
            ) : (
              "Preferences are stored locally in your browser."
            )}
          </span>
          <button
            type="button"
            className="primary-button"
            onClick={onSave}
          >
            Save preferences
          </button>
        </div>
      </section>

      <aside className="settings-side">
        <div className="study-tip">
          <FiShield />
          <h3>Privacy & security</h3>
          <p>
            Your AI provider keys stay on the backend, never in frontend code.
          </p>
        </div>

        <section className="panel about-panel">
          <div className="about-logo"><FiBookOpen /></div>
          <h3>Academic Assistant</h3>
          <p>RAG Academic Information Assistant</p>
          <span>Connected · v1.0</span>
        </section>
      </aside>
    </div>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <AppShell />
    </BrowserRouter>
  );
}
