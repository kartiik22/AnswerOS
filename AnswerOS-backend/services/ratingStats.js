const { Feedback, AnalyticsDaily } = require("../models");

/**
 * Recalculates one day's rating numbers (count, sum, average) from the real Feedback
 * documents. Used instead of a blind "+1" so the average can never drift or be wrong,
 * even if earlier versions of the code updated the counter differently.
 *
 * @param {string} date  UTC day, "YYYY-MM-DD"
 * @returns {Promise<{date, totalFeedbacks, ratingSum, averageRating}|null>} null when the day has no ratings
 */
async function recomputeDayRating(date) {
  const start = new Date(`${date}T00:00:00.000Z`);
  const end = new Date(start.getTime() + 86400000);

  const [agg] = await Feedback.aggregate([
    { $match: { createdAt: { $gte: start, $lt: end }, rating: { $gte: 1, $lte: 5 } } },
    { $group: { _id: null, count: { $sum: 1 }, sum: { $sum: "$rating" } } },
  ]);
  if (!agg) return null;

  const stats = {
    totalFeedbacks: agg.count,
    ratingSum: agg.sum,
    averageRating: Number((agg.sum / agg.count).toFixed(2)),
  };
  await AnalyticsDaily.findOneAndUpdate(
    { date },
    { $set: stats },
    { upsert: true, timestamps: false }
  );
  return { date, ...stats };
}

module.exports = { recomputeDayRating };
