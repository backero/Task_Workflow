const cron = require('node-cron');
const { syncAllMarketplaceSheets } = require('../services/marketplaceSheet.service');
const { alertMissingMarketplaceCaptures } = require('../services/marketplaceHealth.service');
const logger = require('../utils/logger');
let schedule = null;

function initMarketplaceSheetJob() {
  if (schedule) return;
  // Runs after seller-history archiving; rows are one per platform/business day.
  schedule = cron.schedule('35 0,4,8,12,16,20 * * *', () => syncAllMarketplaceSheets().catch((error) => logger.error('[Marketplace Sheets] Job failed:', error.message)));
  // Checked on the same 4-hour cadence as the archive/sheet sync (not just
  // once at 18:00 UTC/23:30 IST) so a session dying mid-morning gets a
  // WhatsApp alert within hours, not found out about the next day — the
  // per-day dedupe inside alertMissingMarketplaceCaptures still limits this
  // to one alert per missing platform per day regardless of how often it runs.
  cron.schedule('50 0,4,8,12,16,20 * * *', () => alertMissingMarketplaceCaptures().catch((error) => logger.error('[Marketplace Health] Alert job failed:', error.message)));
  syncAllMarketplaceSheets().catch((error) => logger.error('[Marketplace Sheets] Initial sync failed:', error.message));
  logger.info('[Marketplace Sheets] Initialized - syncs after seller history archive');
}
module.exports = { initMarketplaceSheetJob };
