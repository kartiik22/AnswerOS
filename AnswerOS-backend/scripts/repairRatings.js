/**
 * One-time repair: recalculates totalFeedbacks / ratingSum / averageRating of every day
 * that has real Feedback documents.
 *
 *   node scripts/repairRatings.js          -> dry run (only prints what would change)
 *   node scripts/repairRatings.js --apply  -> writes the fixes
 */
require("dotenv").config();
const mongoose = require("mongoose");
const { Feedback, AnalyticsDaily } = require("../models");
const { recomputeDayRating } = require("../services/ratingStats");

(async () => {
  const apply = process.argv.includes("--apply");
  await mongoose.connect(process.env.MONGO_URI || process.env.MONGODB_URI);

  const days = await Feedback.aggregate([
    { $match: { rating: { $gte: 1, $lte: 5 } } },
    {
      $group: {
        _id: { $dateToString: { format: "%Y-%m-%d", date: "$createdAt", timezone: "UTC" } },
        count: { $sum: 1 },
        sum: { $sum: "$rating" },
      },
    },
    { $sort: { _id: 1 } },
  ]);

  for (const d of days) {
    const row = await AnalyticsDaily.findOne({ date: d._id }).lean();
    const nextAvg = Number((d.sum / d.count).toFixed(2));
    const same =
      row && row.totalFeedbacks === d.count && row.ratingSum === d.sum && row.averageRating === nextAvg;
    console.log(
      `${d._id}  stored: ${row?.totalFeedbacks ?? "-"} ratings, avg ${row?.averageRating ?? "-"}` +
        `  ->  real: ${d.count} ratings, avg ${nextAvg}  ${same ? "(ok)" : apply ? "(fixed)" : "(would fix)"}`
    );
    if (apply && !same) await recomputeDayRating(d._id);
  }

  await mongoose.disconnect();
})().catch((e) => {
  console.error("repair failed:", e.message);
  process.exit(1);
});
