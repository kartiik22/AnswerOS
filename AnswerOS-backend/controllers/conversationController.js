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

// Get today's date in YYYY-MM-DD format
function getTodayString() {
  return new Date().toISOString().split("T")[0];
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

    // Daily analytics: running sum + count -> average is always calculated, never guessed
    await AnalyticsDaily.findOneAndUpdate(
      { date: getTodayString() },
      [
        {
          $set: {
            totalFeedbacks: { $add: [{ $ifNull: ["$totalFeedbacks", 0] }, 1] },
            ratingSum: { $add: [{ $ifNull: ["$ratingSum", 0] }, numRating] },
          },
        },
        {
          $set: {
            averageRating: { $round: [{ $divide: ["$ratingSum", "$totalFeedbacks"] }, 2] },
          },
        },
      ],
      { upsert: true, returnDocument: "after", updatePipeline: true, timestamps: false }
    );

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
    await ensureMongoReady(endpoint);
    const filter = {};
    if (["open", "reviewed", "dismissed"].includes(req.query.status)) {
      filter.status = req.query.status;
    }
    const reports = await HallucinationReport.find(filter).sort({ createdAt: -1 }).limit(200);
    res.json({ ok: true, reports });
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

// GET /conversations/analytics/daily - Get daily metrics (Admin or general)
async function getDailyAnalytics(req, res) {
  const endpoint = "GET /conversations/analytics/daily";
  try {
    logger.api(`${endpoint} start`, JSON.stringify({ userId: req.user?.id, mongo: mongoDiagnostics() }));
    await ensureMongoReady(endpoint);

    const analytics = await AnalyticsDaily.find().sort({ date: -1 }).limit(365);
    logger.api(
      `${endpoint} ok`,
      JSON.stringify({ count: analytics.length, userId: req.user?.id, mongo: mongoDiagnostics() })
    );
    res.json({ ok: true, analytics });
  } catch (err) {
    res.status(500).json(analyticsErrorResponse(endpoint, req, err));
  }
}

// GET /conversations/analytics/failing-documents - Get failing documents
async function getFailingDocuments(req, res) {
  const endpoint = "GET /conversations/analytics/failing-documents";
  try {
    logger.api(`${endpoint} start`, JSON.stringify({ userId: req.user?.id, mongo: mongoDiagnostics() }));
    await ensureMongoReady(endpoint);

    const failingDocs = await DocumentAnalytics.find({ failureScore: { $gt: 0 } })
      .sort({ failureScore: -1 })
      .limit(50);
    logger.api(
      `${endpoint} ok`,
      JSON.stringify({ count: failingDocs.length, userId: req.user?.id, mongo: mongoDiagnostics() })
    );
    res.json({ ok: true, failingDocs });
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
