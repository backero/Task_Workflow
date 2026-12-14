const cron = require('node-cron');
const marketflowHistory = require('../services/marketflowHistory.service');
const logger = require('../utils/logger');

/**
 * Runs daily at 00:05 IST to capture the previous day's marketplace snapshots
 * into MarketflowDailySnapshot for historical tracking.
 */
function initCaptureMarketplaceDaily() {
  // 00:05 IST = 18:35 UTC (adjust for UTC equivalent of 00:05 IST)
  // Cron: minute hour * * * (5 past midnight)
  const job = cron.schedule('5 0 * * *', async () => {
    try {
      logger.info('[Cron] Starting daily marketplace snapshot capture...');

      const platforms = ['amazon', 'meesho', 'snapdeal', 'flipkart'];
      const results = {};

      for (const platform of platforms) {
        try {
          results[platform] = await marketflowHistory.captureIfNewDay(platform, 'overview');
        } catch (err) {
          logger.error(`[Cron] Failed to capture ${platform}:`, err);
          results[platform] = false;
        }
      }

      const captured = Object.values(results).filter(Boolean).length;
      logger.info(`[Cron] Marketplace capture complete: ${captured}/${platforms.length} captured`);
    } catch (err) {
      logger.error('[Cron] Marketplace capture job failed:', err);
    }
  });

  return job;
}

module.exports = initCaptureMarketplaceDaily;
