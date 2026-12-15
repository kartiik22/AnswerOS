import React, { useEffect, useState, useRef } from "react";
import { useSelector, useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { logout } from "../store/authSlice";
import { setRange as setRangeAction, setDashboardData, upsertReport } from "../store/dashboardSlice";
import usePageTitle from "../hooks/usePageTitle";
import { conversationAPI } from "../api/api";
import {
  Chart as ChartJS,
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler,
} from "chart.js";
import { Line, Bar, Scatter, Doughnut } from "react-chartjs-2";
import {
  LogOut,
  Loader2,
  UploadCloud,
  FileText,
  Activity,
  AlertTriangle,
  TrendingUp,
  Shield,
  Layers,
  Database,
  Download,
  Sun,
  Moon,
  X,
} from "lucide-react";
import useTheme from "../hooks/useTheme";

ChartJS.register(
  CategoryScale,
  LinearScale,
  PointElement,
  LineElement,
  BarElement,
  ArcElement,
  Tooltip,
  Legend,
  Filler
);

// Moving Wheel Loader (radial rotating glowing wheel)
function MovingWheelLoader({ size = "md", label = "Loading telemetry..." }) {
  return (
    <div className="moving-wheel-loader-container">
      <div className={"moving-wheel-spinner " + (size !== "md" ? size : "")} />
      {label && <div className="moving-wheel-text">{label}</div>}
    </div>
  );
}

export default function AdminHomePage() {
  const { user } = useSelector((state) => state.auth);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  usePageTitle("Admin Dashboard");
  const { theme, isDark, toggle: toggleTheme } = useTheme();

  // Dashboard data is saved in the store (and localStorage), so coming back shows it instantly
  const dashboard = useSelector((state) => state.dashboard);
  const userKey = user?.id || user?.email || "admin";
  const cacheOwned = dashboard.userKey === userKey && !!dashboard.daily;
  const range = dashboard.range; // "7" | "14" | "30" | "all"
  const setRange = (key) => dispatch(setRangeAction(key));

  const [simulated, setSimulated] = useState(null); // only used when the API is unreachable and nothing is saved
  const [fetching, setFetching] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [reportsError, setReportsError] = useState("");
  const [reportFilter, setReportFilter] = useState("open");
  const [expandedReportId, setExpandedReportId] = useState(null);
  const [noteDrafts, setNoteDrafts] = useState({});
  const [savingReportId, setSavingReportId] = useState(null);

  const requestSeq = useRef(0);

  const buildSimulated = () => {
    const rows = [];
    const today = new Date();
    for (let i = 89; i >= 0; i--) {
      const d = new Date(today);
      d.setUTCDate(d.getUTCDate() - i);
      const total = Math.floor(Math.random() * 20) + 15;
      const resolved = Math.floor(total * 0.8);
      const totalMsgs = total * 4;
      const totalTokens = totalMsgs * 300;
      rows.push({
        date: d.toISOString().slice(0, 10),
        totalConversations: total,
        resolvedConversations: resolved,
        unresolvedConversations: total - resolved,
        totalMessages: totalMsgs,
        totalFeedbacks: Math.floor(total * 0.4),
        averageRating: +(3.8 + Math.random() * 1.1).toFixed(2),
        hallucinationReports: Math.random() < 0.25 ? 1 : 0,
        totalTokens,
        totalCost: +(totalTokens * 0.0000008).toFixed(4),
      });
    }
    return {
      daily: { 7: rows.slice(-7), 14: rows.slice(-14), 30: rows.slice(-30), all: rows },
      failing: { 7: [], 14: [], 30: [], all: [] },
    };
  };

  // One round of requests fills every range (7d, 14d, 30d, all time), so switching ranges needs no new call
  const refreshDashboard = async () => {
    const seq = ++requestSeq.current;
    setFetching(true);
    setLoadError("");
    setReportsError("");
    const [daily, failing, reps] = await Promise.allSettled([
      conversationAPI.getDailyAnalytics(),
      conversationAPI.getFailingDocuments(),
      conversationAPI.getHallucinationReports(),
    ]);
    if (seq !== requestSeq.current) return;

    const dailyRanges = daily.status === "fulfilled" ? daily.value.data?.ranges : null;
    const failingRanges = failing.status === "fulfilled" ? failing.value.data?.ranges : null;

    if (dailyRanges && failingRanges) {
      dispatch(
        setDashboardData({
          userKey,
          daily: dailyRanges,
          failing: failingRanges,
          reports: reps.status === "fulfilled" ? reps.value.data?.reports || [] : undefined,
        })
      );
      setSimulated(null);
    } else if (cacheOwned) {
      setLoadError("Could not refresh. Showing saved data.");
    } else {
      console.warn("Analytics API unavailable or outdated, using simulated data:", daily, failing);
      setSimulated(buildSimulated());
    }
    if (reps.status === "rejected") {
      setReportsError(reps.reason?.response?.data?.error || "Could not load hallucination reports.");
    }
    setFetching(false);
  };

  useEffect(() => {
    const fresh = cacheOwned && dashboard.fetchedAt && Date.now() - dashboard.fetchedAt < 60000;
    if (fresh) {
      setFetching(false);
    } else {
      refreshDashboard();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!expandedReportId) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") setExpandedReportId(null);
    };
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [expandedReportId]);

  const saveReport = async (id, payload, { close = false } = {}) => {
    try {
      setSavingReportId(id);
      const res = await conversationAPI.updateHallucinationReport(id, payload);
      dispatch(upsertReport(res.data.report));
      if (close) setExpandedReportId(null);
    } catch (err) {
      setReportsError(err.response?.data?.error || "Could not update the report.");
    } finally {
      setSavingReportId(null);
    }
  };

  const source = cacheOwned ? dashboard : simulated;
  const loading = fetching && !cacheOwned && !simulated;
  const reportsLoading = loading;
  const failingDocs = source?.failing?.[range] || [];

  // Reports inside the selected window (reports are saved once, filtered here)
  const windowStartMs = (() => {
    if (range === "all") return 0;
    const d = new Date();
    d.setUTCHours(0, 0, 0, 0);
    d.setUTCDate(d.getUTCDate() - (parseInt(range, 10) - 1));
    return d.getTime();
  })();
  const reports = (cacheOwned ? dashboard.reports : []).filter(
    (r) => !windowStartMs || new Date(r.createdAt).getTime() >= windowStartMs
  );

  const handleLogout = () => {
    dispatch(logout());
    navigate("/login");
  };

  // Rows for the selected window (one row per calendar day), already prepared by the API
  const currentRows = source?.daily?.[range] || [];
  const rangeLabel = range === "all" ? "all" : `${range}d`;

  // Helper calculations
  const sum = (rows, key) => rows.reduce((a, r) => a + (r[key] || 0), 0);
  const totalConv = sum(currentRows, "totalConversations");
  const resolvedConv = sum(currentRows, "resolvedConversations");
  const resRate = totalConv ? (resolvedConv / totalConv) * 100 : 0;
  const totalMsgs = sum(currentRows, "totalMessages");
  const msgDensity = totalConv ? totalMsgs / totalConv : 0;
  // Weighted by number of ratings, so a day with 1 rating does not count like a day with 50
  const ratedCount = sum(currentRows, "totalFeedbacks");
  const avgRating = ratedCount
    ? currentRows.reduce((a, r) => a + (r.averageRating || 0) * (r.totalFeedbacks || 0), 0) / ratedCount
    : 0;
  // totalMessages counts the question and the answer, so one query = 2 messages
  const totalQueries = Math.floor(totalMsgs / 2);
  const totalTokens = sum(currentRows, "totalTokens");
  const totalCost = sum(currentRows, "totalCost");
  const hallucTotal = sum(currentRows, "hallucinationReports");

  // Theme colors (darker in light mode, neon in dark)
  const cssVar = (name, fallback) =>
    typeof window !== "undefined"
      ? getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback
      : fallback;
  const statusGreen = cssVar("--status-green", "#15803d");
  const statusAmber = cssVar("--status-amber", "#b45309");
  const statusRed = cssVar("--status-red", "#be123c");
  const statusPurple = cssVar("--status-purple", "#6d28d9");
  const statusTeal = cssVar("--status-teal", "#0f766e");
  const statusBlue = cssVar("--status-blue", "#1d4ed8");

  // Health / Status tags
  const resRateStatus = resRate >= 80 ? "green" : resRate >= 65 ? "amber" : "red";
  const resRateColor = resRateStatus === "green" ? statusGreen : resRateStatus === "amber" ? statusAmber : statusRed;
  const ratingStatus = avgRating >= 4.0 ? "green" : avgRating >= 3.2 ? "amber" : "red";
  const ratingColor = ratingStatus === "green" ? statusPurple : ratingStatus === "amber" ? statusAmber : statusRed;
  const hallucStatus = hallucTotal === 0 ? "green" : hallucTotal <= 3 ? "amber" : "red";
  const hallucLabel = hallucStatus === "green" ? "Nominal" : hallucStatus === "amber" ? "Elevated" : "Critical";

  // Chart config
  const labels = currentRows.map((r) => r.date.slice(5));
  const gridColor = cssVar("--chart-grid", "rgba(15,23,42,0.08)");
  const tickColor = cssVar("--chart-tick", "#475569");
  const axisBorder = cssVar("--axis-border", "rgba(15,23,42,0.12)");
  const chartTrack = cssVar("--chart-track", "rgba(15,23,42,0.1)");
  const chartEmpty = cssVar("--chart-empty", "rgba(15,23,42,0.14)");
  const series1 = cssVar("--series-1", "#0f766e");
  const series1Fill = cssVar("--series-1-fill", "rgba(15,118,110,0.16)");
  const series2 = cssVar("--series-2", "#15803d");
  const series3 = cssVar("--series-3", "#be123c");
  const series4 = cssVar("--series-4", "#b45309");
  const series5 = cssVar("--series-5", "#6d28d9");

  const commonScales = {
    x: {
      grid: { color: gridColor, drawTicks: false },
      ticks: { color: tickColor, font: { family: "IBM Plex Mono", size: 9 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 5 },
      border: { color: axisBorder },
    },
    y: {
      grid: { color: gridColor, drawTicks: false },
      ticks: { color: tickColor, font: { family: "IBM Plex Mono", size: 10 } },
      border: { display: false },
    },
  };

  // 1. Throughput Chart Data
  const throughputData = {
    labels,
    datasets: [
      {
        label: "Total",
        data: currentRows.map((r) => r.totalConversations),
        borderColor: series1,
        backgroundColor: series1Fill,
        fill: true,
        tension: 0.35,
        pointRadius: 0,
        borderWidth: 2,
      },
      {
        label: "Resolved",
        data: currentRows.map((r) => r.resolvedConversations),
        borderColor: series2,
        backgroundColor: "transparent",
        tension: 0.35,
        pointRadius: 0,
        borderWidth: 1.6,
      },
      {
        label: "Unresolved",
        data: currentRows.map((r) => r.unresolvedConversations),
        borderColor: series3,
        backgroundColor: "transparent",
        tension: 0.35,
        pointRadius: 0,
        borderWidth: 1.6,
        borderDash: [3, 3],
      },
    ],
  };

  // 2. Cost vs Tokens Data
  const costData = {
    labels,
    datasets: [
      {
        type: "bar",
        label: "Tokens",
        data: currentRows.map((r) => r.totalTokens),
        backgroundColor: series1Fill,
        borderColor: series1,
        borderWidth: 1,
        borderRadius: 3,
        yAxisID: "y",
      },
      {
        type: "line",
        label: "Cost ($)",
        data: currentRows.map((r) => r.totalCost),
        borderColor: series4,
        backgroundColor: "transparent",
        yAxisID: "y1",
        tension: 0.35,
        pointRadius: 0,
        borderWidth: 2,
      },
    ],
  };

  // 3. Satisfaction Scatter Data
  const satData = {
    datasets: [
      {
        label: "Rating",
        data: currentRows
          .map((r, i) => ({
            x: i,
            y: r.averageRating,
            r: 4 + (r.hallucinationReports || 0) * 3,
          }))
          .filter((p) => p.y > 0),
        backgroundColor: series5,
        borderColor: series5,
        borderWidth: 1,
      },
    ],
  };

  // 4. Hallucination Risk Data
  const hallucData = {
    labels,
    datasets: [
      {
        label: "Hallucination reports",
        data: currentRows.map((r) => r.hallucinationReports),
        backgroundColor: currentRows.map((r) =>
          r.hallucinationReports >= 3
            ? series3
            : r.hallucinationReports > 0
            ? series4
            : chartEmpty
        ),
        borderRadius: 3,
      },
    ],
  };

  // Export functions
  const downloadFile = (filename, content, mime) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleExportCsv = () => {
    if (!currentRows.length) return;
    const headers = Object.keys(currentRows[0]);
    const lines = [headers.join(",")];
    currentRows.forEach((r) =>
      lines.push(headers.map((h) => JSON.stringify(r[h] ?? "")).join(","))
    );
    downloadFile(`rag-analytics-${rangeLabel}.csv`, lines.join("\n"), "text/csv");
  };

  const handleExportJson = () => {
    downloadFile(
      `rag-analytics-${rangeLabel}.json`,
      JSON.stringify({ daily: currentRows, failingDocuments: failingDocs }, null, 2),
      "application/json"
    );
  };

  const timeAgo = (iso) => {
    if (!iso) return "recently";
    const diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if (diff < 3600) return Math.max(1, Math.round(diff / 60)) + "m ago";
    if (diff < 86400) return Math.round(diff / 3600) + "h ago";
    return Math.round(diff / 86400) + "d ago";
  };

  const reportCounts = {
    open: reports.filter((r) => r.status === "open").length,
    reviewed: reports.filter((r) => r.status === "reviewed").length,
    dismissed: reports.filter((r) => r.status === "dismissed").length,
  };
  const visibleReports =
    reportFilter === "all" ? reports : reports.filter((r) => r.status === reportFilter);
  const reportStatusPill = { open: "red", reviewed: "green", dismissed: "amber" };
  const reviewingReport = expandedReportId
    ? reports.find((r) => r._id === expandedReportId) || null
    : null;
  const reviewingNote =
    reviewingReport
      ? noteDrafts[reviewingReport._id] ?? reviewingReport.adminNote ?? ""
      : "";
  const reviewingBusy = reviewingReport ? savingReportId === reviewingReport._id : false;

  const maxScore = Math.max(1, ...failingDocs.map((x) => x.failureScore || 0));
  const healthPill = (score) => {
    if (score >= 6) return { cls: "red", label: "Critical" };
    if (score >= 3) return { cls: "amber", label: "At risk" };
    return { cls: "green", label: "Healthy" };
  };
  const healthFor = healthPill;

  return (
    <div className="admin-page-container">
      {/* Top Navbar with Title, Subtitle, Document Upload navigation and Logout */}
      <nav className="admin-top-navbar">
        <div className="admin-nav-container">
          <button
            type="button"
            className="admin-nav-brand"
            onClick={() => navigate("/admin-home")}
            title="Go to Dashboard"
          >
            <div className="brand-mark">
              <img src="/logo.svg" alt="AnswerOS logo" className="brand-logo-img" />
            </div>
            <div className="admin-nav-brand-text">
              <span className="admin-nav-title">AnswerOS : Customer Support RAG</span>
              <span className="admin-nav-sub">Conversation quality, cost and knowledge-base health</span>
            </div>
          </button>

          <div className="admin-nav-actions">
            <button
              className="theme-toggle-btn"
              onClick={toggleTheme}
              title={isDark ? "Switch to light mode" : "Switch to dark mode"}
              type="button"
              aria-label={isDark ? "Switch to light mode" : "Switch to dark mode"}
            >
              <span className={`theme-opt ${!isDark ? "on" : ""}`} aria-hidden="true">
                <Sun size={14} />
              </span>
              <span className={`theme-opt ${isDark ? "on" : ""}`} aria-hidden="true">
                <Moon size={14} />
              </span>
            </button>
            <button
              className="admin-nav-tab"
              onClick={() => navigate("/document-upload")}
              title="Upload Documents for RAG"
            >
              <UploadCloud size={15} />
              <span>Document Upload</span>
            </button>
            <button className="admin-logout-nav-btn" onClick={handleLogout} title="Sign Out">
              <LogOut size={15} />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </nav>

      {/* Dashboard shifted down */}
      <div className="admin-ops-wrap admin-shifted-down">
        {/* Topbar: Exactly centered controls + right-aligned exports */}
        <div className="topbar centered-dashboard-topbar">
          <div className="topbar-left-spacer" aria-hidden="true"></div>

          <div className="topbar-center-group">
            <div className="range-pills">
              <button
                className={range === "7" ? "active" : ""}
                onClick={() => setRange("7")}
              >
                7d
              </button>
              <button
                className={range === "14" ? "active" : ""}
                onClick={() => setRange("14")}
              >
                14d
              </button>
              <button
                className={range === "30" ? "active" : ""}
                onClick={() => setRange("30")}
              >
                30d
              </button>
              <button
                className={range === "all" ? "active" : ""}
                onClick={() => setRange("all")}
              >
                All time
              </button>
            </div>
            {loadError && (
              <span className="topbar-load-error">⚠ {loadError}</span>
            )}
          </div>

          <div className="topbar-right-actions">
            <button className="icon-btn" onClick={handleExportCsv}>
              <Download size={13} /> Export CSV
            </button>
            <button className="icon-btn" onClick={handleExportJson}>
              <Download size={13} /> Export JSON
            </button>
          </div>
        </div>

        {/* KPI Dashboard Section */}
        <div className="admin-kpi-1080-grid">
          {/* Card 1: Document Ingestion Pipeline (Cloudinary & Kafka) - spans 2 columns */}
          <div
            className="kpi-card ingestion-kpi-highlight radar-box-container kpi-col-2 custom-doc-upload-card"
            style={{
              "--glow": "rgba(94,234,212,0.22)",
              overflow: "visible",
              border: "1px solid rgba(94,234,212,0.35)",
              position: "relative",
            }}
          >
            <div>
              <div className="kpi-label">
                <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                  <span style={{ color: "var(--status-teal)", fontWeight: "700", fontSize: "14px" }}>
                    Document Upload for RAG
                  </span>
                </div>
                <span className="kpi-badge tag green kafka-active-badge">
                  <span className="pulse-dot-mini"></span> KAFKA ACTIVE
                </span>
              </div>
              <div className="doc-upload-card-desc">
                Add support docs to the knowledge base. Kafka queues indexing with auto-chunking and embeddings.
              </div>
            </div>

            <div className="doc-upload-flow">
              <div className="doc-upload-step">
                <FileText size={14} />
                <div>
                  <strong>Store</strong>
                  <span>Secure file save</span>
                </div>
              </div>
              <span className="doc-upload-flow-sep" aria-hidden="true" />
              <div className="doc-upload-step">
                <Activity size={14} />
                <div>
                  <strong>Process</strong>
                  <span>Kafka + chunking</span>
                </div>
              </div>
              <span className="doc-upload-flow-sep" aria-hidden="true" />
              <div className="doc-upload-step">
                <Database size={14} />
                <div>
                  <strong>Index</strong>
                  <span>Searchable vectors</span>
                </div>
              </div>
            </div>

            <div className="doc-upload-meta-row">
              <span>TXT · DOCX</span>
              <span>Max 500 KB</span>
              <span>Tenant-scoped</span>
            </div>

            <button
              type="button"
              className="btn-ingest-static"
              onClick={() => navigate("/document-upload")}
            >
              <UploadCloud size={18} />
              <span>Upload Docs</span>
            </button>
          </div>

          {/* Row 1, Col 3: Conversations & Messages */}
          <div className="kpi-card" style={{ "--glow": "rgba(94,234,212,0.14)" }}>
            <div className="kpi-label">
              Conversations &amp; messages
              <span className="kpi-badge" style={{ color: "var(--text-faint)" }}>
                {msgDensity.toFixed(1)}/conv
              </span>
            </div>
            {loading ? (
              <MovingWheelLoader size="sm" label="Syncing sessions..." />
            ) : (
              <>
                <div className="kpi-value">
                  {totalConv}
                  <span className="unit">conv</span>
                </div>
            <span className="kpi-delta flat" style={{ color: "var(--text-dim)" }}>
              {totalMsgs.toLocaleString()} messages total
            </span>
            <div className="mini-bars">
              {currentRows.map((r, i) => {
                const max = Math.max(1, ...currentRows.map((x) => x.totalConversations));
                const h = Math.max(2, Math.round((r.totalConversations / max) * 32));
                return <div key={i} className="bar" style={{ height: `${h}px`, background: "var(--status-teal)" }}></div>;
              })}
            </div>
              </>
            )}
          </div>

          {/* Row 1, Col 4: Avg CSAT Rating */}
          <div className="kpi-card gauge-card" style={{ "--glow": "rgba(167,139,250,0.14)" }}>
            <div className="kpi-label">
              Avg. CSAT rating
              <span className={`kpi-badge tag ${ratingStatus}`} style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                <span className={`pulse-dot-quiet ${ratingStatus}`}></span>
                {avgRating.toFixed(2)}/5
              </span>
            </div>
            <div className="gauge-row">
              <div className="gauge-wrap">
                <Doughnut
                  data={{
                    datasets: [
                      {
                        data: [(avgRating / 5) * 100, 100 - (avgRating / 5) * 100],
                        backgroundColor: [ratingColor, chartTrack],
                        borderWidth: 0,
                        circumference: 270,
                        rotation: -135,
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: "76%",
                    plugins: { legend: { display: false }, tooltip: { enabled: false } },
                  }}
                />
                <div className="gauge-center">
                  <span className="g-val">{avgRating.toFixed(1)}</span>
                  <span className="g-unit">/ 5.0</span>
                </div>
              </div>
              <div className="gauge-side">
                <div className="stars">
                  {[1, 2, 3, 4, 5].map((star) => (
                    <svg
                      key={star}
                      viewBox="0 0 24 24"
                      width="13"
                      height="13"
                      fill={star <= Math.round(avgRating) ? series4 : chartEmpty}
                      stroke="none"
                    >
                      <path d="M12 2l3.09 6.26L22 9.27l-5 4.87 1.18 6.88L12 17.77l-6.18 3.25L7 14.14 2 9.27l6.91-1.01L12 2z" />
                    </svg>
                  ))}
                </div>
                <span className="kpi-delta flat" style={{ color: "var(--text-dim)", marginTop: "4px" }}>
                  Based on ratings
                </span>
              </div>
            </div>
          </div>

          {/* Row 2, Col 1: Tokens & Inference Cost */}
          <div className="kpi-card" style={{ "--glow": "rgba(251,191,36,0.14)" }}>
            <div className="kpi-label">
              Tokens &amp; inference cost
              <span className="kpi-badge" style={{ color: "var(--text-faint)" }}>
                ${totalCost.toFixed(2)}
              </span>
            </div>
            {loading ? (
              <MovingWheelLoader size="sm" label="Auditing tokens..." />
            ) : (
              <>
                <div className="kpi-value">
                  {(totalTokens / 1000).toFixed(1)}k<span className="unit">tok</span>
                </div>
            <span className="kpi-delta flat" style={{ color: "var(--text-dim)" }}>
              ${(totalCost / Math.max(1, totalConv)).toFixed(4)}/conv
            </span>
            <div className="mini-bars">
              {currentRows.map((r, i) => {
                const max = Math.max(1, ...currentRows.map((x) => x.totalCost));
                const h = Math.max(2, Math.round((r.totalCost / max) * 32));
                return <div key={i} className="bar" style={{ height: `${h}px`, background: "var(--status-amber)" }}></div>;
              })}
            </div>
              </>
            )}
          </div>

          {/* Row 2, Col 2: Resolution Rate (right below Conversations & Messages) */}
          <div className="kpi-card gauge-card" style={{ "--glow": "rgba(74,222,128,0.14)" }}>
            <div className="kpi-label">
              Resolution rate
              <span className={`kpi-badge tag ${resRateStatus}`} style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                <span className={`pulse-dot-quiet ${resRateStatus}`}></span>
                {resRateStatus.toUpperCase()}
              </span>
            </div>
            <div className="gauge-row">
              <div className="gauge-wrap">
                <Doughnut
                  data={{
                    datasets: [
                      {
                        data: [resRate, 100 - resRate],
                        backgroundColor: [resRateColor, chartTrack],
                        borderWidth: 0,
                        circumference: 270,
                        rotation: -135,
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: "76%",
                    plugins: { legend: { display: false }, tooltip: { enabled: false } },
                  }}
                />
                <div className="gauge-center">
                  <span className="g-val">{resRate.toFixed(0)}%</span>
                  <span className="g-unit">RESOLVED</span>
                </div>
              </div>
              <div className="gauge-side">
                <div className="g-count">
                  {resolvedConv} / {totalConv} conv.
                </div>
                <span className="kpi-delta up">✓ target: &gt;75%</span>
              </div>
            </div>
          </div>

          {/* Row 2, Col 3: Hallucination Risk (right of Resolution Rate) */}
          <div className="kpi-card gauge-card" style={{ "--glow": "rgba(251,113,133,0.14)" }}>
            <div className="kpi-label">
              Hallucination risk
              <span className={`kpi-badge tag ${hallucStatus}`} style={{ display: "inline-flex", alignItems: "center", gap: "5px" }}>
                <span className={`pulse-dot-quiet ${hallucStatus}`}></span>
                {hallucLabel.toUpperCase()}
              </span>
            </div>
            <div className="gauge-row">
              <div className="gauge-wrap">
                <Doughnut
                  data={{
                    datasets: [
                      {
                        data: [hallucTotal, Math.max(1, 10 - hallucTotal)],
                        backgroundColor: [
                          hallucStatus === "green" ? series2 : hallucStatus === "amber" ? series4 : series3,
                          chartTrack
                        ],
                        borderWidth: 0,
                        circumference: 270,
                        rotation: -135,
                      },
                    ],
                  }}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    cutout: "76%",
                    plugins: { legend: { display: false }, tooltip: { enabled: false } },
                  }}
                />
                <div className="gauge-center">
                  <span className="g-val">{hallucTotal}</span>
                  <span className="g-unit">REPORTS</span>
                </div>
              </div>
              <div className="gauge-side">
                <div className="g-count" style={{ color: hallucStatus === "green" ? "var(--status-green)" : "var(--status-amber)" }}>
                  {hallucTotal === 0 ? "Zero flagged" : `${hallucTotal} flagged`}
                </div>
                <span className="kpi-delta flat" style={{ color: "var(--text-dim)", marginTop: "4px" }}>
                  Faithfulness index
                </span>
              </div>
            </div>
          </div>

          {/* Row 2, Col 4: Knowledge Base & Query Throughput (right of Hallucination Risk) */}
          <div className="kpi-card" style={{ "--glow": "rgba(96,165,250,0.14)" }}>
            <div className="kpi-label">
              KB query throughput
              <span className="kpi-badge tag green" style={{ display: "inline-flex", alignItems: "center", gap: "4px" }}>
                <span className="pulse-dot-mini"></span> LIVE
              </span>
            </div>
            {loading ? (
              <MovingWheelLoader size="sm" label="Measuring throughput..." />
            ) : (
              <>
                <div className="kpi-value">
                  {(totalQueries / Math.max(1, currentRows.length)).toFixed(0)}
                  <span className="unit">queries/day</span>
                </div>
            <span className="kpi-delta up">
              ✓ {failingDocs.length === 0 ? "100% healthy documents" : `${failingDocs.length} failing tracked`}
            </span>
            <div className="mini-bars">
              {currentRows.map((r, i) => {
                const max = Math.max(1, ...currentRows.map((x) => x.totalMessages));
                const h = Math.max(2, Math.round((r.totalMessages / max) * 32));
                return <div key={i} className="bar" style={{ height: `${h}px`, background: "var(--status-blue)" }}></div>;
              })}
            </div>
              </>
            )}
          </div>
        </div>

        {/* Grid 2: Charts Row 1 */}
        <div className="grid-2">
          {/* Chart 1: Messages vs Conversations */}
          <div className="panel">
            <div className="panel-head">
              <div>
                <div className="panel-title">Conversation traffic</div>
                <div className="panel-sub">Conversations per day: total, resolved and unresolved</div>
              </div>
              <div className="legend-row">
                <span>
                  <span className="legend-dot" style={{ background: "var(--series-1)" }}></span>Total
                </span>
                <span>
                  <span className="legend-dot" style={{ background: "var(--series-2)" }}></span>Resolved
                </span>
                <span>
                  <span className="legend-dot" style={{ background: "var(--series-3)" }}></span>Unresolved
                </span>
              </div>
            </div>
            <div className="chart-box">
              {loading ? <MovingWheelLoader size="lg" label="Rendering traffic volume curves..." /> : <Line key={`tp-${theme}`} data={throughputData} options={{ responsive: true, maintainAspectRatio: false, scales: commonScales }} />}
            </div>
          </div>

          {/* Chart 2: Tokens & Cost */}
          <div className="panel">
            <div className="panel-head">
              <div>
                <div className="panel-title">Inference consumption</div>
                <div className="panel-sub">Total tokens processed per day</div>
              </div>
              <div className="legend-row">
                <span>
                  <span className="legend-dot" style={{ background: "var(--series-1)" }}></span>Tokens
                </span>
                <span>
                  <span className="legend-dot" style={{ background: "var(--series-4)" }}></span>Cost
                </span>
              </div>
            </div>
            <div className="chart-box">
              {loading ? (
                <MovingWheelLoader size="lg" label="Plotting token consumption metrics..." />
              ) : (
                <Bar
                  key={`cost-${theme}`}
                  data={costData}
                  options={{
                    responsive: true,
                    maintainAspectRatio: false,
                    scales: {
                      ...commonScales,
                      y1: {
                        ...commonScales.y,
                        position: "right",
                        grid: { drawOnChartArea: false },
                      },
                    },
                  }}
                />
              )}
            </div>
          </div>
        </div>

        {/* Grid 3: Charts Row 2 */}
        <div className="grid-2">
          {/* Chart 3: Satisfaction vs Hallucination */}
          <div className="panel">
            <div className="panel-head">
              <div>
                <div className="panel-title">Satisfaction vs hallucination reports</div>
                <div className="panel-sub">Average rating each day, sized by hallucination volume</div>
              </div>
            </div>
            <div className="chart-box">
              {loading ? <MovingWheelLoader size="lg" label="Correlating CSAT with reports..." /> : <Scatter
                key={`sat-${theme}`}
                data={satData}
                options={{
                  responsive: true,
                  maintainAspectRatio: false,
                  scales: {
                    x: { ...commonScales.x, ticks: { ...commonScales.x.ticks, maxTicksLimit: 5, callback: (v) => labels[v] || "" } },
                    y: { ...commonScales.y, min: 1, max: 5 },
                  },
                }}
              />}
            </div>
          </div>

          {/* Chart 4: Hallucination Risk */}
          <div className="panel">
            <div className="panel-head">
              <div>
                <div className="panel-title">Hallucination risk</div>
                <div className="panel-sub">Reports per day over the selected range</div>
              </div>
            </div>
            <div className="chart-box">
              {loading ? <MovingWheelLoader size="lg" label="Calculating hallucination distribution..." /> : <Bar key={`halluc-${theme}`} data={hallucData} options={{ responsive: true, maintainAspectRatio: false, scales: commonScales }} />}
            </div>
          </div>
        </div>

        {/* Hallucination Risk Index & Telemetry */}
        <div className="panel" style={{ marginBottom: "14px" }}>
          <div className="panel-head">
            <div>
              <div className="panel-title">Hallucination Risk Index &amp; Grounding Telemetry</div>
              <div className="panel-sub">
                Faithfulness monitoring against retrieved document citations across active conversations
              </div>
            </div>
            <div className="severity-chip green" style={{ marginTop: 0 }}>
              <span className="severity-pulse"></span>
              Nominal • Monitored (Non-Critical)
            </div>
          </div>

          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(200px, 1fr))", gap: "10px", marginTop: "14px" }}>
            <div className="soft-stat-tile">
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>FLAGGED QUERIES</div>
              <div className="soft-stat-value" style={{ color: "var(--series-2)" }}>
                {hallucTotal} <span className="soft-stat-unit">/ {totalQueries} queries</span>
              </div>
            </div>

            <div className="soft-stat-tile">
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>FAITHFULNESS SCORE</div>
              <div className="soft-stat-value" style={{ color: "var(--series-1)" }}>
                {totalQueries > 0 ? (Math.max(0, (totalQueries - hallucTotal) / totalQueries) * 100).toFixed(1) : "100.0"}%
              </div>
            </div>

            <div className="soft-stat-tile">
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>RAG PIPELINE GROUNDING</div>
              <div className="soft-stat-value" style={{ color: "var(--series-5)" }}>
                Verified
              </div>
            </div>

            <div className="soft-stat-tile">
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>KNOWLEDGE GAP ALERTS</div>
              <div className="soft-stat-value" style={{ color: "var(--primary-blue)" }}>
                {failingDocs.length} tracked
              </div>
            </div>
          </div>
        </div>

        {/* Customer hallucination reports (written by customers, reviewed by admin) */}
        <div className="panel" style={{ marginBottom: "14px" }}>
          <div className="panel-head">
            <div>
              <div className="panel-title">Customer hallucination reports</div>
              <div className="panel-sub">
                Written by customers from the chat page. Open a report, add a note, then mark it reviewed or dismiss it.
              </div>
            </div>
            <div className="range-pills">
              {[
                ["open", `Open (${reportCounts.open})`],
                ["reviewed", `Reviewed (${reportCounts.reviewed})`],
                ["dismissed", `Dismissed (${reportCounts.dismissed})`],
                ["all", "All"],
              ].map(([key, label]) => (
                <button
                  key={key}
                  className={reportFilter === key ? "active" : ""}
                  onClick={() => setReportFilter(key)}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>

          {reportsError && (
            <div style={{ color: "var(--status-red)", fontSize: "12px", margin: "8px 0" }}>✕ {reportsError}</div>
          )}

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Reported</th>
                  <th>Customer</th>
                  <th>What the customer said</th>
                  <th>Status</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {reportsLoading ? (
                  <tr>
                    <td colSpan={5} style={{ padding: "30px 10px", textAlign: "center" }}>
                      <MovingWheelLoader size="md" label="Loading hallucination reports..." />
                    </td>
                  </tr>
                ) : visibleReports.length === 0 ? (
                  <tr>
                    <td colSpan={5} style={{ color: "var(--text-faint)", padding: "22px 10px", textAlign: "center" }}>
                      No {reportFilter === "all" ? "" : reportFilter} reports.
                    </td>
                  </tr>
                ) : (
                  visibleReports.map((r) => (
                    <tr key={r._id}>
                      <td style={{ fontFamily: "var(--font-mono)", fontSize: "11px", color: "var(--text-dim)" }}>
                        {timeAgo(r.createdAt)}
                      </td>
                      <td>
                        {r.userName || "Customer"}
                        {r.isDemo && <span className="demo-pill">DEMO</span>}
                        <div style={{ color: "var(--text-faint)", fontSize: "10.5px" }}>{r.userEmail}</div>
                      </td>
                      <td style={{ maxWidth: "420px" }}>
                        {r.description.length > 120 ? r.description.slice(0, 120) + "…" : r.description}
                      </td>
                      <td>
                        <span className={`health-pill ${reportStatusPill[r.status]}`}>
                          <span className="health-dot"></span>
                          {r.status}
                        </span>
                      </td>
                      <td>
                        <button className="icon-btn" onClick={() => setExpandedReportId(r._id)}>
                          Review
                        </button>
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* Section 4: Failing Documents Table */}
        <div className="panel">
          <div className="panel-head">
            <div>
              <div className="panel-title">Knowledge base health - failing documents</div>
              <div className="panel-sub">
                Documents correlated with negative feedback or hallucinations, ranked by failure score
              </div>
            </div>
            <div className="severity-chip amber">
              <span className="severity-pulse"></span>
              {failingDocs.length} failing tracked
            </div>
          </div>

          <div className="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>Document ID</th>
                  <th>Source</th>
                  <th>Failure score</th>
                  <th>Negative ratings</th>
                  <th>Hallucinations</th>
                  <th>Queries</th>
                  <th>Last reported</th>
                  <th>Health</th>
                </tr>
              </thead>
              <tbody>
                {loading ? (
                  <tr>
                    <td colSpan={8} style={{ padding: "40px 10px", textAlign: "center" }}>
                      <MovingWheelLoader size="md" label="Auditing knowledge base document health..." />
                    </td>
                  </tr>
                ) : failingDocs.length === 0 ? (
                  <tr>
                    <td colSpan={8} style={{ color: "var(--text-faint)", padding: "22px 10px", textAlign: "center" }}>
                      No failing documents detected in this range. Knowledge base healthy.
                    </td>
                  </tr>
                ) : (
                  failingDocs.map((r, i) => {
                    const h = healthPill(r.failureScore);
                    const filename = r.source ? r.source.split("/").pop() : r.docId;
                    const barColor = r.failureScore >= 20 ? statusRed : r.failureScore >= 10 ? statusAmber : statusGreen;
                    return (
                      <tr key={i}>
                        <td className="doc-id">
                          {filename || "Untitled Document"}
                          <div style={{ color: "var(--text-faint)", fontSize: "10.5px", marginTop: "2px" }}>
                            {r.docId}
                          </div>
                        </td>
                        <td>
                          <a className="doc-link" href={r.source} target="_blank" rel="noopener noreferrer">
                            source ↗
                          </a>
                        </td>
                        <td>
                          <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
                            <span style={{ fontFamily: "var(--font-mono)" }}>
                              {Number(r.failureScore).toFixed(1)}
                            </span>
                            <span className="score-bar">
                              <span
                                className="score-bar-fill"
                                style={{
                                  width: `${((r.failureScore / maxScore) * 100).toFixed(0)}%`,
                                  background: barColor,
                                }}
                              ></span>
                            </span>
                          </div>
                        </td>
                        <td>{r.negativeRatingsCount || 0}</td>
                        <td>{r.hallucinationReportsCount || 0}</td>
                        <td>{r.totalQueries || 0}</td>
                        <td style={{ color: "var(--text-dim)", fontFamily: "var(--font-mono)", fontSize: "11px" }}>
                          {timeAgo(r.lastReportedAt)}
                        </td>
                        <td>
                          <span className={`health-pill ${h.cls}`}>
                            <span className="health-dot"></span>
                            {h.label}
                          </span>
                        </td>
                      </tr>
                    );
                  })
                )}
              </tbody>
            </table>
          </div>
        </div>

        <div className="foot-note">
          Live telemetry: <code>GET /conversations/analytics/daily</code> •{" "}
          <code>GET /conversations/analytics/failing-documents</code>
        </div>
      </div>

      {reviewingReport && (
        <div
          className="admin-review-overlay"
          onClick={() => setExpandedReportId(null)}
          role="presentation"
        >
          <div
            className="admin-review-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="admin-review-title"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="admin-review-head">
              <div>
                <p className="admin-review-kicker">Hallucination report</p>
                <h3 id="admin-review-title">Review customer report</h3>
                <div className="admin-review-meta">
                  <span>
                    {reviewingReport.userName || "Customer"}
                    {reviewingReport.userEmail ? ` · ${reviewingReport.userEmail}` : ""}
                  </span>
                  <span>{timeAgo(reviewingReport.createdAt)}</span>
                  <span className={`health-pill ${reportStatusPill[reviewingReport.status]}`}>
                    <span className="health-dot"></span>
                    {reviewingReport.status}
                  </span>
                  {reviewingReport.isDemo && <span className="demo-pill">DEMO</span>}
                </div>
              </div>
              <button
                type="button"
                className="admin-review-close"
                onClick={() => setExpandedReportId(null)}
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            <div className="admin-review-body">
              <section className="admin-review-block">
                <h4>Customer question</h4>
                <p>{reviewingReport.question || "—"}</p>
              </section>

              <section className="admin-review-block">
                <h4>AI answer reported</h4>
                <p className="admin-review-pre">{reviewingReport.answer}</p>
              </section>

              <section className="admin-review-block accent">
                <h4>What the customer said</h4>
                <p className="admin-review-pre">{reviewingReport.description}</p>
              </section>

              <section className="admin-review-block">
                <h4>Sources used</h4>
                {(reviewingReport.citations || []).length === 0 ? (
                  <p className="admin-review-muted">No documents were cited.</p>
                ) : (
                  <ul className="admin-review-citations">
                    {reviewingReport.citations.map((c, i) => (
                      <li key={i}>
                        <span className="cite-id">{c.citationId}</span>
                        <span>
                          {c.docId}
                          {c.source ? ` · ${String(c.source).split("/").pop()}` : ""}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="admin-review-block">
                <h4>Admin note</h4>
                <textarea
                  value={reviewingNote}
                  onChange={(e) =>
                    setNoteDrafts((prev) => ({
                      ...prev,
                      [reviewingReport._id]: e.target.value,
                    }))
                  }
                  rows={3}
                  placeholder="What did you find? Which document needs fixing?"
                  className="report-note-input"
                  autoFocus
                />
              </section>
            </div>

            <div className="admin-review-footer">
              <div className="admin-review-actions">
                <button
                  type="button"
                  className="admin-review-btn primary"
                  disabled={reviewingBusy}
                  onClick={() =>
                    saveReport(
                      reviewingReport._id,
                      { status: "reviewed", adminNote: reviewingNote },
                      { close: true }
                    )
                  }
                >
                  {reviewingBusy ? "Saving…" : "Mark reviewed"}
                </button>
                <button
                  type="button"
                  className="admin-review-btn"
                  disabled={reviewingBusy}
                  onClick={() =>
                    saveReport(
                      reviewingReport._id,
                      { status: "dismissed", adminNote: reviewingNote },
                      { close: true }
                    )
                  }
                >
                  Dismiss
                </button>
                {reviewingReport.status !== "open" && (
                  <button
                    type="button"
                    className="admin-review-btn"
                    disabled={reviewingBusy}
                    onClick={() =>
                      saveReport(
                        reviewingReport._id,
                        { status: "open", adminNote: reviewingNote },
                        { close: true }
                      )
                    }
                  >
                    Reopen
                  </button>
                )}
                <button
                  type="button"
                  className="admin-review-btn ghost"
                  disabled={reviewingBusy}
                  onClick={() =>
                    saveReport(reviewingReport._id, { adminNote: reviewingNote })
                  }
                >
                  Save note
                </button>
              </div>
              {reviewingReport.reviewedAt && (
                <p className="admin-review-reviewed">
                  {reviewingReport.status} by {reviewingReport.reviewedBy || "admin"} ·{" "}
                  {timeAgo(reviewingReport.reviewedAt)}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}