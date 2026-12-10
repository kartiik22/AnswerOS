const mongoose = require("mongoose");
const logger = require("../config/logger");
const { connectDB } = require("../config/db");
const {
  Conversation,
  Message,
  Feedback,
  AnalyticsDaily,
  DocumentAnalytics,
  HallucinationReport,
  CommonUser,
} = require("../models");
const { recomputeDayRating } = require("../services/ratingStats");

// Get today's date in YYYY-MM-DD format
function getTodayString() {
  return new Date().toISOString().split("T")[0];
}

// Date helpers for dashboard ranges (UTC days, same as getTodayString)
function utcDay(offsetDays = 0) {
  return new Date(Date.now() - offsetDays * 86400000).toISOString().split("T")[0];
}

/**
 * ?range=7|14|30|all  (also any whole number 1-365). Default 30.
 * "7" means today plus the 6 days before it (7 calendar days).
 */
function resolveRange(rangeParam) {
  const raw = rangeParam === undefined || rangeParam === "" ? "30" : String(rangeParam).toLowerCase();
  if (raw === "all") {
    return { key: "all", days: null, from: null, to: utcDay(0) };
  }
  const days = Number(raw);
  if (!Number.isInteger(days) || days < 1 || days > 365) {
    return { error: "range must be a whole number from 1 to 365, or 'all'." };
  }
  return { key: String(days), days, from: utcDay(days - 1), to: utcDay(0) };
}

const EMPTY_DAY = {
  totalConversations: 0,
  resolvedConversations: 0,
  unresolvedConversations: 0,
  totalMessages: 0,
  totalFeedbacks: 0,
  ratingSum: 0,
  averageRating: 0,
  hallucinationReports: 0,
  totalTokens: 0,
  totalCost: 0,
};

const BUNDLE_RANGES = ["7", "14", "30", "all"];

/** One row per calendar day (zero rows for missing days), oldest first. */
function windowRows(rowsByDate, days) {
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const date = utcDay(i);
    out.push(rowsByDate.get(date) || { date, ...EMPTY_DAY });
  }
  return out;
}

function mongoDiagnostics() {
  const stateMap = { 0: "disconnected", 1: "connected", 2: "connecting", 3: "disconnecting" };
  const readyState = mongoose.connection.readyState;
  return {
    readyState,
    readyStateLabel: stateMap[readyState] || `unknown(${readyState})`,
    host: mongoose.connection.host || null,
    name: mongoose.connection.name || null,
    hasMongoUri: Boolean(process.env.MONGODB_URI),
  };
}

/** Wait for Mongo on cold starts instead of aborting while readyState=2. */
async function ensureMongoReady(endpoint) {
  const before = mongoDiagnostics();
  if (before.readyState === 1) return before;

  logger.api(`${endpoint} awaiting MongoDB…`, JSON.stringify(before));
  await connectDB();
  const after = mongoDiagnostics();
  logger.api(`${endpoint} MongoDB ready`, JSON.stringify(after));
  return after;
}

function logAnalyticsError(endpoint, req, err) {
  const mongo = mongoDiagnostics();
  const payload = {
    endpoint,
    method: req.method,
    path: req.originalUrl || req.url,
    userId: req.user?.id || null,
    role: req.user?.role || null,
    mongo,
    error: {
      name: err?.name,
      message: err?.message,
      code: err?.code,
      codeName: err?.codeName,
      errno: err?.errno,
      syscall: err?.syscall,
      stack: err?.stack,
    },
  };
  logger.error(
    "ANALYTICS",
    `${endpoint} failed`,
    JSON.stringify(payload, null, 2)
  );
  // Also print raw stack separately so Vercel log search catches it
  if (err?.stack) {
    console.error(`[ANALYTICS] ${endpoint} stack:\n${err.stack}`);
  }
  return payload;
}

function analyticsErrorResponse(endpoint, req, err) {
  const details = logAnalyticsError(endpoint, req, err);
  return {
    error: err?.message || "Internal Server Error",
    endpoint,
    name: err?.name || "Error",
    code: err?.code ?? null,
    codeName: err?.codeName ?? null,
    mongo: details.mongo,
  };
}

