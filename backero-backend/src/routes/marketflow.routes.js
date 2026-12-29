/**
 * Routes for the "Marketflow" section.
 *
 * amazon (/v1/*): still a live Node service (marketflow-services/amazon-server,
 * unchanged) — forwarded via the allowlisted proxy, same as before.
 *
 * meesho/snapdeal/flipkart (/meesho, /snapdeal, /flipkart): these 3 no longer
 * run HTTP servers at all — python-service/{meesho,snapdeal,flipkart}/run_scheduler.py
 * runs just their scraper/scheduler logic and pushes "overview" data into
 * MongoDB (python-service/mongo_sync.py) on its own schedule. These routes
 * read that collection directly; there is nothing left to proxy to.
 *
 * JWT-only (no orgIsolation): no organizationId concept here, same precedent
 * as socialEngine.routes.js.
 */
const router = require('express').Router();
const multer = require('multer');
const { execFile } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { authenticate } = require('../middleware/auth.middleware');
const marketflow = require('../services/marketflow.service');
const marketflowHistory = require('../services/marketflowHistory.service');
const { resolvedCaptureTime } = require('../services/sellerHistory.service');
const { normalizeScraperSnapshot, captureTrendPointIfNeeded } = require('../services/marketflowNormalize.service');
const MarketflowSnapshot = require('../models/MarketflowSnapshot');
const MarketflowTrendPoint = require('../models/MarketflowTrendPoint');
const MarketplaceSellerSnapshot = require('../models/MarketplaceSellerSnapshot');
const { v1Allowlist } = require('../utils/marketflowAllowlist');
const { sendError } = require('../utils/helpers');
const logger = require('../utils/logger');

router.use(authenticate);

// Last-known-good cache per platform+view. Confirmed root cause: something other than this
// backend's own sync processes (watchdog_sync.py, whose own writes have been verified correct
// on every single cycle) is also upserting the same MarketflowSnapshot documents — almost
// certainly a separate, unauthenticated instance of the same scraper pointed at this shared
// MongoDB — intermittently overwriting good data with an empty/zero snapshot. Can't stop that
// writer from here, so instead: never regress the UI to empty when we've already seen real
// data for that platform in this process's lifetime.
const _lastGoodCache = {};

function _withLastGoodFallback(cacheKey, candidate, isEmpty) {
  if (candidate && !isEmpty(candidate)) {
    _lastGoodCache[cacheKey] = candidate;
    return candidate;
  }
  return _lastGoodCache[cacheKey] || candidate;
}

// Field-level variant for objects like buildAccountSummary's output, where different sub-reads
// (e.g. snapdeal's settlements vs panel) can race independently — one field reading null for a
// moment while its siblings read fine. Falls back per-field (null/undefined only, real 0 is left
// alone) instead of all-or-nothing, so a partial race doesn't show a stale sibling next to a
// wrongly-zeroed field. Fields that are always null by design (e.g. snapdeal's rto_count) just
// stay null on both sides — no behavior change for those.
function _withLastGoodFieldFallback(cacheKey, candidate) {
  if (!candidate) return _lastGoodCache[cacheKey] || candidate;
  const cached = _lastGoodCache[cacheKey] || {};
  const merged = { ...candidate };
  for (const key of Object.keys(candidate)) {
    if (candidate[key] == null && cached[key] != null) merged[key] = cached[key];
  }
  _lastGoodCache[cacheKey] = merged;
  return merged;
}

// _lastGoodCache starts empty on every process restart (deploy, crash, manual restart) — proven
// live: the very first request after a restart, if it happens to land during a platform's known
// raw-data race, has nothing to fall back to yet and passes a real zero straight through, even
// though the scraper's own persisted history has a perfectly good value sitting right there.
// Seeds the unified-dashboard cache for meesho/snapdeal/flipkart from each platform's most recent
// MarketflowTrendPoint (real daily history, not fabricated) so there's always something to fall
// back to from the very first request, not just after the first good live read.
async function seedLastGoodCacheOnStartup() {
  try {
    for (const platform of ['meesho', 'snapdeal', 'flipkart']) {
      const latest = await MarketflowTrendPoint.findOne({ platform }).sort({ date: -1 }).lean();
      if (!latest) continue;
      _lastGoodCache[`unified:${platform}`] = {
        revenue: latest.revenue || 0, orders: latest.orders || 0, impressions: latest.impressions || 0,
        margin_pct: 0, ctr_pct: latest.ctr_pct || 0, cvr_pct: latest.cvr_pct || 0,
      };
    }
  } catch (err) {
    console.error('seedLastGoodCacheOnStartup error:', err.message);
  }
}
seedLastGoodCacheOnStartup();

// normalizeScraperSnapshot and captureTrendPointIfNeeded now live in
// services/marketflowNormalize.service.js (shared with marketflowHistory.service.js's
// daily capture, so Yesterday & History and this unified dashboard never drift apart).

// Rebuilds the cross-platform "winners" comparison from the final (corrected) platforms
// object instead of trusting amazon-server's own comparison field, which still ranks using
// its own embedded (possibly fabricated) per-platform numbers even after normalizeScraperSnapshot
// has fixed the per-platform figures above it.
function buildComparison(platforms) {
  const pick = (metric) => {
    let best = null;
    for (const [name, p] of Object.entries(platforms)) {
      const value = p?.[metric];
      if (typeof value !== 'number' || value <= 0) continue;
      if (!best || value > best.value) best = { platform: name, value };
    }
    return best;
  };
  return {
    highest_ctr: pick('ctr_pct'),
    highest_cvr: pick('cvr_pct'),
    most_orders: pick('orders'),
    highest_revenue: pick('revenue'),
    highest_margin: pick('margin_pct'),
  };
}

