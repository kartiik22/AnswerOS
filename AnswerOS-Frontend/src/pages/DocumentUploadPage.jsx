import React, { useState } from "react";
import { useNavigate } from "react-router-dom";
import { useDispatch } from "react-redux";
import { logout } from "../store/authSlice";
import { documentAPI } from "../api/api";
import usePageTitle from "../hooks/usePageTitle";
import {
  UploadCloud,
  FileText,
  CheckCircle,
  AlertCircle,
  ArrowLeft,
  LogOut,
  Layers,
  Database,
  Cpu,
  Radio,
  FileCheck,
  Sun,
  Moon,
} from "lucide-react";
import useTheme from "../hooks/useTheme";

const MAX_UPLOAD_BYTES = 500 * 1024; // 500 KB
const ALLOWED_EXT = [".txt", ".docx"];

function fileExtension(name = "") {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i).toLowerCase() : "";
}

function validateUploadFile(next) {
  if (!next) return "Please choose a file.";
  const ext = fileExtension(next.name);
  if (!ALLOWED_EXT.includes(ext)) {
    return "Only .txt and .docx files are allowed.";
  }
  if (next.size > MAX_UPLOAD_BYTES) {
    return `File too large. Maximum size is ${MAX_UPLOAD_BYTES / 1024} KB.`;
  }
  return "";
}

