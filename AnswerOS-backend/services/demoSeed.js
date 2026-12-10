const crypto = require("crypto");
const {
  CommonUser,
  Conversation,
  Message,
  Feedback,
  HallucinationReport,
  AnalyticsDaily,
  DocumentAnalytics,
} = require("../models");
const { recomputeDayRating } = require("./ratingStats");

const DEMO_EMAIL_DOMAIN = "demo.answeros.local";
const PRUNE_AFTER_DAYS = 45;
const MIN_HOURS_BETWEEN_RUNS = 20;

const DEMO_CUSTOMERS = [
  { name: "Aisha Khan", email: `aisha.khan@${DEMO_EMAIL_DOMAIN}` },
  { name: "Marco Rossi", email: `marco.rossi@${DEMO_EMAIL_DOMAIN}` },
  { name: "Priya Nair", email: `priya.nair@${DEMO_EMAIL_DOMAIN}` },
  { name: "Liam Walker", email: `liam.walker@${DEMO_EMAIL_DOMAIN}` },
];

const DOCS = {
  refund: { docId: "demo_refund_policy", source: "refund-policy.pdf" },
  shipping: { docId: "demo_shipping_faq", source: "shipping-faq.pdf" },
  warranty: { docId: "demo_warranty_terms", source: "warranty-terms.pdf" },
  security: { docId: "demo_account_security", source: "account-security-guide.pdf" },
  pricing: { docId: "demo_pricing_plans", source: "pricing-plans.pdf" },
};

const GOOD_ANSWERS = [
  {
    q: "How long do refunds take to reach my account?",
    a: "Refunds are issued within 5-7 business days after we receive the returned item [1].",
    doc: "refund",
  },
  {
    q: "Can I return an item after 30 days?",
    a: "Returns are accepted within 30 days of delivery. After that, only warranty claims are possible [1].",
    doc: "refund",
  },
  {
    q: "How much is standard shipping?",
    a: "Standard shipping is free on orders over $50 and $4.99 below that amount [1].",
    doc: "shipping",
  },
  {
    q: "Do you ship internationally?",
    a: "Yes. We ship to more than 40 countries. International delivery takes 7-14 business days [1].",
    doc: "shipping",
  },
  {
    q: "What does the warranty cover?",
    a: "The warranty covers manufacturing defects for 12 months from purchase. Accidental damage is not covered [1].",
    doc: "warranty",
  },
  {
    q: "How do I reset my password?",
    a: "Use 'Forgot password' on the sign-in page. A reset link is emailed to you and expires after 30 minutes [1].",
    doc: "security",
  },
  {
    q: "Can I turn on two-factor authentication?",
    a: "Yes. Open Settings > Security and enable two-factor authentication with an authenticator app [1].",
    doc: "security",
  },
  {
    q: "What is included in the Pro plan?",
    a: "The Pro plan includes unlimited projects, priority support and 50 GB of storage [1].",
    doc: "pricing",
  },
  {
    q: "Is there a discount for annual billing?",
    a: "Annual billing saves 20% compared with paying monthly [1].",
    doc: "pricing",
  },
  {
    q: "How can I track my order?",
    a: "Use the tracking link in your shipping confirmation email, or enter your order number on the Track Order page [1].",
    doc: "shipping",
  },
];

const BAD_ANSWERS = [
  {
    q: "How long do refunds take to reach my account?",
    a: "Refunds are processed within 30 days of your request [1].",
    doc: "refund",
    complaint:
      "The refund policy PDF says refunds are issued in 5-7 business days. The answer says 30 days, which is wrong.",
  },
  {
    q: "Does the warranty cover accidental damage?",
    a: "Yes, accidental damage such as drops and spills is fully covered for 24 months [1].",
    doc: "warranty",
    complaint:
      "Our warranty terms clearly exclude accidental damage and the coverage is 12 months, not 24. The assistant made this up.",
  },
  {
    q: "Is shipping free for all orders?",
    a: "Yes, all orders ship free worldwide with no minimum spend [1].",
    doc: "shipping",
    complaint:
      "Free shipping only applies to orders over $50 and international orders are charged. This answer is incorrect.",
  },
  {
    q: "Which plan includes phone support?",
    a: "The Starter plan includes 24/7 phone support [1].",
    doc: "pricing",
    complaint:
      "Phone support is only on the Enterprise plan according to the pricing document. Starter has email support only.",
  },
  {
    q: "How do I disable two-factor authentication?",
    a: "Just email support with your password and we will turn it off for you [1].",
    doc: "security",
    complaint:
      "Support never asks for passwords by email. This advice is unsafe and does not appear in the security guide.",
  },
];