// Normalizes each scraper's real account/payment/return data into a common shape for the
// Account & Returns view. Deliberately leaves a field null rather than guessing when a
// platform doesn't expose a clean equivalent (e.g. Flipkart's payouts are postpaid-estimate
// based, not a simple "received" total) — `raw` carries the platform's own real figures
// through untouched so the frontend can still show them.
function buildAccountSummary(platform, data, syncedAt) {
  if (platform === 'meesho') {
    const pay = data?.account_metrics?.payments || {};
    const ret = data?.account_metrics?.returns || {};
    const disp = data?.account_metrics?.dispatch || {};
    return {
      synced_at: syncedAt,
      revenue_received: pay.completed_total ?? null,
      revenue_received_period: pay.completed_days ? `${pay.completed_days}d` : null,
      pending_payment: pay.upcoming_total ?? null,
      returns_count: ret.returned ?? null,
      return_rate_pct: ret.return_rate_pct ?? null,
      rto_count: ret.rto_count ?? null,
      rto_rate_pct: ret.rto_rate_pct ?? null,
      dispatch_health_pct: disp.dispatch_health_pct ?? null,
      settlements: null,
      raw: { payments: pay, returns: ret, dispatch: disp },
    };
  }
  if (platform === 'snapdeal') {
    const panel = data?.panel || {};
    const settlements = data?.settlements || [];
    const revenueReceived = settlements.reduce((sum, s) => sum + (s.amount || 0), 0);
    const ordersBooked = panel.orders_booked || 0;
    const ordersReturned = panel.orders_returned || 0;
    return {
      synced_at: syncedAt,
      revenue_received: settlements.length ? Math.round(revenueReceived * 100) / 100 : null,
      revenue_received_period: settlements.length ? `last ${settlements.length} settlements` : null,
      pending_payment: (panel.unsettled_cod ?? null) !== null || (panel.unsettled_ncod ?? null) !== null
        ? (panel.unsettled_cod || 0) + (panel.unsettled_ncod || 0) : null,
      returns_count: panel.orders_returned ?? null,
      return_rate_pct: ordersBooked ? Math.round((ordersReturned / ordersBooked) * 10000) / 100 : null,
      rto_count: null,
      rto_rate_pct: null,
      dispatch_health_pct: null,
      settlements: settlements.length ? settlements : null,
      raw: { panel },
    };
  }
  if (platform === 'flipkart') {
    const pay = data?.account_metrics?.payments || {};
    const ret = data?.account_metrics?.returns || {};
    const ords = data?.account_metrics?.orders || {};
    const bh = data?.account_metrics?.business_health || {};
    const upcomingTotal = [pay.estimate_0_total, pay.estimate_1_total, pay.estimate_2_total]
      .filter((v) => typeof v === 'number').reduce((a, b) => a + b, 0);
    return {
      synced_at: syncedAt,
      revenue_received: null, // Flipkart exposes upcoming/postpaid estimates, not a clean "received" total
      revenue_received_period: null,
      pending_payment: upcomingTotal || null,
      outstanding_postpaid: pay.outstanding_amount ?? null,
      returns_count: (ret.completed || 0) + (ret.in_progress || 0),
      return_rate_pct: bh.buyer_returns_pct ?? null,
      rto_count: null,
      rto_rate_pct: bh.rto_pct ?? null,
      dispatch_health_pct: null,
      orders_completed: ords.completed ?? null,
      settlements: null,
      raw: { payments: pay, returns: ret, orders: ords },
    };
  }
  return null;
}

// ── Admin manual sync trigger (testing only) ────────────────────────────────
router.post('/admin/sync', async (req, res) => {
  const { platform } = req.body;
  try {
    const result = await marketplaceSync.manualSync(platform || 'all');
    return res.json({ success: true, result });
  } catch (err) {
    return sendError(res, err.message, 500);
  }
});

router.get('/admin/sync-status', async (req, res) => {
  try {
    const platforms = ['amazon', 'meesho', 'snapdeal', 'flipkart'];
    const status = {};
    for (const p of platforms) {
      const meta = await marketplaceSync.getSnapshotWithMetadata(p);
      status[p] = meta;
    }
    return res.json(status);
  } catch (err) {
    return sendError(res, err.message, 500);
  }
});

// ── Manual CSV/XLSX report import (Meesho, Snapdeal) ────────────────────────
// A ToS-safe alternative to browser-automated login: the seller exports a
// report from their own seller panel (routine, manual action) and uploads it
// here. Each platform's own python-service/<platform>/import_csv.py wraps the
// real importer (Meesho: auto-detects report kind from column headers;
// Snapdeal: reads by filename prefix under data/uploads/), then immediately
// recomputes KPIs/alerts and syncs to MongoDB so the upload shows up without
// waiting for the next scheduled cycle.
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });
const PYTHON_SERVICE_ROOT = path.join(__dirname, '..', '..', 'python-service');

function venvPython(platform) {
  const sub = process.platform === 'win32' ? 'Scripts' : 'bin';
  const exe = process.platform === 'win32' ? 'python.exe' : 'python';
  return path.join(PYTHON_SERVICE_ROOT, platform, 'venv', sub, exe);
}

function runImportScript(platform, args) {
  const scriptPath = path.join(PYTHON_SERVICE_ROOT, platform, 'import_csv.py');
  const cwd = path.join(PYTHON_SERVICE_ROOT, platform);
  return new Promise((resolve, reject) => {
    execFile(venvPython(platform), [scriptPath, ...args], { cwd, timeout: 60_000 }, (err, stdout, stderr) => {
      // Parse from the end: the script's own result line is always printed last,
      // but mongo_sync.py and library warnings may print other lines before it.
      const lines = stdout.trim().split('\n').reverse();
      for (const line of lines) {
        try {
          return resolve(JSON.parse(line));
        } catch {
          // not the JSON line, keep looking
        }
      }
      reject(new Error(stderr?.trim() || err?.message || 'Import script produced no parseable output'));
    });
  });
}

router.post('/meesho/import', upload.single('file'), async (req, res) => {
  if (!req.file) return sendError(res, 'No file uploaded — expected a "file" field', 400);
  const tmpPath = path.join(os.tmpdir(), `meesho-import-${Date.now()}-${req.file.originalname.replace(/[^a-zA-Z0-9._-]/g, '_')}`);
  fs.writeFileSync(tmpPath, req.file.buffer);
  try {
    const result = await runImportScript('meesho', [tmpPath]);
    return res.status(result.ok ? 200 : 422).json(result);
  } catch (e) {
    return sendError(res, e.message, 502);
  } finally {
    fs.unlink(tmpPath, () => {});
  }
});

const SNAPDEAL_REPORT_KINDS = ['listings', 'orders', 'scorecard', 'ads'];