export default function DocumentUploadPage() {
  const navigate = useNavigate();
  usePageTitle("Document Upload");
  const dispatch = useDispatch();
  const { isDark, toggle: toggleTheme } = useTheme();

  const [file, setFile] = useState(null);
  const [tenantId, setTenantId] = useState("default");
  const [uploading, setUploading] = useState(false);
  const [uploadResult, setUploadResult] = useState(null);
  const [toastMessage, setToastMessage] = useState("");
  const [uploadError, setUploadError] = useState("");
  const [isDragOver, setIsDragOver] = useState(false);

  const handleLogout = () => {
    dispatch(logout());
    navigate("/login");
  };

  const acceptFile = (next) => {
    const err = validateUploadFile(next);
    if (err) {
      setFile(null);
      setUploadError(err);
      return;
    }
    setUploadError("");
    setFile(next);
  };

  const handleFileDrop = (e) => {
    e.preventDefault();
    setIsDragOver(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      acceptFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileSelect = (e) => {
    if (e.target.files && e.target.files[0]) {
      acceptFile(e.target.files[0]);
    }
    // allow selecting the same file again after a failed attempt
    e.target.value = "";
  };

  const handleUploadSubmit = async (e) => {
    e.preventDefault();
    if (!file) return;
    const err = validateUploadFile(file);
    if (err) {
      setUploadError(err);
      return;
    }
    setUploading(true);
    setUploadResult(null);
    setUploadError("");

    const formData = new FormData();
    formData.append("doc", file);
    formData.append("file", file);
    formData.append("tenantId", tenantId || "default");

    try {
      const res = await documentAPI.uploadDocument(formData);
      setUploadResult(res.data);
      setFile(null);
      setToastMessage("Document uploaded and indexing started.");
      setTimeout(() => setToastMessage(""), 4000);
    } catch (err) {
      setUploadError(
        err.response?.data?.error || "Document upload failed. Please try again."
      );
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="admin-page-container">
      {/* Top Navbar */}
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
              className="admin-nav-tab active"
              onClick={() => navigate("/document-upload")}
              title="Upload Documents"
            >
              <UploadCloud size={15} />
              <span>Document Upload</span>
            </button>
            <button
              className="admin-nav-tab"
              onClick={() => navigate("/admin-home")}
              title="Back to Dashboard"
            >
              <Layers size={15} />
              <span>Dashboard</span>
            </button>
            <button className="admin-logout-nav-btn" onClick={handleLogout} title="Sign Out">
              <LogOut size={15} />
              <span>Logout</span>
            </button>
          </div>
        </div>
      </nav>

      {/* Main Container */}
      <main className="upload-page-content">
        <div className="upload-header-banner">
          <button className="back-btn-pill" onClick={() => navigate("/admin-home")}>
            <ArrowLeft size={14} /> Back to Dashboard
          </button>
          <div className="pipeline-status-badge">
            <span className="pulse-dot-green"></span>
            <span>INGESTION READY</span>
          </div>
        </div>

        <div className="upload-grid-layout">
          {/* Main Upload Card */}
          <div className="upload-glass-card">
            <div className="card-top-glow"></div>
            <div className="upload-card-header">
              <div className="header-icon-box">
                <UploadCloud size={24} />
              </div>
              <div>
                <h2>Knowledge Base Document Upload</h2>
                <p>
                  Add policy and support documents to your organization&apos;s knowledge base. Uploaded files are
                  stored securely, processed automatically, and made available for grounded customer answers.
                </p>
              </div>
            </div>

            <form onSubmit={handleUploadSubmit} className="upload-page-form">
              <div className="form-group-row">
                <label className="input-label-sm" htmlFor="tenant-id-input">
                  Tenant ID
                </label>
                <input
                  id="tenant-id-input"
                  type="text"
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  placeholder="default"
                  required
                  className="tenant-input-field"
                />
              </div>

              {/* Drag & Drop Zone */}
              <div
                className={`dropzone-box ${isDragOver ? "dragover" : ""} ${file ? "has-file" : ""}`}
                onDragOver={(e) => { e.preventDefault(); setIsDragOver(true); }}
                onDragLeave={() => setIsDragOver(false)}
                onDrop={handleFileDrop}
                onClick={() => document.getElementById("doc-file-input").click()}
              >
                <input
                  id="doc-file-input"
                  type="file"
                  accept=".txt,.docx,text/plain,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                  onChange={handleFileSelect}
                  style={{ display: "none" }}
                />

                {file ? (
                  <div className="dropzone-file-selected">
                    <div className="file-icon-pulse">
                      <FileCheck size={38} className="file-ready-icon" />
                    </div>
                    <div className="file-info-text">
                      <span className="file-name">{file.name}</span>
                      <span className="file-meta">
                        {(file.size / 1024).toFixed(1)} KB &#8226; Ready to upload
                      </span>
                    </div>
                    <span className="change-file-hint">Click or drop to replace</span>
                  </div>
                ) : (
                  <div className="dropzone-empty-prompt">
                    <div className="dropzone-upload-anim">
                      <UploadCloud size={40} className="floating-cloud-icon" />
                    </div>
                    <div className="dropzone-text-group">
                      <p className="drop-title">Drag &amp; drop document here, or <span className="browse-highlight">browse</span></p>
                      <p className="drop-sub">Supported formats: TXT, DOCX · Max size: 500 KB</p>
                    </div>
                  </div>
                )}
              </div>

              <div className="form-action-row">
                <button
                  type="submit"
                  disabled={uploading || !file}
                  className={`btn-trigger-pipeline ${uploading ? "active-uploading" : ""}`}
                >
                  <div className="audio-wave-bars">
                    <span className="audio-bar a1"></span>
                    <span className="audio-bar a2"></span>
                    <span className="audio-bar a3"></span>
                    <span className="audio-bar a4"></span>
                  </div>
                  <UploadCloud size={16} />
                  <span>{uploading ? "Uploading..." : "Upload & Index"}</span>
                </button>
              </div>



              {uploadError && (
                <div className="upload-alert-box error">
                  <AlertCircle size={18} />
                  <div>
                    <strong>Upload failed:</strong> {uploadError}
                  </div>
                </div>
              )}
            </form>
          </div>

          {/* Architecture & Pipeline Side Info Card */}
          <div className="pipeline-info-card">
            <h3 className="side-card-title">
              <Radio size={16} /> What happens next
            </h3>

            <div className="pipeline-steps-timeline">
              <div className="timeline-item">
                <div className="timeline-node active">1</div>
                <div className="timeline-content">
                  <h4>Secure storage</h4>
                  <p>Your document is saved safely and kept available for audit and reprocessing.</p>
                </div>
              </div>

              <div className="timeline-item">
                <div className="timeline-node active">2</div>
                <div className="timeline-content">
                  <h4>Background processing</h4>
                  <p>The file is queued for indexing against the selected tenant knowledge space.</p>
                </div>
              </div>

              <div className="timeline-item">
                <div className="timeline-node active">3</div>
                <div className="timeline-content">
                  <h4>Smart chunking</h4>
                  <p>Text is cleaned and split into overlapping sections so answers stay precise and grounded.</p>
                </div>
              </div>

              <div className="timeline-item">
                <div className="timeline-node active">4</div>
                <div className="timeline-content">
                  <h4>Searchable knowledge</h4>
                  <p>Content is indexed so the assistant only retrieves documents from that tenant&apos;s space.</p>
                </div>
              </div>
            </div>

            <div className="pipeline-stats-box">
              <div className="p-stat">
                <span className="p-num">~125</span>
                <span className="p-lbl">Tokens / Chunk</span>
              </div>
              <div className="p-stat">
                <span className="p-num">&lt; 3k</span>
                <span className="p-lbl">Top-K Context</span>
              </div>
              <div className="p-stat">
                <span className="p-num">120b</span>
                <span className="p-lbl">GPT-OSS LLM</span>
              </div>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}