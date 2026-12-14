const MarketflowSnapshot = require('../models/MarketflowSnapshot');
const MarketflowDailySnapshot = require('../models/MarketflowDailySnapshot');
const logger = require('../utils/logger');

const todayIST = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());

/**
 * Capture a daily snapshot from the current MarketflowSnapshot data.
 * Called after any marketplace sync to preserve historical records.
 */
async function captureIfNewDay(platform, endpoint = 'overview') {
  try {
    const today = todayIST();
    const snapshot = await MarketflowSnapshot.findOne({ platform, endpoint }).lean();

    if (!snapshot) {
      logger.warn(`[MarketflowHistory] No snapshot to capture for ${platform}/${endpoint}`);
      return false;
    }

    const existing = await MarketflowDailySnapshot.findOne({ platform, endpoint, date: today });
    if (existing) {
      // Already captured today; update with latest data
      await MarketflowDailySnapshot.updateOne(
        { platform, endpoint, date: today },
        { data: snapshot.data, capturedAt: new Date() }
      );
      return false;
    }

    // First capture of the day — save it
    await MarketflowDailySnapshot.create({
      platform,
      endpoint,
      date: today,
      data: snapshot.data,
    });
    logger.info(`[MarketflowHistory] Captured ${platform} snapshot for ${today}`);
    return true;
  } catch (err) {
    logger.error(`[MarketflowHistory] Capture failed for ${platform}:`, err);
    return false;
  }
}

/**
 * Get snapshots for a date range. If no end date, defaults to today.
 * Returns { [platform]: [{ date, data }] } keyed by platform.
 */
async function snapshotsByDateRange(startDate, endDate = null) {
  try {
    const end = endDate || todayIST();

    const records = await MarketflowDailySnapshot.find({
      endpoint: 'overview',
      date: { $gte: startDate, $lte: end },
    })
      .select('platform date data')
      .sort({ date: -1 })
      .lean();

    const byPlatform = {};
    for (const rec of records) {
      if (!byPlatform[rec.platform]) byPlatform[rec.platform] = [];
      byPlatform[rec.platform].push({ date: rec.date, data: rec.data });
    }

    return byPlatform;
  } catch (err) {
    logger.error('[MarketflowHistory] Range query failed:', err);
    return {};
  }
}

/**
 * Get a specific platform's data for the last N days (inclusive).
 * Returns [{ date, data }] sorted newest first.
 */
async function lastNDays(platform, days = 7) {
  try {
    const startDate = new Date();
    startDate.setDate(startDate.getDate() - (days - 1));
    const start = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(startDate);

    const records = await MarketflowDailySnapshot.find({
      platform,
      endpoint: 'overview',
      date: { $gte: start },
    })
      .select('date data')
      .sort({ date: -1 })
      .lean();

    return records;
  } catch (err) {
    logger.error(`[MarketflowHistory] Failed to fetch last ${days} days for ${platform}:`, err);
    return [];
  }
}

/**
 * Extract a specific metric (e.g., orders, revenue) from daily snapshots.
 * Metric path can be nested like "panel.orders_booked".
 */
function extractMetricTimeSeries(snapshots, metricPath) {
  const getNestedValue = (obj, path) => {
    return path.split('.').reduce((current, key) => current?.[key], obj);
  };

  return snapshots.map((s) => ({
    date: s.date,
    value: getNestedValue(s.data, metricPath) || 0,
  }));
}

module.exports = {
  captureIfNewDay,
  snapshotsByDateRange,
  lastNDays,
  extractMetricTimeSeries,
};
