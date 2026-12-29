const MarketplaceSellerSnapshot = require('../models/MarketplaceSellerSnapshot');
const logger = require('../utils/logger');

const MIRRORS = {
  amazon: require('../models/AmazonSellerMirror'),
  flipkart: require('../models/FlipkartSellerMirror'),
  meesho: require('../models/MeeshoSellerMirror'),
  snapdeal: require('../models/SnapdealSellerMirror'),
};

function flattenMetrics(value, prefix = '', result = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  if (typeof value.value === 'number' && Number.isFinite(value.value)) {
    if (prefix) result[prefix] = value.value;
    return result;
  }
  for (const [key, item] of Object.entries(value)) {
    flattenMetrics(item, prefix ? `${prefix}.${key}` : key, result);
  }
  return result;
}

function compactMetrics(data) {
  const metrics = flattenMetrics(data?.metrics || {});
  for (const [key, rows] of Object.entries(data || {})) {
    if (Array.isArray(rows)) metrics[`rows.${key}`] = rows.length;
  }
  for (const [key, amount] of Object.entries(data?.inventorySummary || {})) {
    if (typeof amount === 'number' && Number.isFinite(amount)) metrics[`inventory.${key}`] = amount;
  }
  return metrics;
}

function resolvedCaptureTime(data, syncedAt) {
  const now = new Date();
  const candidateMirrorTime = new Date(syncedAt || now);
  const mirrorSyncedAt = Number.isNaN(candidateMirrorTime.getTime()) || candidateMirrorTime.getTime() > now.getTime() + 5 * 60 * 1000
    ? now
    : candidateMirrorTime;
  const scrapedAt = new Date(data?.lastScrapedAt || 0);
  // A connector clock/timezone issue must never create tomorrow's business
  // date in history. Prefer the mirror receipt time when a source timestamp is
  // invalid or more than five minutes ahead of the server clock.
  if (Number.isNaN(scrapedAt.getTime()) || scrapedAt.getTime() > now.getTime() + 5 * 60 * 1000) {
    return mirrorSyncedAt;
  }
  return scrapedAt;
}

async function archiveMirror(platform, organizationId, data, syncedAt) {
  const capturedAt = resolvedCaptureTime(data, syncedAt);
  if (Number.isNaN(capturedAt.getTime()) || data?.status === 'needs_you' || data?.status?.state === 'needs_you') return false;
  const metrics = compactMetrics(data);
  if (!Object.keys(metrics).length) return false;
  const date = capturedAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await MarketplaceSellerSnapshot.updateOne(
    { organizationId, platform, date },
    { $set: { capturedAt, source: data?.source || platform, metrics, data } },
    { upsert: true },
  );
  return true;
}

/** Meesho's Business Dashboard has no "Today" filter and its default/last-selected range can be
 * any custom multi-day span (confirmed live 2026-12-28: an 8-day range whose total silently matched
 * what archiveMirror had been storing as a single day's "sales"). panel_reader.py's
 * read_yesterday_overview() now separately clicks "Yesterday" — the most recent range that's both a
 * single day and fully completed — and tags the result with the actual calendar date it covers
 * (business_overview_yesterday.for_date), which will usually be a DIFFERENT day than this mirror's
 * own capturedAt. That date's own snapshot document (which may already exist, or may not if that day
 * had no other capture) is the one these fields belong in, not today's. */
async function archiveMeeshoYesterdayOverview(organizationId, data) {
  const section = data?.metrics?.business_overview_yesterday;
  const forDate = section?.for_date?.value;
  if (!section || !/^\d{4}-\d{2}-\d{2}$/.test(String(forDate))) return false;
  const fields = {};
  for (const key of ['views', 'clicks', 'orders', 'sales']) {
    const value = Number(section[key]?.value);
    if (Number.isFinite(value)) fields[`metrics.business_overview_yesterday.${key}`] = value;
  }
  if (!Object.keys(fields).length) return false;
  await MarketplaceSellerSnapshot.updateOne(
    { organizationId, platform: 'meesho', date: forDate },
    {
      $set: fields,
      // Only used if that day has no snapshot document yet — never overwrites an existing
      // document's own capturedAt/source/metrics from its real same-day capture.
      $setOnInsert: { capturedAt: new Date(`${forDate}T12:00:00+05:30`), source: 'meesho_yesterday_overview' },
    },
    { upsert: true },
  );
  return true;
}

async function archiveAllSellerMirrors() {
  const results = {};
  for (const [platform, Mirror] of Object.entries(MIRRORS)) {
    const mirrors = await Mirror.find({}, { organizationId: 1, data: 1, syncedAt: 1 }).lean();
    let saved = 0;
    for (const mirror of mirrors) {
      try {
        if (await archiveMirror(platform, mirror.organizationId, mirror.data, mirror.syncedAt)) saved += 1;
        if (platform === 'meesho') await archiveMeeshoYesterdayOverview(mirror.organizationId, mirror.data);
      } catch (error) {
        // One org/platform's bad mirror document must not stop every other
        // platform from archiving this cycle (2026-12-27 lost ALL 4
        // platforms for the whole day from a single throw here).
        logger.error(`[Seller history] Archive failed for ${platform}/${mirror.organizationId}:`, error.message);
      }
    }
    results[platform] = { scanned: mirrors.length, saved };
  }
  return results;
}

module.exports = { archiveAllSellerMirrors, archiveMirror, resolvedCaptureTime };
