const mongoose = require('mongoose');

/**
 * Full daily snapshot history per platform/endpoint. Captured once per day
 * when MarketflowSnapshot is synced. Allows querying "yesterday's orders"
 * or "last 7 days trend" across all 4 marketplaces.
 *
 * Unlike MarketflowSnapshot (one record per platform, overwrites), this
 * keeps every day's data, indexed by (platform, endpoint, date) for
 * efficient range queries.
 */
const marketflowDailySnapshotSchema = new mongoose.Schema({
  platform: { type: String, required: true, enum: ['amazon', 'meesho', 'snapdeal', 'flipkart'] },
  endpoint: { type: String, required: true, default: 'overview' },
  date: { type: String, required: true }, // YYYY-MM-DD, IST
  data: { type: mongoose.Schema.Types.Mixed, default: {} }, // Full snapshot from that day
  capturedAt: { type: Date, default: Date.now },
}, { timestamps: true });

marketflowDailySnapshotSchema.index({ platform: 1, endpoint: 1, date: 1 }, { unique: true });
marketflowDailySnapshotSchema.index({ platform: 1, date: -1 }); // For range queries
marketflowDailySnapshotSchema.index({ date: -1 }); // For cross-platform date lookups

module.exports = mongoose.model('MarketflowDailySnapshot', marketflowDailySnapshotSchema);
