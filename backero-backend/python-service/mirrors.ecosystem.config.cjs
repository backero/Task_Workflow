const path = require('path');
const windows = process.platform === 'win32';

const publisherPlatforms = ['amazon', 'flipkart', 'meesho', 'snapdeal'];
// Meesho/Snapdeal/Flipkart's own scraper+login scheduler and its backup Mongo
// sync (see each platform's run_scheduler.py / watchdog_sync.py) used to be
// started by hand and left running with no supervisor at all — a crash or a
// closed terminal silently killed marketplace data collection for that
// platform until someone noticed. PM2 now owns both so they auto-restart.
const schedulerPlatforms = ['meesho', 'snapdeal', 'flipkart'];
// A mirror must always be bound to one explicit tenant and destination DB.
// Without this, a PM2 restart left the publishers alive but unable to write
// anything (and silently kept the older dashboard snapshot visible).
const MARKETPLACE_ORGANIZATION_ID = '6a02d20ccb2acc5941d6e79d';
const MIRROR_ENV = {
  PYTHONUNBUFFERED: '1',
  MARKETPLACE_MIRROR_DATABASE: 'backero',
  MARKETPLACE_MIRROR_ORGANIZATION_ID: MARKETPLACE_ORGANIZATION_ID,
  MEESHO_ORGANIZATION_ID: MARKETPLACE_ORGANIZATION_ID,
  SNAPDEAL_ORGANIZATION_ID: MARKETPLACE_ORGANIZATION_ID,
  FLIPKART_ORGANIZATION_ID: MARKETPLACE_ORGANIZATION_ID,
  // The live collector runs on a server without a desktop display. Local
  // development keeps the visible browser default; production explicitly
  // uses Chromium headless so the keeper does not immediately crash.
  MARKETPLACE_KEEPER_HEADLESS: windows ? 'false' : 'true',
};
const pythonFor = (platform) => path.join(__dirname, platform === 'amazon' ? 'flipkart' : platform, 'venv', windows ? 'Scripts' : 'bin', windows ? 'python.exe' : 'python');
// max_restarts is a lifetime cap, not a per-incident one — PM2 never resets it
// while the process keeps re-crashing within min_uptime, so 10 could be used
// up by one bad network blip over a few weeks and then stay down forever with
// no alert. A high cap plus a real restart_delay keeps this from ever quietly
// giving up while still backing off instead of hot-looping a real crash.
const RESILIENT = { autorestart: true, restart_delay: 10000, max_restarts: 1000, min_uptime: '30s' };

module.exports = {
  apps: [
    {
      name: 'amazon-seller-browser',
      script: path.join(__dirname, 'amazon', 'browser_collector.cjs'),
      interpreter: 'node', args: ['--watch'], cwd: __dirname,
      ...RESILIENT,
      // This is the visible, user-authenticated Seller Central browser. Keep
      // the session name explicit so PM2 and the sign-in window use one
      // shared read-only collector session.
      env: {
        AMAZON_BROWSER_SESSION: 'amazon-seller-refresh',
        AMAZON_BROWSER_POLL_SECONDS: '900',
        AMAZON_BROWSER_HEADED: windows ? 'true' : 'false',
      },
    },
    ...publisherPlatforms.map((platform) => ({
      name: `marketplace-mirror-${platform}`,
      script: path.join(__dirname, 'publish_mirror.py'),
      interpreter: pythonFor(platform),
      args: ['--platform', platform, '--watch'],
      cwd: __dirname,
      ...RESILIENT,
      env: MIRROR_ENV,
    })),
    ...schedulerPlatforms.map((platform) => ({
      name: `${platform}-scheduler`,
      script: 'run_scheduler.py',
      interpreter: pythonFor(platform),
      cwd: path.join(__dirname, platform),
      ...RESILIENT,
      env: MIRROR_ENV,
    })),
    // Flipkart never had a watchdog_sync.py (only meesho/snapdeal do) — no
    // Mongo readPreference workaround was ever deployed for it, consistent
    // with publish_mirror.py --watch alone being enough for that platform.
    ...['meesho', 'snapdeal'].map((platform) => ({
      name: `${platform}-watchdog`,
      script: 'watchdog_sync.py',
      args: ['45'],
      interpreter: pythonFor(platform),
      cwd: path.join(__dirname, platform),
      ...RESILIENT,
      env: MIRROR_ENV,
    })),
  ],
};
