import React, { useState, useEffect, useRef } from "react";
import { useSelector, useDispatch } from "react-redux";
import { useNavigate, useSearchParams } from "react-router-dom";
import { logout, setCredentials } from "../store/authSlice";
import { authAPI, chatAPI, conversationAPI } from "../api/api";
import usePageTitle from "../hooks/usePageTitle";
import {
  LogOut,
  Send,
  Sparkles,
  BookOpen,
  Star,
  Flag,
  X,
  User,
  Plus,
  MessageSquare,
  ArrowRight,
  ChevronRight,
  HelpCircle,
  Hash,
  Sun,
  Moon,
} from "lucide-react";
import useTheme from "../hooks/useTheme";

export default function UserHomePage() {
  const { user, token } = useSelector((state) => state.auth);
  const dispatch = useDispatch();
  const navigate = useNavigate();
  usePageTitle("Knowledge Assistant");
  const { isDark, toggle: toggleTheme } = useTheme();
  const [searchParams, setSearchParams] = useSearchParams();

  // Current active conversation from URL parameter
  const convoIdFromUrl = searchParams.get("convoId");

  // State
  const [conversationsList, setConversationsList] = useState([]);
  const [loadingConvos, setLoadingConvos] = useState(true);
  const [activeConvoId, setActiveConvoId] = useState(convoIdFromUrl || null);
  const [chatHistory, setChatHistory] = useState([]);
  const [loadingMessages, setLoadingMessages] = useState(false);
  const [inputQuery, setInputQuery] = useState("");
  const [sending, setSending] = useState(false);
  const [feedbackSuccess, setFeedbackSuccess] = useState({});
  const [feedbackPending, setFeedbackPending] = useState({});
  const [feedbackError, setFeedbackError] = useState({});
  const [hoverRating, setHoverRating] = useState({});
  const [reportedIds, setReportedIds] = useState({});
  const [reportTarget, setReportTarget] = useState(null);
  const [reportText, setReportText] = useState("");
  const [reportSubmitting, setReportSubmitting] = useState(false);
  const [reportError, setReportError] = useState("");
  const messagesEndRef = useRef(null);

  // 1. Fetch userdetails on initial page mount (Hits /auth/userdetails)
  useEffect(() => {
    async function loadUserDetails() {
      try {
        const res = await authAPI.getUserDetails();
        if (res.data?.user) {
          const storedToken = localStorage.getItem("token");
          dispatch(
            setCredentials({
              token: storedToken,
              user: res.data.user,
            })
          );
        }
      } catch (err) {
        console.error("Failed to load user details:", err);
        if (err.response?.status === 401) {
          dispatch(logout());
          navigate("/login");
        }
      }
    }
    loadUserDetails();
  }, [dispatch, navigate]);

  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [chatHistory, sending]);

  // 2. Fetch all user conversations for the sidebar
  const fetchConversations = async () => {
    try {
      setLoadingConvos(true);
      const res = await conversationAPI.getConversations();
      setConversationsList(res.data?.conversations || []);
    } catch (err) {
      console.error("Failed to fetch conversations:", err);
    } finally {
      setLoadingConvos(false);
    }
  };

  useEffect(() => {
    fetchConversations();
  }, []);

  // 3. Keep activeConvoId synced with URL search params
  useEffect(() => {
    setActiveConvoId(convoIdFromUrl || null);
    if (convoIdFromUrl) {
      loadConversationMessages(convoIdFromUrl);
    } else {
      setChatHistory([]);
    }
  }, [convoIdFromUrl]);

  // 4. Load messages for a specific conversation ID
  const loadConversationMessages = async (id) => {
    try {
      setLoadingMessages(true);
      const res = await conversationAPI.getMessages(id);
      const msgs = res.data?.messages || [];
      setFeedbackSuccess(res.data?.ratings || {});
      setReportedIds(
        Object.fromEntries((res.data?.reportedMessageIds || []).map((mid) => [mid, true]))
      );
      setChatHistory(
        msgs.map((m) => ({
          sender: m.senderType,
          content: m.content,
          citations: m.rag?.citations || [],
          rag: m.rag || {},
          messageId: m._id,
          conversationId: m.conversationId,
          timestamp: m.createdAt,
        }))
      );
    } catch (err) {
      console.error("Failed to load messages:", err);
    } finally {
      setLoadingMessages(false);
    }
  };

  // 5. Start New Chat Button Handler
  const handleStartNewChat = async () => {
    try {
      const res = await conversationAPI.startConversation();
      const newConvo = res.data?.conversation;
      if (newConvo?._id) {
        setSearchParams({ convoId: newConvo._id });
        setActiveConvoId(newConvo._id);
        setChatHistory([]);
        fetchConversations();
      }
    } catch (err) {
      console.error("Failed to start new conversation:", err);
    }
  };

  // 6. Select an existing conversation from sidebar
  const handleSelectConversation = (id) => {
    setSearchParams({ convoId: id });
  };

  const MAX_CHAT_CHARS = 200;

  // 7. Send message handler (Uses existing convoId or generates one)
  const handleSendMessage = async (e) => {
    e?.preventDefault();
    if (!inputQuery.trim() || sending) return;

    const userMessage = inputQuery.trim();
    if (userMessage.length > MAX_CHAT_CHARS) {
      return;
    }
    setInputQuery("");
    setSending(true);

    const tempChat = [
      ...chatHistory,
      { sender: "user", content: userMessage, timestamp: new Date() },
    ];
    setChatHistory(tempChat);

    try {
      const res = await chatAPI.sendMessage({
        message: userMessage,
        conversationId: activeConvoId || undefined,
      });

      const data = res.data;
      if (data.conversationId && data.conversationId !== activeConvoId) {
        setActiveConvoId(data.conversationId);
        setSearchParams({ convoId: data.conversationId });
        fetchConversations();
      }

      setChatHistory([
        ...tempChat,
        {
          sender: "ai",
          content: data.answer,
          citations: data.citations || [],
          rag: data.rag || {},
          messageId: data.messageId,
          conversationId: data.conversationId,
          timestamp: new Date(),
        },
      ]);
    } catch (err) {
      setChatHistory([
        ...tempChat,
        {
          sender: "ai",
          content: `Error: ${
            err.response?.data?.error || "Failed to communicate with RAG server."
          }`,
          isError: true,
          timestamp: new Date(),
        },
      ]);
    } finally {
      setSending(false);
    }
  };

  const handleRate = async (messageId, convoId, rating) => {
    if (feedbackPending[messageId] || feedbackSuccess[messageId]) return;
    setFeedbackPending((prev) => ({ ...prev, [messageId]: rating }));
    setFeedbackError((prev) => ({ ...prev, [messageId]: "" }));
    try {
      const res = await conversationAPI.submitFeedback({
        conversationId: convoId,
        messageId,
        rating,
      });
      const saved = res.data?.feedback?.rating || rating;
      setFeedbackSuccess((prev) => ({ ...prev, [messageId]: saved }));
    } catch (err) {
      console.error("Rating error:", err);
      setFeedbackError((prev) => ({
        ...prev,
        [messageId]: err.response?.data?.error || "Could not record rating. Try again.",
      }));
    } finally {
      setFeedbackPending((prev) => {
        const next = { ...prev };
        delete next[messageId];
        return next;
      });
    }
  };

  const openReportModal = (item) => {
    setReportTarget(item);
    setReportText("");
    setReportError("");
  };

  const closeReportModal = () => {
    if (reportSubmitting) return;
    setReportTarget(null);
  };

  const submitReport = async (e) => {
    e.preventDefault();
    const description = reportText.trim();
    if (description.length < 10) {
      setReportError("Please describe the problem in at least 10 characters.");
      return;
    }
    setReportSubmitting(true);
    setReportError("");
    try {
      await conversationAPI.submitHallucinationReport({
        conversationId: activeConvoId,
        messageId: reportTarget.messageId,
        description,
      });
      setReportedIds((prev) => ({ ...prev, [reportTarget.messageId]: true }));
      setReportTarget(null);
    } catch (err) {
      if (err.response?.status === 409) {
        setReportedIds((prev) => ({ ...prev, [reportTarget.messageId]: true }));
        setReportTarget(null);
      } else {
        setReportError(err.response?.data?.error || "Could not send the report. Try again.");
      }
    } finally {
      setReportSubmitting(false);
    }
  };

  const handleLogout = () => {
    dispatch(logout());
    navigate("/login");
  };

  return (
    <div className="user-portal-root">
      {/* Top Header */}
      <header className="navbar">
        <div className="nav-brand">
          <img src="/logo.svg" alt="AnswerOS logo" className="nav-logo-img" />
          <span className="nav-app-name">AnswerOS</span>
          <div className="nav-badge-user">USER PORTAL</div>
          <span className="brand-text">Enterprise Knowledge Assistant</span>
        </div>
        <div className="nav-profile">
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
          <div className="user-pill">
            <User size={16} />
            <span className="user-email">{user?.email || "User"}</span>
            <span className="tenant-tag">{user?.tenantId || "default"}</span>
          </div>
          <button onClick={handleLogout} className="btn-logout" title="Sign Out">
            <LogOut size={16} />
            <span>Logout</span>
          </button>
        </div>
      </header>

      {/* Portal Layout: Sidebar + Main Area */}
      <div className="portal-main-layout">
        {/* Left Sidebar: Conversations list */}
        <aside className="chat-sidebar">
          <button onClick={handleStartNewChat} className="btn-new-chat">
            <Plus size={18} />
            <span>Start New Chat</span>
          </button>

          <div className="sidebar-section-title">
            <MessageSquare size={14} />
            <span>Your Conversations ({conversationsList.length})</span>
          </div>

          <div className="conversations-scroll">
            {loadingConvos ? (
              <div className="sidebar-loading">Loading conversations...</div>
            ) : conversationsList.length === 0 ? (
              <div className="sidebar-empty">No conversations yet.</div>
            ) : (
              conversationsList.map((convo) => {
                const isActive = convo._id === activeConvoId;
                const formattedDate = new Date(convo.updatedAt || convo.createdAt).toLocaleDateString(undefined, {
                  month: "short",
                  day: "numeric",
                  hour: "2-digit",
                  minute: "2-digit",
                });

                return (
                  <div
                    key={convo._id}
                    onClick={() => handleSelectConversation(convo._id)}
                    className={`convo-list-item ${isActive ? "active" : ""}`}
                  >
                    <div className="convo-item-header">
                      <Hash size={14} className="convo-hash" />
                      <span className="convo-id-text">
                        {`convo_${convo._id.slice(-6)}`}
                      </span>
                      <span className={`convo-status ${convo.status}`}>{convo.status}</span>
                    </div>
                    <div className="convo-item-footer">
                      <span>{convo.messageCount || 0} messages</span>
                      <span>{formattedDate}</span>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </aside>

        {/* Right Main Area */}
        <main className="chat-main-area">
          {!activeConvoId ? (
            /* Welcome screen with Start Chat CTA */
            <div className="welcome-chat-hero">
              <div className="hero-icon-bubble">
                <Sparkles size={48} />
              </div>
              <h1 className="hero-title">Welcome, {user?.name || "Explorer"}!</h1>
              <p className="hero-subtitle">
                Ask questions against your organization&apos;s knowledge base. Start a new chat or continue a
                conversation from the sidebar.
              </p>
              <div className="hero-meta">
                <div className="meta-badge">Tenant: {user?.tenantId || "default"}</div>
                <div className="meta-badge">Role: {user?.role || "common"}</div>
              </div>
              <p className="hero-tenant-note">
                Your <strong>tenant ID</strong> is the knowledge partition for your account. Answers are retrieved
                only from documents indexed under{" "}
                <strong>{user?.tenantId || "default"}</strong>, so each organization stays isolated from others.
              </p>
              <button onClick={handleStartNewChat} className="btn-hero-start">
                <Plus size={20} />
                <span>Start Chat</span>
                <ArrowRight size={18} />
              </button>
            </div>
          ) : (
            /* Active Conversation View */
            <div className="active-chat-wrapper">
              <div className="chat-header-bar">
                <div className="convo-current-info">
                  <span className="active-tag">Active Conversation</span>
                  <code className="active-id">{activeConvoId}</code>
                </div>
                <button
                  onClick={handleStartNewChat}
                  className="btn-header-new"
                  title="Create new session"
                >
                  <Plus size={16} /> New Session
                </button>
              </div>

              <div className="chat-messages-scroll">
                {loadingMessages ? (
                  <div className="empty-state chat-history-loading" aria-label="Loading messages" role="status">
                    <div className="chat-thinking-loader lg" aria-hidden="true">
                      <span className="chat-thinking-ring" />
                      <span className="chat-thinking-dot" />
                      <span className="chat-thinking-dot" />
                      <span className="chat-thinking-dot" />
                    </div>
                  </div>
                ) : chatHistory.length === 0 ? (
                  <div className="empty-state">
                    <Sparkles size={36} className="empty-icon" />
                    <h3>New Conversation Ready</h3>
                    <p>Ask any question based on your tenant's indexed documents.</p>
                  </div>
                ) : (
                  chatHistory.map((item, index) => (
                    <div
                      key={index}
                      className={`chat-message ${
                        item.sender === "user" ? "user-msg" : "ai-msg"
                      }`}
                    >
                      <div className="msg-header">
                        <strong>{item.sender === "user" ? "You" : "Enterprise AI"}</strong>
                        {item.rag?.confidence && (
                          <span className="confidence-tag">
                            Confidence: {(item.rag.confidence * 100).toFixed(0)}%
                          </span>
                        )}
                      </div>
                      <div className="msg-content">{item.content}</div>

                      {/* Citations */}
                      {item.citations && item.citations.length > 0 && (
                        <div className="citations-wrapper">
                          <div className="citations-title">
                            <BookOpen size={14} /> Retrieved Sources ({item.citations.length}):
                          </div>
                          <div className="citations-list">
                            {item.citations.map((c, i) => (
                              <div key={i} className="citation-pill">
                                <span className="citation-badge">{c.citationId}</span>
                                <span className="citation-url" title={c.source}>
                                  {c.source.length > 50 ? c.source.slice(0, 50) + "..." : c.source}
                                </span>
                                <span className="citation-score">Score: {c.score}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      )}

                      {/* Feedback buttons */}
                      {item.sender === "ai" && item.messageId && (
                        <div className="feedback-bar">
                          <span className="feedback-label">Rate this answer</span>
                          <div
                            className="star-rating"
                            onMouseLeave={() => setHoverRating((prev) => ({ ...prev, [item.messageId]: 0 }))}
                          >
                            {[1, 2, 3, 4, 5].map((n) => {
                              const rated = feedbackSuccess[item.messageId] || 0;
                              const shown = hoverRating[item.messageId] || rated;
                              return (
                                <button
                                  key={n}
                                  type="button"
                                  className={`star-btn ${n <= shown ? "filled" : ""}`}
                                  disabled={!!feedbackPending[item.messageId] || !!rated}
                                  aria-label={`${n} star${n > 1 ? "s" : ""}`}
                                  onMouseEnter={() => setHoverRating((prev) => ({ ...prev, [item.messageId]: n }))}
                                  onClick={() => handleRate(item.messageId, activeConvoId, n)}
                                >
                                  <Star size={18} />
                                </button>
                              );
                            })}
                          </div>
                          {feedbackPending[item.messageId] && (
                            <span className="feedback-pending">
                              <span className="mini-spinner" /> Recording…
                            </span>
                          )}
                          {feedbackSuccess[item.messageId] && (
                            <span className="feedback-done">✓ Recorded · {feedbackSuccess[item.messageId]}/5</span>
                          )}
                          {feedbackError[item.messageId] && (
                            <span className="feedback-error">✕ {feedbackError[item.messageId]}</span>
                          )}
                          <button
                            type="button"
                            className={`btn-rate btn-report ${reportedIds[item.messageId] ? "active-report" : ""}`}
                            disabled={!!reportedIds[item.messageId]}
                            onClick={() => openReportModal(item)}
                          >
                            <Flag size={14} /> {reportedIds[item.messageId] ? "Reported" : "Report hallucination"}
                          </button>
                        </div>
                      )}
                    </div>
                  ))
                )}
                {sending && (
                  <div className="chat-message ai-msg loading-msg" aria-label="Generating answer" role="status">
                    <div className="chat-thinking-loader" aria-hidden="true">
                      <span className="chat-thinking-ring" />
                      <span className="chat-thinking-dot" />
                      <span className="chat-thinking-dot" />
                      <span className="chat-thinking-dot" />
                    </div>
                  </div>
                )}
                <div ref={messagesEndRef} />
              </div>

              {/* Chat Input */}
              <form onSubmit={handleSendMessage} className="chat-input-bar">
                <div className="chat-input-wrap">
                  <input
                    type="text"
                    placeholder="Ask a question about your documents..."
                    value={inputQuery}
                    maxLength={MAX_CHAT_CHARS}
                    onChange={(e) => setInputQuery(e.target.value.slice(0, MAX_CHAT_CHARS))}
                  />
                  <span
                    className={`chat-char-count ${inputQuery.length >= MAX_CHAT_CHARS ? "at-limit" : ""}`}
                    aria-live="polite"
                  >
                    {inputQuery.length}/{MAX_CHAT_CHARS}
                  </span>
                </div>
                <button
                  type="submit"
                  disabled={sending || !inputQuery.trim() || inputQuery.trim().length > MAX_CHAT_CHARS}
                  className="btn-send"
                >
                  <Send size={18} />
                  <span>Send</span>
                </button>
              </form>
            </div>
          )}
        </main>
      </div>

      {reportTarget && (
        <div className="report-modal-overlay" onClick={closeReportModal}>
          <form
            className="report-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={submitReport}
          >
            <div className="report-modal-head">
              <div>
                <h3>Report a hallucination</h3>
                <p>Tell us what is wrong or made up in this answer. An admin will review it.</p>
              </div>
              <button type="button" className="report-modal-close" onClick={closeReportModal} aria-label="Close">
                <X size={18} />
              </button>
            </div>

            <div className="report-modal-answer">
              <span>Answer you are reporting</span>
              <p>{reportTarget.content}</p>
            </div>

            <label className="report-modal-label" htmlFor="report-description">
              What is wrong with this answer?
            </label>
            <textarea
              id="report-description"
              value={reportText}
              onChange={(e) => setReportText(e.target.value)}
              placeholder="Example: The answer says refunds take 30 days, but our policy document says 7 days."
              rows={5}
              maxLength={2000}
              autoFocus
            />
            <div className="report-modal-count">{reportText.trim().length}/2000 (min 10)</div>

            {reportError && <div className="feedback-error">✕ {reportError}</div>}

            <div className="report-modal-actions">
              <button type="button" className="btn-rate" onClick={closeReportModal} disabled={reportSubmitting}>
                Cancel
              </button>
              <button type="submit" className="btn-send" disabled={reportSubmitting}>
                {reportSubmitting ? (
                  <>
                    <span className="mini-spinner" /> Sending…
                  </>
                ) : (
                  "Send report"
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