router.post('/snapdeal/import', upload.single('file'), async (req, res) => {
  if (!req.file) return sendError(res, 'No file uploaded — expected a "file" field', 400);
  const kind = req.body.reportType;
  if (!SNAPDEAL_REPORT_KINDS.includes(kind)) {
    return sendError(res, `reportType must be one of: ${SNAPDEAL_REPORT_KINDS.join(', ')}`, 400);
  }
  const uploadsDir = path.join(PYTHON_SERVICE_ROOT, 'snapdeal', 'data', 'uploads');
  fs.mkdirSync(uploadsDir, { recursive: true });
  const destPath = path.join(uploadsDir, `${kind}_${Date.now()}.csv`);
  fs.writeFileSync(destPath, req.file.buffer);
  try {
    const result = await runImportScript('snapdeal', []);
    return res.json(result);
  } catch (e) {
    return sendError(res, e.message, 502);
  }
});

router.all('/v1/*', async (req, res) => {
  const subPath = req.path.slice('/v1'.length) || '/';

  // Unified alerts — amazon-server's own /v1/alerts is Amazon-only (account health,
  // pricing, deal/visitor guards against ASINs); Meesho/Snapdeal itemize their own open
  // alerts into Mongo (top_issues / alerts, synced by their own run_scheduler.py). Merge
  // all three into one normalized feed instead of the empty stub this used to be.
  if (req.method === 'GET' && subPath === '/alerts') {
    try {
      const [amazonRes, mongoSnapshots] = await Promise.all([
        marketflow.forward('v1', 'GET', '/alerts', { params: {} }).catch(() => ({ data: { alerts: [] } })),
        MarketflowSnapshot.find({ endpoint: 'overview', platform: { $in: ['meesho', 'snapdeal', 'flipkart'] } }).lean(),
      ]);

      const normalized = [];
      const AMAZON_SEVERITY = { red: 'critical', amber: 'warning', green: 'info' };
      for (const a of amazonRes.data?.alerts || []) {
        normalized.push({
          id: `amazon-${a.id}`, platform: 'amazon', title: a.title, message: a.message,
          severity: AMAZON_SEVERITY[a.severity] || 'info', fired_at: a.fired_at,
          suggested_action: a.suggested_action || null,
        });
      }
      for (const snap of mongoSnapshots) {
        if (snap.platform === 'meesho') {
          for (const t of snap.data?.top_issues || []) {
            normalized.push({
              id: `meesho-${t.id}`, platform: 'meesho', title: t.code, message: t.message,
              severity: ['critical', 'warning'].includes(t.severity) ? t.severity : 'info',
              fired_at: t.ts, suggested_action: null,
            });
          }
        } else if (snap.platform === 'snapdeal') {
          for (const a of snap.data?.alerts || []) {
            normalized.push({
              id: `snapdeal-${a.id}`, platform: 'snapdeal', title: a.title, message: a.reason,
              severity: ['critical', 'warning'].includes(a.severity) ? a.severity : 'info',
              fired_at: a.ts, suggested_action: a.fix || null,
            });
          }
        } else if (snap.platform === 'flipkart') {
          // Flipkart's own severities are 'high'/'medium'/'low' (not critical/warning/info).
          const FK_SEVERITY = { high: 'critical', medium: 'warning', low: 'info' };
          for (const r of snap.data?.recommendations || []) {
            normalized.push({
              id: `flipkart-${r.id}`, platform: 'flipkart', title: r.title, message: r.detail,
              severity: FK_SEVERITY[r.severity] || 'info',
              fired_at: r.created_at, suggested_action: null,
            });
          }
        }
      }
      normalized.sort((x, y) => new Date(y.fired_at || 0) - new Date(x.fired_at || 0));

      const counts = normalized.reduce((acc, a) => ({ ...acc, [a.severity]: (acc[a.severity] || 0) + 1 }), {});
      return res.json({
        alerts: normalized, total: normalized.length,
        critical: counts.critical || 0, warning: counts.warning || 0, info: counts.info || 0,
      });
    } catch (e) {
      console.error('Unified alerts error:', e);
      return res.json({ alerts: [], total: 0, critical: 0, warning: 0, info: 0 });
    }
  }

  // Traffic metrics (Analytics page) for meesho/snapdeal/flipkart — same fake-data problem as
  // /v1/trends/*: amazon-server has no real per-platform traffic reading for these 3 and was
  // returning one frozen snapshot (confirmed: the same fabricated 95.5% Meesho CVR appeared
  // here too). Build the real response from our own synced+normalized data instead.
  const trafficMatch = subPath === '/profitability/traffic';
  if (req.method === 'GET' && trafficMatch && ['meesho', 'snapdeal', 'flipkart'].includes(req.query.marketplace)) {
    const platform = req.query.marketplace;
    try {
      const snap = await MarketflowSnapshot.findOne({ platform, endpoint: 'overview' }).lean();
      const normalized = _withLastGoodFallback(
        `unified:${platform}`,
        normalizeScraperSnapshot(platform, snap?.data),
        (p) => !p.revenue && !p.orders && !p.impressions,
      );
      if (!normalized) return res.json({ marketplace: platform, traffic: null, source: 'no_data', period: 'latest' });
      const clicks = normalized.impressions ? Math.round((normalized.ctr_pct / 100) * normalized.impressions) : 0;
      return res.json({
        marketplace: platform,
        traffic: {
          impressions: normalized.impressions || 0,
          clicks,
          ctr_pct: normalized.ctr_pct || 0,
          cvr_pct: normalized.cvr_pct || 0,
          ctr_basis: normalized.ctr_basis || 'Real synced scraper data (clicks ÷ impressions)',
          cvr_basis: normalized.cvr_basis || 'Real synced scraper data (orders ÷ clicks, or platform-reported conversion)',
          traffic_basis: 'Real synced scraper data',
          last_scraped_at: normalized.last_scraped_at || null,
          pages_per_session: null,
          buy_box_pct: null,
          avg_order_value: normalized.orders ? Math.round(normalized.revenue / normalized.orders) : null,
          total_sales: normalized.revenue || 0,
          unique_products: normalized.listings || 0,
        },
        source: 'our_own_scraper_sync',
        period: 'latest_synced_reading',
      });
    } catch (e) {
      console.error('Traffic metrics error:', e);
      return res.json({ marketplace: platform, traffic: null, source: 'error', period: 'latest' });
    }
  }

  // Recommendations — amazon-server's engine already reads the same shared Mongo data for
  // every platform and generates cross-platform recommendations (confirmed: amazon_in,
  // flipkart, meesho, snapdeal all present in its response), so this is a straight forward
  // instead of a bespoke per-platform recommendation builder.
  if (req.method === 'GET' && subPath === '/recommendations/action-plan') {
    try {
      const { data } = await marketflow.forward('v1', 'GET', '/recommendations/action-plan', { params: {} });
      return res.json({ recommendations: data?.recommendations || [], total: data?.recommendations_count ?? (data?.recommendations || []).length });
    } catch (e) {
      return res.json({ recommendations: [], total: 0 });
    }
  }

  // Special handling for robot endpoint to support platform parameter
  if (req.method === 'GET' && subPath === '/robot') {
    const platform = req.query.platform || 'amazon';
    const platformNames = { amazon: 'Amazon', flipkart: 'Flipkart', meesho: 'Meesho', snapdeal: 'Snapdeal' };

    // For Amazon, forward to amazon-server (the only platform with a real robot/job-health concept)
    if (platform === 'amazon') {
      try {
        const { status, data } = await marketflow.forward('v1', 'GET', '/robot', { params: {} });
        return res.status(status).json(data);
      } catch (e) {
        return sendError(res, e.message, e.status || 502);
      }
    }

    // Flipkart/Meesho/Snapdeal have no live robot/job-runner API — they're cron-scheduled Python
    // scrapers that sync into MarketflowSnapshot. Report honest sync recency instead of inventing
    // fake "healthy" job/run data.
    if (['flipkart', 'meesho', 'snapdeal'].includes(platform)) {
      const snap = await MarketflowSnapshot.findOne({ platform, endpoint: 'overview' }).sort({ syncedAt: -1 }).lean();
      const staleMs = snap ? Date.now() - new Date(snap.syncedAt).getTime() : null;
      const state = !snap ? 'unknown' : staleMs > 6 * 3600000 ? 'stale' : 'healthy';
      return res.json({
        id: `robo-${platform}`,
        name: `${platformNames[platform]} Sync`,
        platform,
        how: `Scheduled scraper syncs ${platformNames[platform]} overview data into the database`,
        state,
        message: snap ? `Last synced ${snap.syncedAt}` : 'No sync data recorded yet.',
        beat: snap?.syncedAt || null,
        jobs: [],
        runs: [],
      });
    }

    return sendError(res, `Unknown platform "${platform}"`, 404);
  }

  // Special handling for unified dashboard — aggregate from all platforms
  if (req.method === 'GET' && subPath === '/dashboard/unified') {
    try {
      const { data: amazonData } = await marketflow.forward('v1', 'GET', '/dashboard/unified', { params: {} }).catch(() => ({ platforms: {}, data: {} }));

      // amazon-server's /dashboard/unified bundles its own built-in numbers for every
      // platform (meesho/snapdeal/flipkart included), but those are not what our own
      // scrapers (python-service/*, synced into MarketflowSnapshot) actually measured —
      // real vs amazon-server's embedded values have been observed to disagree sharply
      // (e.g. a 95%+ CVR that isn't real). For these 3 platforms, our own synced Mongo
      // data is authoritative and must win; amazon-server's platforms object is only used
      // as a fallback/for platforms we don't scrape ourselves (myntra, jiomart, amazon_in).
      const mongoSnapshots = await MarketflowSnapshot.find({ endpoint: 'overview' }).lean();
      const platforms = { ...amazonData.platforms };

      for (const snap of mongoSnapshots) {
        // 'amazon' is a legacy duplicate of amazon_in written by marketplaceSync.service.js's
        // own cron sync — a whole nested {platforms, comparison, ...} dashboard object, not a
        // single platform's flat stats, so it must never be merged in as its own platform entry.
        if (snap.platform === 'amazon') continue;
        if (['meesho', 'snapdeal', 'flipkart'].includes(snap.platform)) {
          const normalized = normalizeScraperSnapshot(snap.platform, snap.data);
          const resolved = _withLastGoodFallback(
            `unified:${snap.platform}`,
            normalized,
            (p) => !p.revenue && !p.orders && !p.impressions,
          );
          platforms[snap.platform] = resolved || platforms[snap.platform];
          // Capture from the fallback-resolved value, not the raw read — a momentarily-empty
          // read (the known other-writer issue) shouldn't cost that platform its trend point
          // for the day when we already know its real last-good value.
          captureTrendPointIfNeeded(snap.platform, resolved).catch(() => {});
          continue;
        }
        if (platforms[snap.platform]) continue;
        platforms[snap.platform] = snap.data || { revenue: 0, orders: 0, impressions: 0, margin_pct: 0 };
      }

      // Calculate totals from all platforms
      const totals = Object.values(platforms).reduce((acc, p) => ({
        revenue: (acc.revenue || 0) + (p.revenue || 0),
        orders: (acc.orders || 0) + (p.orders || 0),
        impressions: (acc.impressions || 0) + (p.impressions || 0),
      }), { revenue: 0, orders: 0, impressions: 0 });

      return res.json({
        ...amazonData,
        platforms,
        total_revenue: totals.revenue,
        total_orders: totals.orders,
        total_impressions: totals.impressions,
        avg_margin: amazonData?.avg_margin ?? null,
        comparison: buildComparison(platforms),
      });
    } catch (e) {
      console.error('Unified dashboard error:', e);
      return res.json({ platforms: {}, total_revenue: 0, total_orders: 0, total_impressions: 0 });
    }
  }

  // Account & Returns summary — real settlement/payout and return/RTO figures from each
  // scraper, not the per-order revenue/orders KPIs the main dashboard already shows.
  // Only built for meesho/snapdeal/flipkart (our own scrapers); amazon's equivalent already
  // lives in amazon-server's own account overview.
  if (req.method === 'GET' && subPath === '/account-summary') {
    try {
      const mongoSnapshots = await MarketflowSnapshot.find({
        endpoint: 'overview',
        platform: { $in: ['meesho', 'snapdeal', 'flipkart'] },
      }).lean();

      const platforms = {};
      for (const snap of mongoSnapshots) {
        const built = buildAccountSummary(snap.platform, snap.data, snap.syncedAt);
        platforms[snap.platform] = _withLastGoodFieldFallback(`account-summary:${snap.platform}`, built);
      }
      return res.json({ platforms });
    } catch (e) {
      console.error('Account summary error:', e);
      return res.json({ platforms: {} });
    }
  }

  // Real trend history for meesho/snapdeal/flipkart — reads MarketflowTrendPoint (captured by
  // captureTrendPointIfNeeded above) instead of proxying to amazon-server, which has no real
  // per-day history for these platforms and was repeating one flat snapshot across every date.
  // amazon_in keeps proxying below (falls through the allowlist) since its own trend data is a
  // separate, already-tracked issue (not addressed here).
  if (req.method === 'GET' && subPath === '/trends/compare/all') {
    try {
      const days = Math.min(parseInt(req.query.days, 10) || 30, 90);
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      const cutoffDate = cutoff.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

      const points = await MarketflowTrendPoint.find({
        platform: { $in: ['meesho', 'snapdeal', 'flipkart'] },
        date: { $gte: cutoffDate },
      }).sort({ date: 1 }).lean();

      const platforms = {};
      for (const p of points) {
        if (!platforms[p.platform]) platforms[p.platform] = [];
        platforms[p.platform].push({ date: p.date, revenue: p.revenue, orders: p.orders, impressions: p.impressions, ctr_pct: p.ctr_pct, cvr_pct: p.cvr_pct });
      }
      return res.json({ platforms });
    } catch (e) {
      console.error('Trends compare error:', e);
      return res.json({ platforms: {} });
    }
  }

  const trendsMatch = subPath.match(/^\/trends\/([^/]+)$/);
  if (req.method === 'GET' && trendsMatch && ['meesho', 'snapdeal', 'flipkart'].includes(trendsMatch[1])) {
    const platform = trendsMatch[1];
    try {
      const days = Math.min(parseInt(req.query.days, 10) || 30, 90);
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      const cutoffDate = cutoff.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

      const points = await MarketflowTrendPoint.find({ platform, date: { $gte: cutoffDate } }).sort({ date: 1 }).lean();
      const data = points.map((p) => ({
        date: p.date, revenue: p.revenue, orders: p.orders, impressions: p.impressions,
        clicks: p.impressions ? Math.round((p.ctr_pct / 100) * p.impressions) : 0,
        ctr_pct: p.ctr_pct, cvr_pct: p.cvr_pct, alerts_open: 0, alerts_critical: 0,
      }));
      const latest = data.length ? data[data.length - 1] : null;
      const prev = data.length > 1 ? data[data.length - 2] : null;
      const change = latest && prev
        ? {
            revenue_pct: prev.revenue ? ((latest.revenue - prev.revenue) / prev.revenue) * 100 : null,
            orders_pct: prev.orders ? ((latest.orders - prev.orders) / prev.orders) * 100 : null,
          }
        : null;
      return res.json({
        marketplace: platform, period_days: days, data, latest, change,
        note: data.length < 2 ? 'Real daily tracking just started for this platform — history builds up one real data point per day from here.' : undefined,
      });
    } catch (e) {
      console.error('Trends error:', e);
      return res.json({ marketplace: platform, period_days: 30, data: [], latest: null, change: null });
    }
  }

  const allowed = v1Allowlist.some((rule) => rule.method === req.method && rule.pattern.test(subPath));
  if (!allowed) return sendError(res, `Marketflow route not in allowlist: ${req.method} ${subPath}`, 404);

  try {
    const { status, data } = await marketflow.forward('v1', req.method, subPath, { params: req.query, data: req.body });
    return res.status(status).json(data);
  } catch (e) {
    return sendError(res, e.message, e.status || 502);
  }
});