const ADMIN_NOTES = [
  "Checked the source document. The answer contradicted it. Re-indexed the file.",
  "Confirmed. Added a clearer paragraph to the document so retrieval finds it.",
  "Known gap in the knowledge base. Fix scheduled with the content team.",
];

const rand = (min, max) => Math.floor(Math.random() * (max - min + 1)) + min;
const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];
const shuffle = (arr) => [...arr].sort(() => Math.random() - 0.5);
const dayKey = (d) => d.toISOString().slice(0, 10);

function weightedRating() {
  const r = Math.random();
  if (r < 0.45) return 5;
  if (r < 0.75) return 4;
  if (r < 0.87) return 3;
  if (r < 0.95) return 2;
  return 1;
}

async function ensureDemoCustomers() {
  const users = [];
  for (const c of DEMO_CUSTOMERS) {
    let user = await CommonUser.findOne({ email: c.email });
    if (!user) {
      user = await CommonUser.create({
        name: c.name,
        email: c.email,
        password: crypto.randomBytes(16).toString("hex"),
        tenantId: "default",
      });
    }
    users.push(user);
  }
  return users;
}

async function pruneOldDemoData(now) {
  const cutoff = new Date(now.getTime() - PRUNE_AFTER_DAYS * 86400000);
  const [convos, messages, feedback, reports] = await Promise.all([
    Conversation.deleteMany({ isDemo: true, createdAt: { $lt: cutoff } }),
    Message.deleteMany({ isDemo: true, createdAt: { $lt: cutoff } }),
    Feedback.deleteMany({ isDemo: true, createdAt: { $lt: cutoff } }),
    HallucinationReport.deleteMany({ isDemo: true, createdAt: { $lt: cutoff } }),
  ]);
  return {
    conversations: convos.deletedCount,
    messages: messages.deletedCount,
    feedback: feedback.deletedCount,
    reports: reports.deletedCount,
  };
}

/**
 * Adds a few realistic conversations (with star ratings and hallucination reports)
 * spread over the last 3 days, and updates the daily analytics the admin dashboard reads.
 */
