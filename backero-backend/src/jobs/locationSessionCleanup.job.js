// Closes field-tracking sessions a device never properly ended (offline at
// stop-time, app killed/uninstalled before the resume-or-discard prompt ever
// ran, etc.) and purges location pings past retention. Without this, a
// session left open server-side blocks that employee from starting a new one
// forever — see services/location.service.js#startSession's 409 check — and
// EmployeeLocation rows accumulate unbounded. Both service functions existed
// already but were never wired to a scheduler; this closes that gap the same
// way attendanceCron.service.js wires the daily attendance derivation.
const cron = require('node-cron');
const Organization = require('../models/Organization');
const locationService = require('../services/location.service');
const logger = require('../utils/logger');

let schedule = null;

function initLocationSessionCleanupJob() {
  if (schedule) {
    logger.warn('[LocationCleanup] Cron job already initialized, skipping');
    return;
  }
  // Hourly — stale sessions (16h default timeout) and the retention purge
  // (90 days default) are both cheap, idempotent queries at this cadence.
  schedule = cron.schedule('0 * * * *', () => {
    runCleanup().catch((err) => logger.error(`[LocationCleanup] ${err.message}`));
  });
  logger.info('[LocationCleanup] Hourly location session timeout + retention purge scheduled');
}

async function runCleanup() {
  const organizations = await Organization.find({}).select('_id');
  let closedTotal = 0;
  let purgedTotal = 0;
  for (const org of organizations) {
    try {
      // eslint-disable-next-line no-await-in-loop
      const closed = await locationService.timeoutStaleSessions(org._id);
      // eslint-disable-next-line no-await-in-loop
      const purged = await locationService.purgeExpiredLocations(org._id);
      closedTotal += closed;
      purgedTotal += purged;
    } catch (err) {
      logger.error(`[LocationCleanup] failed for org ${org._id}: ${err.message}`);
    }
  }
  logger.info(`[LocationCleanup] Closed ${closedTotal} stale session(s), purged ${purgedTotal} expired location point(s) across ${organizations.length} org(s)`);
}

function stopLocationSessionCleanupJob() {
  if (schedule) {
    schedule.stop();
    logger.info('[LocationCleanup] Stopped');
  }
}

module.exports = { initLocationSessionCleanupJob, stopLocationSessionCleanupJob, runCleanup };