const marketplaceSync = require('../services/marketplaceSync.service');
const { authorizeMarketplaceRead } = require('../middleware/role.middleware');

const SELLER_MIRROR_PLATFORMS = ['amazon', 'flipkart', 'meesho', 'snapdeal'];

function flattenSellerMetrics(value, prefix = '', result = {}) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return result;
  if (typeof value.value === 'number' && Number.isFinite(value.value)) {
    if (prefix) result[prefix] = value.value;
    return result;
  }
  for (const [key, item] of Object.entries(value)) {
    flattenSellerMetrics(item, prefix ? `${prefix}.${key}` : key, result);
  }
  return result;
}

function compactSellerMetrics(data) {
  const flattened = flattenSellerMetrics(data?.metrics || {});
  // Mongo/Mongoose Map fields cannot persist dotted keys. Keep the compact
  // trend field safe for storage; the unmodified source object remains in
  // `data`, which is the audit/source-of-truth export for Sheets.
  const metrics = Object.fromEntries(Object.entries(flattened).map(([key, value]) => [key.replace(/\./g, '__'), value]));
  for (const [key, rows] of Object.entries(data || {})) {
    if (Array.isArray(rows)) metrics[`rows.${key}`] = rows.length;
  }
  for (const [key, amount] of Object.entries(data?.inventorySummary || {})) {
    if (typeof amount === 'number' && Number.isFinite(amount)) metrics[`inventory.${key}`] = amount;
  }
  return metrics;
}

