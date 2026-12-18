const cron = require('node-cron');
const marketflowHistory = require('../services/marketflowHistory.service');
const logger = require('../utils/logger');

/**
 * Runs daily at 00:05 IST to capture the previous day's marketplace snapshots
 * into MarketflowDailySnapshot for historical tracking.
 */
async function captureMarketplaceDaily() {
  try {
    logger.info('[Cron] Starting daily marketplace snapshot capture...');
    const platforms = ['amazon', 'meesho', 'snapdeal', 'flipkart'];
    const results = {};
    for (const platform of platforms) {
      try { results[platform] = await marketflowHistory.captureIfNewDay(platform, 'overview'); }
      catch (err) { logger.error(`[Cron] Failed to capture ${platform}:`, err); results[platform] = false; }
    }
    logger.info(`[Cron] Marketplace capture complete: ${Object.values(results).filter(Boolean).length}/${platforms.length} captured`);
    return results;
  } catch (err) {
    logger.error('[Cron] Marketplace capture job failed:', err);
    throw err;
  }
}

function initCaptureMarketplaceDaily() {
  // Node cron runs with an explicit India timezone, avoiding server-UTC drift.
  const job = cron.schedule('5 0 * * *', () => captureMarketplaceDaily().catch(() => {}), {
    timezone: 'Asia/Kolkata',
  });
  // A restart must not leave today's history blank until midnight.
  captureMarketplaceDaily().catch(() => {});

  return job;
}

module.exports = initCaptureMarketplaceDaily;
module.exports.captureMarketplaceDaily = captureMarketplaceDaily;