async function seedDemoData({ force = false, now = new Date() } = {}) {
  if (!force) {
    const since = new Date(now.getTime() - MIN_HOURS_BETWEEN_RUNS * 3600000);
    const recent = await Conversation.exists({ isDemo: true, createdAt: { $gte: since } });
    if (recent) {
      return { skipped: "already seeded in the last 20 hours" };
    }
  }

  const customers = await ensureDemoCustomers();

  const conversationCount = rand(5, 8);
  const badQueue = shuffle(BAD_ANSWERS).slice(0, rand(1, 2));
  const badConversationIndexes = new Set(
    shuffle([...Array(conversationCount).keys()]).slice(0, badQueue.length)
  );

  const perDay = new Map();
  const bump = (date, patch) => {
    const cur = perDay.get(date) || {
      totalConversations: 0,
      resolvedConversations: 0,
      unresolvedConversations: 0,
      totalMessages: 0,
      totalTokens: 0,
      totalCost: 0,
      totalFeedbacks: 0,
      ratingSum: 0,
      hallucinationReports: 0,
    };
    for (const [k, v] of Object.entries(patch)) cur[k] += v;
    perDay.set(date, cur);
  };
  const ratedDays = new Set(); // days that got new star ratings -> their averages are recalculated
  const docBumps = new Map();
  const bumpDoc = (key, patch) => {
    const cur = docBumps.get(key) || { negative: 0, halluc: 0 };
    cur.negative += patch.negative || 0;
    cur.halluc += patch.halluc || 0;
    docBumps.set(key, cur);
  };

  const summary = { conversations: 0, messages: 0, ratings: 0, reports: 0 };

  for (let i = 0; i < conversationCount; i++) {
    const customer = pick(customers);
    const startedAt = new Date(now.getTime() - rand(10, 72 * 60) * 60000);
    const exchanges = rand(1, 3);

    const roll = Math.random();
    const status = roll < 0.72 ? "resolved" : roll < 0.9 ? "unresolved" : "active";

    const conversation = await Conversation.create({
      isDemo: true,
      userId: customer._id,
      status,
      resolutionType: status === "active" ? null : "ai",
      messageCount: exchanges * 2,
      resolvedAt: status === "active" ? null : new Date(startedAt.getTime() + exchanges * 180000),
      createdAt: startedAt,
      updatedAt: new Date(startedAt.getTime() + exchanges * 180000),
    });
    summary.conversations += 1;
    bump(dayKey(startedAt), {
      totalConversations: 1,
      resolvedConversations: status === "resolved" ? 1 : 0,
      unresolvedConversations: status === "unresolved" ? 1 : 0,
    });

    for (let e = 0; e < exchanges; e++) {
      const askedAt = new Date(startedAt.getTime() + e * 180000);
      const answeredAt = new Date(askedAt.getTime() + rand(3, 9) * 1000);

      const useBad = e === 0 && badConversationIndexes.has(i) && badQueue.length > 0;
      const template = useBad ? badQueue.shift() : pick(GOOD_ANSWERS);
      const doc = DOCS[template.doc];

      const inputTokens = Math.ceil((template.q.length + 300) / 4);
      const outputTokens = Math.ceil(template.a.length / 4);
      const cost = Number((inputTokens * 0.0000005 + outputTokens * 0.0000015).toFixed(6));

      await Message.create({
        isDemo: true,
        conversationId: conversation._id,
        senderType: "user",
        content: template.q,
        createdAt: askedAt,
      });

      const aiMessage = await Message.create({
        isDemo: true,
        conversationId: conversation._id,
        senderType: "ai",
        content: template.a,
        rag: {
          confidence: Number((useBad ? 0.35 + Math.random() * 0.25 : 0.65 + Math.random() * 0.3).toFixed(3)),
          citations: [
            {
              citationId: "[1]",
              docId: doc.docId,
              source: doc.source,
              tenantId: "default",
              score: Number((0.6 + Math.random() * 0.35).toFixed(3)),
            },
          ],
          retrievalLatencyMs: rand(150, 900),
          inputTokens,
          outputTokens,
          cost,
        },
        createdAt: answeredAt,
      });
      summary.messages += 2;
      bump(dayKey(askedAt), { totalMessages: 2, totalTokens: inputTokens + outputTokens, totalCost: cost });

      const rated = useBad || Math.random() < 0.6;
      if (rated) {
        const rating = useBad ? rand(1, 2) : weightedRating();
        const ratedAt = new Date(answeredAt.getTime() + rand(20, 120) * 1000);
        await Feedback.create({
          isDemo: true,
          conversationId: conversation._id,
          messageId: aiMessage._id,
          rating,
          helpful: rating >= 4,
          hallucination: false,
          createdAt: ratedAt,
        });
        summary.ratings += 1;
        ratedDays.add(dayKey(ratedAt));
        if (rating <= 2) bumpDoc(doc.docId + "|" + doc.source, { negative: 1 });
      }

      if (useBad) {
        const roll2 = Math.random();
        const reportStatus = roll2 < 0.6 ? "open" : roll2 < 0.85 ? "reviewed" : "dismissed";
        const reportedAt = new Date(answeredAt.getTime() + rand(2, 10) * 60000);
        await HallucinationReport.create({
          isDemo: true,
          conversationId: conversation._id,
          messageId: aiMessage._id,
          userId: customer._id,
          userName: customer.name,
          userEmail: customer.email,
          description: template.complaint,
          question: template.q,
          answer: template.a,
          citations: [{ citationId: "[1]", docId: doc.docId, source: doc.source, score: 0.8 }],
          status: reportStatus,
          adminNote: reportStatus === "open" ? "" : pick(ADMIN_NOTES),
          reviewedBy: reportStatus === "open" ? "" : "admin@answeros.demo",
          reviewedAt: reportStatus === "open" ? null : new Date(reportedAt.getTime() + 3600000),
          createdAt: reportedAt,
          updatedAt: reportedAt,
        });
        summary.reports += 1;
        bump(dayKey(reportedAt), { hallucinationReports: 1 });
        bumpDoc(doc.docId + "|" + doc.source, { halluc: 1 });
      }
    }
  }

  for (const [date, p] of perDay.entries()) {
    await AnalyticsDaily.findOneAndUpdate(
      { date },
      { $inc: p },
      { upsert: true, returnDocument: "after" }
    );
  }

  // Count, sum and average of ratings come from the real Feedback documents of each day
  for (const date of ratedDays) {
    await recomputeDayRating(date);
  }

  for (const [key, p] of docBumps.entries()) {
    const [docId, source] = key.split("|");
    await DocumentAnalytics.findOneAndUpdate(
      { docId },
      {
        $setOnInsert: { source },
        $inc: {
          negativeRatingsCount: p.negative,
          hallucinationReportsCount: p.halluc,
          failureScore: p.negative + p.halluc,
        },
        $set: { lastReportedAt: new Date() },
      },
      { upsert: true, returnDocument: "after" }
    );
  }

  const pruned = await pruneOldDemoData(now);
  return { seeded: summary, days: [...perDay.keys()].sort(), pruned };
}

module.exports = { seedDemoData, DEMO_EMAIL_DOMAIN };