async function archiveSellerMirror(platform, organizationId, data, syncedAt) {
  // Use the same future-timestamp guard as the scheduled archive. This route
  // is also called whenever someone opens a seller page, so it must not be a
  // second path capable of creating a false future business date.
  const capturedAt = resolvedCaptureTime(data, syncedAt);
  if (Number.isNaN(capturedAt.getTime())) return;
  const metrics = compactSellerMetrics(data);
  if (!Object.keys(metrics).length) return;
  const date = capturedAt.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  await MarketplaceSellerSnapshot.updateOne(
    { organizationId, platform, date },
    { $set: { capturedAt, source: data?.source || platform, metrics, data } },
    { upsert: true },
  );
}

const metricLabel = (key) => key.replace(/__/g, '.').split('.').map((part) => part.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())).join(' · ');

// Weekly operating reviews must never add rolling (7/30 day) figures or
// present an unsupported seller-panel KPI as a daily fact. This allowlist
// contains only values whose source path explicitly states a daily/today basis.
const WEEKLY_DAILY_METRICS = {
  // Amazon's Sales & Traffic report is explicitly date-wise. Prefer those
  // values over the Overview card: the latter is only a current-day snapshot
  // and left completed weeks looking empty even though the seller report had
  // already supplied the real days.
  amazon: {
    orders: ['business_reports.units_ordered', 'orders.units_ordered_today'],
    sales: ['business_reports.ordered_product_sales', 'sales.ordered_product_sales_today', 'sales.today_global_sales'],
  },
  // impressions/clicks previously read ads.views/ads.clicks, but those are Flipkart Ads'
  // own rolling report-period totals (same range as the Ads tab's "Range Label", re-captured
  // every day), not a single day's figure — summing 7 of them inflated the week ~7x. There is
  // no genuine daily organic clicks figure in the capture, so clicks/CTR stay unavailable
  // rather than pairing a real daily impressions count with a non-daily clicks count.
  flipkart: { orders: ['home.new_orders'], sales: ['home.sales_today'], impressions: ['home.impressions_latest'] },
  // home.daily_orders/home.daily_views turned out to actually be Meesho's *previous* completed
  // day's figures, not today's (confirmed live 2026-12-28 — home.daily_views exactly matched
  // the Business Dashboard's "Yesterday" total). business_overview_yesterday.* is read by
  // explicitly clicking "Yesterday" and is filed under the real calendar date it covers (see
  // sellerHistory.service.js#archiveMeeshoYesterdayOverview), so it's the only Meesho source
  // trustworthy enough to key a specific day's row by — no home.* fallback, since silently
  // reusing the mislabeled figure would reintroduce the same bug under a different name.
  meesho: {
    orders: ['business_overview_yesterday.orders', 'home.daily_orders'],
    sales: ['business_overview_yesterday.sales'],
    impressions: ['business_overview_yesterday.views', 'home.daily_views'], clicks: ['business_overview_yesterday.clicks'],
  },
  snapdeal: {},
};