// POST /conversations/start - Start a new conversation
async function startConversation(req, res) {
  try {
    const userId = req.user.id;

    const conversation = await Conversation.create({
      userId,
      status: "active",
      resolutionType: null,
      messageCount: 0,
    });

    // Update daily analytics
    const date = getTodayString();
    await AnalyticsDaily.findOneAndUpdate(
      { date },
      { $inc: { totalConversations: 1 } },
      { upsert: true, new: true }
    );

    res.status(201).json({
      ok: true,
      message: "Conversation started successfully.",
      conversation,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// POST /conversations/:id/end - End a conversation (accessible by CommonUser)
async function endConversation(req, res) {
  try {
    const { id } = req.params;
    const { status = "resolved", resolutionType = "ai" } = req.body;

    if (!["resolved", "unresolved"].includes(status)) {
      return res.status(400).json({ error: "Status must be 'resolved' or 'unresolved'." });
    }

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    // Ensure the common user owns this conversation (or user is admin)
    if (req.user.role === "common" && conversation.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: "Access denied. You can only end your own conversations." });
    }

    conversation.status = status;
    conversation.resolutionType = resolutionType;
    conversation.resolvedAt = new Date();
    await conversation.save();

    // Update daily analytics counters
    const date = getTodayString();
    const incField = status === "resolved" ? { resolvedConversations: 1 } : { unresolvedConversations: 1 };
    await AnalyticsDaily.findOneAndUpdate(
      { date },
      { $inc: incField },
      { upsert: true, returnDocument: "after" }
    );

    res.json({
      ok: true,
      message: `Conversation ended and marked as ${status}.`,
      conversation,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET /conversations - List user's conversations
async function getConversations(req, res) {
  try {
    const filter = req.user.role === "admin" ? {} : { userId: req.user.id };
    const conversations = await Conversation.find(filter).sort({ updatedAt: -1 }).limit(50);
    res.json({ ok: true, conversations });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET /conversations/:id/messages - Get full message history of a conversation
async function getMessagesForConversation(req, res) {
  try {
    const { id } = req.params;

    const conversation = await Conversation.findById(id);
    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    // Permission check: common users can only view their own messages
    if (req.user.role === "common" && conversation.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: "Access denied. You can only view your own messages." });
    }

    const messages = await Message.find({ conversationId: id }).sort({ createdAt: 1 });

    const ratings = {};
    const reportedMessageIds = [];
    if (req.user.role === "common") {
      const [feedbacks, reports] = await Promise.all([
        Feedback.find({ conversationId: id, messageId: { $ne: null } }).select("messageId rating"),
        HallucinationReport.find({ conversationId: id, userId: req.user.id }).select("messageId"),
      ]);
      feedbacks.forEach((f) => {
        ratings[String(f.messageId)] = f.rating;
      });
      reports.forEach((r) => reportedMessageIds.push(String(r.messageId)));
    }

    res.json({ ok: true, conversation, messages, ratings, reportedMessageIds });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

async function bumpFailingDocuments(message, { negative, hallucination }) {
  if (!message || !message.rag || !Array.isArray(message.rag.citations)) return;
  const seen = new Set();
  for (const citation of message.rag.citations) {
    if (!citation.docId || seen.has(citation.docId)) continue;
    seen.add(citation.docId);
    await DocumentAnalytics.findOneAndUpdate(
      { docId: citation.docId },
      {
        $setOnInsert: { source: citation.source || "" },
        $inc: {
          negativeRatingsCount: negative ? 1 : 0,
          hallucinationReportsCount: hallucination ? 1 : 0,
          failureScore: negative || hallucination ? 1 : 0,
        },
        $set: { lastReportedAt: new Date() },
      },
      { upsert: true, returnDocument: "after" }
    );
  }
}

// POST /conversations/feedback - Star rating (1-5) for one AI answer
async function submitFeedback(req, res) {
  try {
    const { conversationId, messageId, rating, comment = "" } = req.body;

    if (!conversationId || !messageId || rating === undefined) {
      return res.status(400).json({ error: "conversationId, messageId and rating (1-5) are required." });
    }

    const numRating = Number(rating);
    if (!Number.isInteger(numRating) || numRating < 1 || numRating > 5) {
      return res.status(400).json({ error: "Rating must be a whole number between 1 and 5." });
    }

    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }

    if (req.user.role === "common" && conversation.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: "Access denied. You can only rate your own conversations." });
    }

    const message = await Message.findOne({ _id: messageId, conversationId, senderType: "ai" });
    if (!message) {
      return res.status(404).json({ error: "AI message not found in this conversation." });
    }

    const existing = await Feedback.findOne({ conversationId, messageId });
    if (existing) {
      return res.json({
        ok: true,
        alreadyRated: true,
        message: "This answer was already rated.",
        feedback: existing,
      });
    }

    const feedback = await Feedback.create({
      conversationId,
      messageId,
      rating: numRating,
      helpful: numRating >= 4,
      hallucination: false,
      comment,
    });

    // Daily analytics: count, sum and average are recalculated from the real ratings of
    // the day (never a blind "+1"), so they can not drift out of sync.
    await recomputeDayRating(getTodayString());

    await bumpFailingDocuments(message, { negative: numRating <= 2, hallucination: false });

    res.status(201).json({
      ok: true,
      message: "Rating submitted successfully.",
      feedback,
    });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// POST /conversations/hallucination-reports - Customer describes a wrong / made-up answer
async function createHallucinationReport(req, res) {
  try {
    const { conversationId, messageId } = req.body;
    const description = String(req.body.description || "").trim();

    if (!conversationId || !messageId) {
      return res.status(400).json({ error: "conversationId and messageId are required." });
    }
    if (description.length < 10) {
      return res.status(400).json({ error: "Please describe the problem in at least 10 characters." });
    }
    if (description.length > 2000) {
      return res.status(400).json({ error: "Description must be 2000 characters or fewer." });
    }

    const conversation = await Conversation.findById(conversationId);
    if (!conversation) {
      return res.status(404).json({ error: "Conversation not found." });
    }
    if (req.user.role === "common" && conversation.userId.toString() !== req.user.id) {
      return res.status(403).json({ error: "Access denied. You can only report your own conversations." });
    }

    const message = await Message.findOne({ _id: messageId, conversationId, senderType: "ai" });
    if (!message) {
      return res.status(404).json({ error: "AI message not found in this conversation." });
    }

    const already = await HallucinationReport.findOne({ messageId, userId: req.user.id });
    if (already) {
      return res.status(409).json({ error: "You already reported this answer.", report: already });
    }

    const previousUserMessage = await Message.findOne({
      conversationId,
      senderType: "user",
      createdAt: { $lte: message.createdAt },
    }).sort({ createdAt: -1 });

    const reporter = await CommonUser.findById(req.user.id).select("name email");

    const report = await HallucinationReport.create({
      conversationId,
      messageId,
      userId: req.user.id,
      userName: reporter?.name || "",
      userEmail: reporter?.email || "",
      description,
      question: previousUserMessage?.content || "",
      answer: message.content,
      citations: (message.rag?.citations || []).map((c) => ({
        citationId: c.citationId,
        docId: c.docId,
        source: c.source,
        score: c.score,
      })),
    });

    await AnalyticsDaily.findOneAndUpdate(
      { date: getTodayString() },
      { $inc: { hallucinationReports: 1 } },
      { upsert: true, returnDocument: "after" }
    );

    await bumpFailingDocuments(message, { negative: false, hallucination: true });

    res.status(201).json({ ok: true, message: "Report sent to the admin team.", report });
  } catch (err) {
    if (err.code === 11000) {
      return res.status(409).json({ error: "You already reported this answer." });
    }
    res.status(500).json({ error: err.message });
  }
}

// GET /conversations/hallucination-reports - Admin: list reports (optional ?status=open|reviewed|dismissed)
async function getHallucinationReports(req, res) {
  const endpoint = "GET /conversations/hallucination-reports";
  try {
    const range = resolveRange(req.query.range === undefined ? "all" : req.query.range);
    if (range.error) {
      return res.status(400).json({ error: range.error });
    }
    await ensureMongoReady(endpoint);
    const filter = {};
    if (["open", "reviewed", "dismissed"].includes(req.query.status)) {
      filter.status = req.query.status;
    }
    if (range.from) {
      filter.createdAt = { $gte: new Date(`${range.from}T00:00:00.000Z`) };
    }
    const reports = await HallucinationReport.find(filter).sort({ createdAt: -1 }).limit(200);
    res.json({ ok: true, range: range.key, reports });
  } catch (err) {
    res.status(500).json(analyticsErrorResponse(endpoint, req, err));
  }
}

// PATCH /conversations/hallucination-reports/:id - Admin: set status / note
async function updateHallucinationReport(req, res) {
  try {
    const { status, adminNote } = req.body;
    const update = {};

    if (status !== undefined) {
      if (!["open", "reviewed", "dismissed"].includes(status)) {
        return res.status(400).json({ error: "Status must be open, reviewed or dismissed." });
      }
      update.status = status;
      update.reviewedBy = status === "open" ? "" : req.user.email || req.user.id || "";
      update.reviewedAt = status === "open" ? null : new Date();
    }
    if (adminNote !== undefined) {
      update.adminNote = String(adminNote).slice(0, 2000);
    }

    const report = await HallucinationReport.findByIdAndUpdate(req.params.id, { $set: update }, { returnDocument: "after" });
    if (!report) {
      return res.status(404).json({ error: "Report not found." });
    }
    res.json({ ok: true, report });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
}

// GET /conversations/analytics/daily?range=7|14|30|all
// Returns one row per calendar day in the window (missing days are zero rows), oldest first.
async function getDailyAnalytics(req, res) {
  const endpoint = "GET /conversations/analytics/daily";
  try {
    // No ?range= -> ONE call returns every dashboard window: { "7": rows, "14": rows, "30": rows, "all": rows }
    if (req.query.range === undefined) {
      logger.api(`${endpoint} (bundle) start`, JSON.stringify({ userId: req.user?.id, mongo: mongoDiagnostics() }));
      await ensureMongoReady(endpoint);

      const all = await AnalyticsDaily.find({}).sort({ date: 1 }).limit(1000).lean();
      const byDate = new Map(all.map((row) => [row.date, row]));
      const ranges = {
        7: windowRows(byDate, 7),
        14: windowRows(byDate, 14),
        30: windowRows(byDate, 30),
        all,
      };
      logger.api(
        `${endpoint} (bundle) ok`,
        JSON.stringify({ rows: all.length, userId: req.user?.id, mongo: mongoDiagnostics() })
      );
      return res.json({ ok: true, to: utcDay(0), ranges });
    }

    const range = resolveRange(req.query.range);
    if (range.error) {
      return res.status(400).json({ error: range.error });
    }

    logger.api(
      `${endpoint} start`,
      JSON.stringify({ range: range.key, from: range.from, to: range.to, userId: req.user?.id, mongo: mongoDiagnostics() })
    );
    await ensureMongoReady(endpoint);

    const query = range.from ? { date: { $gte: range.from, $lte: range.to } } : {};
    const found = await AnalyticsDaily.find(query).sort({ date: 1 }).limit(range.days || 1000).lean();

    let analytics = found;
    if (range.days) {
      const byDate = new Map(found.map((row) => [row.date, row]));
      analytics = [];
      for (let i = range.days - 1; i >= 0; i--) {
        const date = utcDay(i);
        analytics.push(byDate.get(date) || { date, ...EMPTY_DAY });
      }
    }

    logger.api(
      `${endpoint} ok`,
      JSON.stringify({
        range: range.key,
        rows: analytics.length,
        withData: found.length,
        userId: req.user?.id,
        mongo: mongoDiagnostics(),
      })
    );
    res.json({
      ok: true,
      range: range.key,
      from: range.from || (analytics[0] && analytics[0].date) || null,
      to: range.to,
      analytics,
    });
  } catch (err) {
    res.status(500).json(analyticsErrorResponse(endpoint, req, err));
  }
}

// GET /conversations/analytics/failing-documents - Get failing documents
async function getFailingDocuments(req, res) {
  const endpoint = "GET /conversations/analytics/failing-documents";
  try {
    logger.api(`${endpoint} start`, JSON.stringify({ userId: req.user?.id, mongo: mongoDiagnostics() }));
    // No ?range= -> one call returns every window: { "7": docs, "14": docs, "30": docs, "all": docs }
    if (req.query.range === undefined) {
      await ensureMongoReady(endpoint);
      const everything = await DocumentAnalytics.find({ failureScore: { $gt: 0 } })
        .sort({ failureScore: -1 })
        .limit(500)
        .lean();
      const ranges = {};
      for (const key of BUNDLE_RANGES) {
        const r = resolveRange(key);
        const since = r.from ? new Date(`${r.from}T00:00:00.000Z`) : null;
        ranges[key] = everything
          .filter((d) => !since || (d.lastReportedAt && new Date(d.lastReportedAt) >= since))
          .slice(0, 50);
      }
      logger.api(`${endpoint} (bundle) ok`, JSON.stringify({ docs: everything.length, userId: req.user?.id }));
      return res.json({ ok: true, ranges });
    }

    const range = resolveRange(req.query.range);
    if (range.error) {
      return res.status(400).json({ error: range.error });
    }
    await ensureMongoReady(endpoint);

    const filter = { failureScore: { $gt: 0 } };
    if (range.from) {
      filter.lastReportedAt = { $gte: new Date(`${range.from}T00:00:00.000Z`) };
    }
    const failingDocs = await DocumentAnalytics.find(filter)
      .sort({ failureScore: -1 })
      .limit(50);
    logger.api(
      `${endpoint} ok`,
      JSON.stringify({ count: failingDocs.length, userId: req.user?.id, mongo: mongoDiagnostics() })
    );
    res.json({ ok: true, range: range.key, failingDocs });
  } catch (err) {
    res.status(500).json(analyticsErrorResponse(endpoint, req, err));
  }
}

module.exports = {
  startConversation,
  endConversation,
  getConversations,
  getMessagesForConversation,
  submitFeedback,
  createHallucinationReport,
  getHallucinationReports,
  updateHallucinationReport,
  getDailyAnalytics,
  getFailingDocuments,
};
