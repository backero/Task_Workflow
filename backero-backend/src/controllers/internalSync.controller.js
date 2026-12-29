const { asyncHandler, sendSuccess } = require('../utils/helpers');
const { archiveAllSellerMirrors } = require('../services/sellerHistory.service');
const logger = require('../utils/logger');

// Localhost-only trigger the Python scrapers call right after a successful
// mirror sync, so a capture that lands inside a short-lived session (Snapdeal
// confirmed as short as 2-13 minutes) gets archived into today's history
// immediately instead of waiting for the 4-hourly archive cron to catch it —
// by then the session may already be dead again with nothing captured.
// Auth is a shared secret, not a user JWT: these are same-machine Python
// processes with no login of their own, same trust model as jisecure/ADMS.
exports.triggerArchive = asyncHandler(async (req, res) => {
  const secret = req.headers['x-internal-secret'];
  if (!secret || secret !== process.env.INTERNAL_SYNC_SECRET) {
    return res.status(401).json({ success: false, message: 'Invalid internal secret.' });
  }
  const results = await archiveAllSellerMirrors();
  logger.info('[Internal Sync] On-demand archive triggered', results);
  sendSuccess(res, results, 'Archived');
});