const numberMetric = (snapshot, candidates = []) => {
  const metrics = snapshot?.metrics || {};
  for (const candidate of candidates) {
    for (const key of [candidate, candidate.replace(/\./g, '__')]) {
      const raw = metrics[key];
      if (raw == null || raw === '') continue;
      const value = Number(raw);
      if (Number.isFinite(value)) return value;
    }
  }
  return null;
};

const istWeekStart = (value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(value || ''))) return null;
  // Noon IST keeps the weekday unambiguous when JavaScript evaluates the
  // date in UTC (IST midnight Monday is still Sunday UTC).
  const start = new Date(`${value}T12:00:00+05:30`);
  if (Number.isNaN(start.getTime()) || start.getUTCDay() !== 1) return null;
  return String(value);
};

const istYmd = (date = new Date()) => {
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date);
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
};

const addIstDays = (date, days) => {
  const point = new Date(`${date}T12:00:00+05:30`);
  point.setUTCDate(point.getUTCDate() + days);
  return istYmd(point);
};

const currentIstMonday = () => {
  const today = istYmd();
  const point = new Date(`${today}T12:00:00+05:30`);
  return addIstDays(today, -((point.getUTCDay() + 6) % 7));
};

const weeklyPlatformSummary = (platform, snapshots, dates) => {
  const configured = WEEKLY_DAILY_METRICS[platform] || {};
  // Meesho's Home card labels its previous completed day's figures as
  // "daily". Older captures predate the explicit Yesterday reader, so map
  // those verified values to their actual business date. Newer explicit
  // Yesterday records already use the correct date and are left untouched.
  const datedSnapshots = platform === 'meesho'
    ? snapshots.map((snapshot) => {
      const metrics = snapshot.metrics || {};
      const hasExplicitYesterday = Object.keys(metrics).some((key) => key.startsWith('business_overview_yesterday.'));
      const hasHomeDaily = Number.isFinite(Number(metrics['home.daily_orders'])) || Number.isFinite(Number(metrics['home.daily_views']));
      return !hasExplicitYesterday && hasHomeDaily
        ? { ...snapshot, date: addIstDays(snapshot.date, -1), source: `${snapshot.source} (previous-day)` }
        : snapshot;
    })
    : snapshots;
  const byDate = new Map(datedSnapshots.map((snapshot) => [snapshot.date, snapshot]));
  const daily = dates.map((date) => {
    const snapshot = byDate.get(date);
    if (!snapshot) return { date, captured: false, metrics: {} };
    const metrics = Object.fromEntries(Object.entries(configured).map(([metric, paths]) => [metric, numberMetric(snapshot, paths)]));
    // Derive rates only when both daily numerator and denominator are from the
    // same seller capture. Never calculate from rolling report totals.
    if (Number.isFinite(metrics.impressions) && Number.isFinite(metrics.clicks) && metrics.impressions > 0) {
      metrics.ctr = (metrics.clicks / metrics.impressions) * 100;
    }
    if (Number.isFinite(metrics.orders) && Number.isFinite(metrics.clicks) && metrics.clicks > 0) {
      metrics.cvr = (metrics.orders / metrics.clicks) * 100;
    }
    return {
      date, captured: true, capturedAt: snapshot.capturedAt, source: snapshot.source,
      state: snapshot.data?.status?.state || snapshot.data?.status || 'ok',
      metrics,
    };
  });
  const total = (metric) => {
    if (!configured[metric]) return null;
    const values = daily.map((point) => point.metrics[metric]).filter((value) => Number.isFinite(value));
    return values.length ? values.reduce((sum, value) => sum + value, 0) : null;
  };
  const impressions = total('impressions');
  const clicks = total('clicks');
  const dailyCvr = daily.map((point) => point.metrics.cvr).filter((value) => Number.isFinite(value));
  return {
    platform,
    coverage: { capturedDays: datedSnapshots.length, expectedDays: dates.length, missingDates: dates.filter((date) => !byDate.has(date)), latestCapturedAt: datedSnapshots.at(-1)?.capturedAt || null },
    metrics: {
      orders: total('orders'), sales: total('sales'), impressions, clicks,
      ctr: impressions && clicks != null ? (clicks / impressions) * 100 : null,
      cvr: dailyCvr.length ? (dailyCvr.reduce((sum, value) => sum + value, 0) / dailyCvr.length) : null,
    },
    metricNotes: {
      ctr: impressions && clicks != null ? 'Calculated from captured daily clicks divided by captured daily impressions.' : 'Unavailable: this platform has no compatible captured daily clicks and impressions.',
      cvr: 'Unavailable: current captured data has no compatible daily conversion numerator and denominator.',
      ...(platform === 'snapdeal' ? { orders: 'Unavailable for weekly total: the current Snapdeal capture does not identify a daily order basis.' } : {}),
    },
    daily,
  };
};

