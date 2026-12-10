import React, { useEffect, useState, useRef } from "react";
import { useSelector, useDispatch } from "react-redux";
import { useNavigate } from "react-router-dom";
import { logout } from "../store/authSlice";
import { setRange as setRangeAction, setDashboardData, upsertReport } from "../store/dashboardSlice";
import usePageTitle from "../hooks/usePageTitle";
import { conversationAPI, API_BASE_URL } from "../api/api";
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
} from "lucide-react";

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

  const apiHost = (() => {
    try {
      return new URL(API_BASE_URL).host;
    } catch {
      return API_BASE_URL;
    }
  })();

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

  const saveReport = async (id, payload) => {
    try {
      setSavingReportId(id);
      const res = await conversationAPI.updateHallucinationReport(id, payload);
      dispatch(upsertReport(res.data.report));
    } catch (err) {
      setReportsError(err.response?.data?.error || "Could not update the report.");
    } finally {
      setSavingReportId(null);
    }
  };

  const source = cacheOwned ? dashboard : simulated;
  const isSimulated = !cacheOwned && !!simulated;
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

  // Health / Status tags
  const resRateStatus = resRate >= 80 ? "green" : resRate >= 65 ? "amber" : "red";
  const resRateColor = resRateStatus === "green" ? "#4ade80" : resRateStatus === "amber" ? "#fbbf24" : "#fb7185";
  const ratingStatus = avgRating >= 4.0 ? "green" : avgRating >= 3.2 ? "amber" : "red";
  const ratingColor = ratingStatus === "green" ? "#a78bfa" : ratingStatus === "amber" ? "#fbbf24" : "#fb7185";
  const hallucStatus = hallucTotal === 0 ? "green" : hallucTotal <= 3 ? "amber" : "red";
  const hallucLabel = hallucStatus === "green" ? "Nominal" : hallucStatus === "amber" ? "Elevated" : "Critical";

  // Chart config
  const labels = currentRows.map((r) => r.date.slice(5));
  const gridColor = "rgba(255,255,255,0.05)";
  const tickColor = "#5a6178";

  const commonScales = {
    x: {
      grid: { color: gridColor, drawTicks: false },
      ticks: { color: tickColor, font: { family: "IBM Plex Mono", size: 9 }, maxRotation: 0, autoSkip: true, maxTicksLimit: 5 },
      border: { color: "rgba(255,255,255,0.08)" },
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
        borderColor: "#5eead4",
        backgroundColor: "rgba(94,234,212,0.08)",
        fill: true,
        tension: 0.35,
        pointRadius: 0,
        borderWidth: 2,
      },
      {
        label: "Resolved",
        data: currentRows.map((r) => r.resolvedConversations),
        borderColor: "#4ade80",
        backgroundColor: "transparent",
        tension: 0.35,
        pointRadius: 0,
        borderWidth: 1.6,
      },
      {
        label: "Unresolved",
        data: currentRows.map((r) => r.unresolvedConversations),
        borderColor: "#fb7185",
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
        backgroundColor: "rgba(94,234,212,0.35)",
        borderRadius: 3,
        yAxisID: "y",
      },
      {
        type: "line",
        label: "Cost ($)",
        data: currentRows.map((r) => r.totalCost),
        borderColor: "#fbbf24",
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
        backgroundColor: "rgba(167,139,250,0.55)",
        borderColor: "#a78bfa",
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
            ? "#fb7185"
            : r.hallucinationReports > 0
            ? "#fbbf24"
            : "rgba(255,255,255,0.12)"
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
          <div className="admin-nav-brand">
            <div className="brand-mark">
              <img src="/logo.svg" alt="AnswerOS logo" className="brand-logo-img" />
            </div>
            <div className="admin-nav-brand-text">
              <span className="admin-nav-title">AnswerOS : Customer Support RAG</span>
              <span className="admin-nav-sub">Conversation quality, cost and knowledge-base health</span>
            </div>
          </div>

          <div className="admin-nav-actions">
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
          <div className="topbar-left-spacer"></div>

          <div className="topbar-center-group">
            <span className="status-chip">
              <span className={`status-dot ${isSimulated ? "mock" : ""}`}></span>
              <span>{isSimulated ? "simulated telemetry" : `live · ${apiHost}${fetching && cacheOwned ? " · updating…" : ""}`}</span>
            </span>
            {loadError && (
              <span style={{ color: "#fbbf24", fontSize: "12px", fontFamily: "var(--font-mono-dash)" }}>
                ⚠ {loadError}
              </span>
            )}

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
                  <span style={{ color: "#5eead4", fontWeight: "700", fontSize: "14px" }}>
                    Document Upload for RAG
                  </span>
                </div>
                <span className="kpi-badge tag green kafka-active-badge">
                  <span className="pulse-dot-mini"></span> KAFKA ACTIVE
                </span>
              </div>
              <div style={{ fontSize: "12px", color: "var(--text-dim-dash)", marginTop: "6px", lineHeight: "1.35" }}>
                Stream documents to Kafka pipeline with auto-chunking & vector embedding.
              </div>
            </div>

            <button
              type="button"
              className="btn-ingest-pulsing"
              onClick={() => navigate("/document-upload")}
              style={{ marginTop: "auto", width: "100%" }}
            >
              <div className="audio-wave-bars">
                <span className="audio-bar a1"></span>
                <span className="audio-bar a2"></span>
                <span className="audio-bar a3"></span>
                <span className="audio-bar a4"></span>
              </div>
              <UploadCloud size={14} />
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
                return <div key={i} className="bar" style={{ height: `${h}px`, background: "#5eead4" }}></div>;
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
                        backgroundColor: [ratingColor, "rgba(255,255,255,0.06)"],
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
                      fill={star <= Math.round(avgRating) ? "#fbbf24" : "rgba(255,255,255,0.12)"}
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
                return <div key={i} className="bar" style={{ height: `${h}px`, background: "#fbbf24" }}></div>;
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
                        backgroundColor: [resRateColor, "rgba(255,255,255,0.06)"],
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
                          hallucStatus === "green" ? "#4ade80" : hallucStatus === "amber" ? "#fbbf24" : "#fb7185",
                          "rgba(255,255,255,0.06)"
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
                <div className="g-count" style={{ color: hallucStatus === "green" ? "#4ade80" : "#fbbf24" }}>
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
                return <div key={i} className="bar" style={{ height: `${h}px`, background: "#60a5fa" }}></div>;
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
                  <span className="legend-dot" style={{ background: "#5eead4" }}></span>Total
                </span>
                <span>
                  <span className="legend-dot" style={{ background: "#4ade80" }}></span>Resolved
                </span>
                <span>
                  <span className="legend-dot" style={{ background: "#fb7185" }}></span>Unresolved
                </span>
              </div>
            </div>
            <div className="chart-box">
              {loading ? <MovingWheelLoader size="lg" label="Rendering traffic volume curves..." /> : <Line data={throughputData} options={{ responsive: true, maintainAspectRatio: false, scales: commonScales }} />}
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
                  <span className="legend-dot" style={{ background: "#fbbf24" }}></span>Tokens
                </span>
              </div>
            </div>
            <div className="chart-box">
              {loading ? <MovingWheelLoader size="lg" label="Plotting token consumption metrics..." /> : <Bar data={costData} options={{ responsive: true, maintainAspectRatio: false, scales: commonScales }} />}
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
              {loading ? <MovingWheelLoader size="lg" label="Calculating hallucination distribution..." /> : <Bar data={hallucData} options={{ responsive: true, maintainAspectRatio: false, scales: commonScales }} />}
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
            <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "8px", padding: "12px 14px" }}>
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>FLAGGED QUERIES</div>
              <div style={{ fontSize: "22px", fontWeight: "700", color: "#4ade80", marginTop: "4px" }}>
                {hallucTotal} <span style={{ fontSize: "12px", color: "var(--text-dim-dash)", fontWeight: "normal" }}>/ {totalQueries} queries</span>
              </div>
            </div>

            <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "8px", padding: "12px 14px" }}>
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>FAITHFULNESS SCORE</div>
              <div style={{ fontSize: "22px", fontWeight: "700", color: "#5eead4", marginTop: "4px" }}>
                {totalQueries > 0 ? (Math.max(0, (totalQueries - hallucTotal) / totalQueries) * 100).toFixed(1) : "100.0"}%
              </div>
            </div>

            <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "8px", padding: "12px 14px" }}>
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>RAG PIPELINE GROUNDING</div>
              <div style={{ fontSize: "22px", fontWeight: "700", color: "#a78bfa", marginTop: "4px" }}>
                Verified
              </div>
            </div>

            <div style={{ background: "rgba(255,255,255,0.02)", border: "1px solid rgba(255,255,255,0.06)", borderRadius: "8px", padding: "12px 14px" }}>
              <div style={{ fontSize: "11px", color: "var(--text-faint-dash)", fontFamily: "var(--font-mono-dash)" }}>KNOWLEDGE GAP ALERTS</div>
              <div style={{ fontSize: "22px", fontWeight: "700", color: "#38bdf8", marginTop: "4px" }}>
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
            <div style={{ color: "#fb7185", fontSize: "12px", margin: "8px 0" }}>✕ {reportsError}</div>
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
                  visibleReports.map((r) => {
                    const open = expandedReportId === r._id;
                    const noteValue = noteDrafts[r._id] ?? r.adminNote ?? "";
                    const busy = savingReportId === r._id;
                    return (
                      <React.Fragment key={r._id}>
                        <tr>
                          <td style={{ fontFamily: "var(--font-mono)", fontSize: "11px", color: "var(--text-dim)" }}>
                            {timeAgo(r.createdAt)}
                          </td>
                          <td>
                            {r.userName || "Customer"}
                            {r.isDemo && (
                              <span
                                style={{
                                  marginLeft: "6px",
                                  fontSize: "9.5px",
                                  padding: "1px 5px",
                                  borderRadius: "4px",
                                  border: "1px solid rgba(167,139,250,0.5)",
                                  color: "#a78bfa",
                                }}
                              >
                                DEMO
                              </span>
                            )}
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
                            <button
                              className="icon-btn"
                              onClick={() => setExpandedReportId(open ? null : r._id)}
                            >
                              {open ? "Hide" : "Review"}
                            </button>
                          </td>
                        </tr>
                        {open && (
                          <tr>
                            <td colSpan={5} style={{ background: "rgba(255,255,255,0.02)", padding: "14px 16px" }}>
                              <div style={{ display: "grid", gap: "10px", fontSize: "12.5px" }}>
                                <div>
                                  <div style={{ color: "var(--text-faint-dash)", fontSize: "10.5px" }}>CUSTOMER QUESTION</div>
                                  <div>{r.question || "—"}</div>
                                </div>
                                <div>
                                  <div style={{ color: "var(--text-faint-dash)", fontSize: "10.5px" }}>AI ANSWER REPORTED</div>
                                  <div style={{ whiteSpace: "pre-wrap" }}>{r.answer}</div>
                                </div>
                                <div>
                                  <div style={{ color: "var(--text-faint-dash)", fontSize: "10.5px" }}>WHAT THE CUSTOMER SAYS IS WRONG</div>
                                  <div style={{ whiteSpace: "pre-wrap" }}>{r.description}</div>
                                </div>
                                <div>
                                  <div style={{ color: "var(--text-faint-dash)", fontSize: "10.5px" }}>SOURCES USED</div>
                                  {(r.citations || []).length === 0
                                    ? "No documents were cited."
                                    : r.citations.map((c, i) => (
                                        <div key={i} style={{ fontFamily: "var(--font-mono)", fontSize: "11px" }}>
                                          {c.citationId} {c.docId} · {String(c.source || "").split("/").pop()}
                                        </div>
                                      ))}
                                </div>
                                <div>
                                  <div style={{ color: "var(--text-faint-dash)", fontSize: "10.5px" }}>ADMIN NOTE</div>
                                  <textarea
                                    value={noteValue}
                                    onChange={(e) => setNoteDrafts((prev) => ({ ...prev, [r._id]: e.target.value }))}
                                    rows={2}
                                    placeholder="What did you find? Which document needs fixing?"
                                    style={{
                                      width: "100%",
                                      boxSizing: "border-box",
                                      background: "rgba(255,255,255,0.04)",
                                      border: "1px solid rgba(255,255,255,0.12)",
                                      borderRadius: "6px",
                                      color: "var(--text-dash)",
                                      padding: "8px 10px",
                                      fontFamily: "inherit",
                                    }}
                                  />
                                </div>
                                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap", alignItems: "center" }}>
                                  <button
                                    className="icon-btn"
                                    disabled={busy}
                                    onClick={() => saveReport(r._id, { status: "reviewed", adminNote: noteValue })}
                                  >
                                    {busy ? "Saving…" : "Mark reviewed"}
                                  </button>
                                  <button
                                    className="icon-btn"
                                    disabled={busy}
                                    onClick={() => saveReport(r._id, { status: "dismissed", adminNote: noteValue })}
                                  >
                                    Dismiss
                                  </button>
                                  {r.status !== "open" && (
                                    <button
                                      className="icon-btn"
                                      disabled={busy}
                                      onClick={() => saveReport(r._id, { status: "open", adminNote: noteValue })}
                                    >
                                      Reopen
                                    </button>
                                  )}
                                  <button
                                    className="icon-btn"
                                    disabled={busy}
                                    onClick={() => saveReport(r._id, { adminNote: noteValue })}
                                  >
                                    Save note only
                                  </button>
                                  {r.reviewedAt && (
                                    <span style={{ color: "var(--text-faint)", fontSize: "11px" }}>
                                      {r.status} by {r.reviewedBy || "admin"} · {timeAgo(r.reviewedAt)}
                                    </span>
                                  )}
                                </div>
                              </div>
                            </td>
                          </tr>
                        )}
                      </React.Fragment>
                    );
                  })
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
                    const barColor = r.failureScore >= 20 ? "#fb7185" : r.failureScore >= 10 ? "#fbbf24" : "#4ade80";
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
    </div>
  );
}