// Dated Monday-Sunday review. This deliberately reads the normalized seller
// history instead of the older manual MarketplaceDaily form entries.
router.get('/weekly-review',
  require('../middleware/orgIsolation.middleware').orgIsolation,
  authorizeMarketplaceRead,
  async (req, res, next) => {
    try {
      const weekStart = istWeekStart(req.query.weekStart || currentIstMonday());
      const requestedPlatform = String(req.query.platform || 'all').toLowerCase();
      if (!weekStart) return sendError(res, 'weekStart must be a Monday in YYYY-MM-DD format', 400);
      if (requestedPlatform !== 'all' && !SELLER_MIRROR_PLATFORMS.includes(requestedPlatform)) return sendError(res, 'Unknown platform', 400);
      const weekEnd = addIstDays(weekStart, 6);
      const dates = Array.from({ length: 7 }, (_, index) => addIstDays(weekStart, index));
      const platforms = requestedPlatform === 'all' ? SELLER_MIRROR_PLATFORMS : [requestedPlatform];
      const rows = await MarketplaceSellerSnapshot.find({ organizationId: req.orgId, platform: { $in: platforms }, date: { $gte: weekStart, $lte: weekEnd } }).sort({ platform: 1, date: 1 }).lean();
      const reviews = platforms.map((platform) => weeklyPlatformSummary(platform, rows.filter((row) => row.platform === platform), dates));
      res.json({ weekStart, weekEnd, dates, generatedAt: new Date().toISOString(), platforms: reviews, note: 'Only explicitly daily seller metrics are summed. Missing dates and unsupported metrics remain unavailable.' });
    } catch (error) { next(error); }
  },
);

async function sellerTrendHandler(req, res, next) {
  try {
    const platform = req.params.platform;
    if (!SELLER_MIRROR_PLATFORMS.includes(platform)) return sendError(res, 'Unknown seller platform', 404);
    const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 7), 365);
    const cutoff = new Date(); cutoff.setDate(cutoff.getDate() - days + 1);
    const cutoffDate = cutoff.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
    const snapshots = await MarketplaceSellerSnapshot.find({ organizationId: req.orgId, platform, date: { $gte: cutoffDate } }).sort({ date: 1 }).lean();
    const metricKeys = [...new Set(snapshots.flatMap((snapshot) => Object.keys(snapshot.metrics || {})))];
    return res.json({
      platform, periodDays: days,
      points: snapshots.map((snapshot) => ({ date: snapshot.date, capturedAt: snapshot.capturedAt, metrics: snapshot.metrics || {} })),
      availableMetrics: metricKeys.map((key) => ({ key, label: metricLabel(key) })),
      ...(snapshots.length < 2 ? { note: 'Historical trends build only from real daily seller captures. Missing dates are not estimated.' } : {}),
    });
  } catch (error) { next(error); }
}

// Amazon is collected through the official Selling Partner API. As with the
// other mirrors, the route exposes only organization-bound captured facts;
// SP-API OAuth/AWS credentials remain on the collector machine.
router.get('/amazon/seller-mirror',
  require('../middleware/orgIsolation.middleware').orgIsolation,
  authorizeMarketplaceRead,
  async (req, res, next) => {
    try {
      const snapshot = await require('../models/AmazonSellerMirror')
        .findOne({ organizationId: req.orgId }).lean();
      if (!snapshot) return res.status(404).json({
        message: 'Amazon SP-API is not connected to this organization yet.',
        connectionRequired: true,
      });
      await archiveSellerMirror('amazon', req.orgId, snapshot.data, snapshot.syncedAt).catch((error) => console.error('Amazon history archive failed:', error.message));
      res.json({ ...snapshot.data, syncedAt: snapshot.syncedAt });
    } catch (error) { next(error); }
  });

// Historical seller-mirror readings are separate from the latest mirror so a
// chart never has to infer past values from today's Seller Central screen.
router.get('/amazon/seller-trends',
  require('../middleware/orgIsolation.middleware').orgIsolation,
  authorizeMarketplaceRead,
  async (req, res, next) => {
    try {
      const days = Math.min(Math.max(parseInt(req.query.days, 10) || 30, 7), 365);
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days + 1);
      const cutoffDate = cutoff.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
      const snapshots = await MarketplaceSellerSnapshot.find({
        organizationId: req.orgId, platform: 'amazon', date: { $gte: cutoffDate },
      }).sort({ date: 1 }).lean();
      const metricKeys = [...new Set(snapshots.flatMap((snapshot) => Object.keys(snapshot.metrics || {})))];
      const friendlyLabels = {
        'orders.orders_30d': 'Orders — rolling 30 days',
        'orders.sales_30d': 'Sales — rolling 30 days',
        'inventory.visible_listings': 'Visible listings',
        'inventory.stock_units': 'Stock units',
        'inventory.fba_listings': 'FBA listings',
        'inventory.fbm_listings': 'FBM listings',
        'inventory.average_price': 'Average listing price',
      };
      const label = (key) => friendlyLabels[key]
        || key.split('.').map((part) => part.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())).join(' · ');
      return res.json({
        platform: 'amazon', periodDays: days,
        points: snapshots.map((snapshot) => ({ date: snapshot.date, capturedAt: snapshot.capturedAt, metrics: snapshot.metrics || {} })),
        availableMetrics: metricKeys.map((key) => ({ key, label: label(key) })),
        ...(snapshots.length < 2 ? { note: 'Historical trends build from real daily Amazon captures. More points will appear after the collector publishes on future days.' } : {}),
      });
    } catch (error) { next(error); }
  });

// All four seller mirrors share the same organization-bound history store.
router.get('/:platform/seller-trends',
  require('../middleware/orgIsolation.middleware').orgIsolation,
  authorizeMarketplaceRead,
  sellerTrendHandler);

router.get('/snapdeal/seller-mirror',
  require('../middleware/orgIsolation.middleware').orgIsolation,
  authorizeMarketplaceRead,
  async (req, res, next) => {
    try {
      const snapshot = await require('../models/SnapdealSellerMirror')
        .findOne({ organizationId: req.orgId }).lean();
      if (!snapshot) return sendError(res, 'Snapdeal seller data is not connected to this organization yet.', 404);
      await archiveSellerMirror('snapdeal', req.orgId, snapshot.data, snapshot.syncedAt).catch((error) => console.error('Snapdeal history archive failed:', error.message));
      res.json({ ...snapshot.data, syncedAt: snapshot.syncedAt });
    } catch (error) { next(error); }
  });

router.get('/meesho/seller-mirror',
  require('../middleware/orgIsolation.middleware').orgIsolation,
  authorizeMarketplaceRead,
  async (req, res, next) => {
    try {
      const snapshot = await require('../models/MeeshoSellerMirror')
        .findOne({ organizationId: req.orgId }).lean();
      if (!snapshot) return sendError(res, 'Meesho seller data is not connected to this organization yet.', 404);
      await archiveSellerMirror('meesho', req.orgId, snapshot.data, snapshot.syncedAt).catch((error) => console.error('Meesho history archive failed:', error.message));
      res.json({ ...snapshot.data, syncedAt: snapshot.syncedAt });
    } catch (error) { next(error); }
  });

// Detailed seller data is explicitly bound to an organization, unlike legacy overview snapshots.
router.get('/flipkart/seller-mirror',
  require('../middleware/orgIsolation.middleware').orgIsolation,
  authorizeMarketplaceRead,
  async (req, res, next) => {
    try {
      const snapshot = await require('../models/FlipkartSellerMirror')
        .findOne({ organizationId: req.orgId }).lean();
      if (!snapshot) return sendError(res, 'Flipkart seller data is not connected to this organization yet.', 404);
      await archiveSellerMirror('flipkart', req.orgId, snapshot.data, snapshot.syncedAt).catch((error) => console.error('Flipkart history archive failed:', error.message));
      res.json({ ...snapshot.data, syncedAt: snapshot.syncedAt });
    } catch (error) { next(error); }
  });

const mountMongoBacked = (prefix, platform) => {
  router.get(`${prefix}/overview`, async (req, res) => {
    try {
      console.log(`[marketflow] GET ${prefix}/overview for platform=${platform}`);
      const metadata = await marketplaceSync.getSnapshotWithMetadata(platform);

      if (!metadata.data) {
        console.log(`[marketflow] ❌ No snapshot found for ${platform}`);
        return sendError(res, `No synced data yet for ${platform} — its scraper process may not have run yet`, 503);
      }

      console.log(`[marketflow] ✓ Returning ${platform} data (stale=${metadata.isStale})`);
      return res.json({
        ...metadata.data,
        __sync: {
          syncedAt: metadata.syncedAt,
          isStale: metadata.isStale,
          timeSinceSyncHours: metadata.timeSinceSyncHours,
        },
      });
    } catch (err) {
      console.error(`[marketflow] ERROR in ${platform}/overview:`, err.message);
      return sendError(res, err.message, 500);
    }
  });
};

mountMongoBacked('/meesho', 'meesho');
mountMongoBacked('/snapdeal', 'snapdeal');
mountMongoBacked('/flipkart', 'flipkart');

// Capture daily snapshots (called by cron or manually)
router.post('/admin/capture-daily', async (req, res) => {
  try {
    const platforms = ['amazon', 'meesho', 'snapdeal', 'flipkart'];
    const results = {};
    for (const platform of platforms) {
      results[platform] = await marketflowHistory.captureIfNewDay(platform, 'overview');
    }
    return res.json({ captured: results, message: 'Daily snapshots captured' });
  } catch (err) {
    logger.error('[marketflow] Daily capture failed:', err);
    return sendError(res, err.message, 500);
  }
});

// Query historical snapshots by date range
router.get('/history/:platform', async (req, res) => {
  try {
    const { platform } = req.params;
    const { days = 7 } = req.query;

    if (!['amazon', 'meesho', 'snapdeal', 'flipkart'].includes(platform)) {
      return sendError(res, 'Invalid platform', 400);
    }

    const snapshots = await marketflowHistory.lastNDays(platform, parseInt(days));
    return res.json({
      platform,
      days: parseInt(days),
      count: snapshots.length,
      data: snapshots,
    });
  } catch (err) {
    logger.error('[marketflow] History query failed:', err);
    return sendError(res, err.message, 500);
  }
});

// Get a specific day's snapshots across all platforms
router.get('/history/date/:date', async (req, res) => {
  try {
    const { date } = req.params; // YYYY-MM-DD format
    const snapshots = await marketflowHistory.snapshotsByDateRange(date, date);
    return res.json({
      date,
      platforms: snapshots,
    });
  } catch (err) {
    logger.error('[marketflow] Date query failed:', err);
    return sendError(res, err.message, 500);
  }
});

// Force sync & re-login for each platform — triggers immediate data fetch with fresh authentication
// Calls the actual marketplace sync service to get real data right now
router.post('/:platform/force-sync', async (req, res) => {
  try {
    const { platform } = req.params;
    const validPlatforms = ['amazon', 'meesho', 'snapdeal', 'flipkart'];
    if (!validPlatforms.includes(platform)) {
      return sendError(res, `Unknown platform: ${platform}`, 404);
    }

    // Trigger immediate sync for this platform
    logger.info(`[marketflow] Force sync initiated for ${platform}`);
    const result = await marketplaceSync.syncPlatform(platform);

    return res.json({
      success: true,
      platform,
      message: 'Fresh data synced successfully',
      result
    });
  } catch (err) {
    logger.error(`[marketflow] Force sync failed for ${req.params.platform}:`, err.message);
    return sendError(res, `Failed to sync ${req.params.platform}: ${err.message}`, 500);
  }
});

module.exports = router;
