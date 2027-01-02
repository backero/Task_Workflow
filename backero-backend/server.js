require('dotenv').config();

// Fail fast if critical secrets are missing — JWT would silently sign with 'undefined'
const REQUIRED_ENV = ['JWT_SECRET', 'JWT_REFRESH_SECRET', 'MONGODB_URI'];
const missing = REQUIRED_ENV.filter((k) => !process.env[k]);
if (missing.length) {
  console.error(`[startup] Missing required env vars: ${missing.join(', ')}. Server will not start.`);
  process.exit(1);
}

const express = require('express');
const http = require('http');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const compression = require('compression');
const cookieParser = require('cookie-parser');
const mongoSanitize = require('express-mongo-sanitize');
const hpp = require('hpp');
const rateLimit = require('express-rate-limit');

const connectDB = require('./src/config/database');
const { initSocket } = require('./src/config/socket');
const logger = require('./src/utils/logger');
const errorHandler = require('./src/middleware/errorHandler.middleware');

// Route imports
const authRoutes = require('./src/routes/auth.routes');
const userRoutes = require('./src/routes/user.routes');
const taskRoutes = require('./src/routes/task.routes');
const approvalRoutes = require('./src/routes/approval.routes');
const crmRoutes = require('./src/routes/crm.routes');
const inventoryRoutes = require('./src/routes/inventory.routes');
const productionRoutes = require('./src/routes/production.routes');
const productionScheduleRoutes = require('./src/routes/productionSchedule.routes');
const financeRoutes = require('./src/routes/finance.routes');
const notificationRoutes = require('./src/routes/notification.routes');
const reportRoutes = require('./src/routes/report.routes');
const dashboardRoutes = require('./src/routes/dashboard.routes');
const departmentRoutes = require('./src/routes/department.routes');
const organizationRoutes = require('./src/routes/organization.routes');
const marketingRoutes = require('./src/routes/marketing.routes');
const marketplaceRoutes = require('./src/routes/marketplace.routes');
const whatsappRoutes  = require('./src/routes/whatsapp.routes');
const workflowRoutes  = require('./src/routes/workflow.routes');
const chatRoutes      = require('./src/routes/chat.routes');
const publicRoutes    = require('./src/routes/public.routes');
const catalogRoutes           = require('./src/routes/catalog.routes');
const rawMaterialRoutes       = require('./src/routes/rawmaterial.routes');
const productionUsageRoutes   = require('./src/routes/productionusage.routes');
const teamRewardRoutes        = require('./src/routes/teamReward.routes');
const productionCustomerRoutes = require('./src/routes/productioncustomer.routes');
const socialApprovalRoutes    = require('./src/routes/socialApproval.routes');
const integrationRoutes       = require('./src/routes/integration.routes');
const documentWalletRoutes    = require('./src/routes/documentWallet.routes');
const socialEngineRoutes      = require('./src/routes/socialEngine.routes');
const marketflowRoutes        = require('./src/routes/marketflow.routes');
const reportsRoutes           = require('./src/routes/reports.routes');
const employeeRoutes          = require('./src/routes/employee.routes');
const attendanceRoutes        = require('./src/routes/attendance.routes');
const attendancePunchRoutes   = require('./src/routes/attendance.punch.routes');
const attendanceAdminRoutes   = require('./src/routes/attendanceAdmin.routes');
const biometricDeviceRoutes   = require('./src/routes/biometricDevice.routes');
const locationRoutes          = require('./src/routes/location.routes');
const payrollRoutes           = require('./src/routes/payroll.routes');
const employeeAdvanceRoutes   = require('./src/routes/employeeAdvance.routes');
const employeeSettlementRoutes = require('./src/routes/employeeSettlement.routes');
const leaveRoutes             = require('./src/routes/leave.routes');
const savedQuotesRoutes       = require('./src/routes/savedQuotes.routes');
const productHistoryRoutes    = require('./src/routes/productHistory.routes');
const remainderRoutes         = require('./src/routes/remainder.routes');
const waChatsRoutes           = require('./src/routes/waChats.routes');
const bounceGuardCallsRoutes  = require('./src/routes/bounceGuardCalls.routes');
const admsPushRoutes          = require('./src/routes/admsPush.routes');
const jisecureRoutes          = require('./src/routes/jisecure.routes');
const internalSyncRoutes      = require('./src/routes/internalSync.routes');
const clientJourneyRoutes     = require('./src/routes/clientJourney.routes');
const whatsappMessagesRoutes  = require('./src/routes/whatsappMessages.routes');
const leadsRoutes             = require('./src/routes/leads.routes');
const callIntelligenceRoutes  = require('./src/routes/callIntelligence.routes');
const emailLeadSyncRoutes     = require('./src/routes/emailLeadSync.routes');
const automationHealthRoutes  = require('./src/routes/automationHealth.routes');

const app = express();
const server = http.createServer(app);

// Trust Render's load balancer so req.ip = real client IP, not proxy IP
// Without this, ALL users share the same rate-limit bucket (Render's proxy IP)
if (process.env.NODE_ENV === 'production') {
  app.set('trust proxy', 1);
}

// Connect to database
connectDB();

// Initialize Socket.io
const io = initSocket(server);
app.set('io', io);

// Security middleware
// 'unsafe-inline' script-src: production hotfix applied directly on the droplet
// (never committed) — some page relies on an inline script Helmet's default CSP
// was blocking. Ported back into source here so it survives redeploys.
app.use(helmet({ contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), 'script-src': ["'self'", "'unsafe-inline'"] } } }));
// Meta's WhatsApp webhook verification handshake (GET /api/whatsapp/webhook)
// uses fixed, dotted query key names (hub.mode, hub.verify_token,
// hub.challenge) mandated by Meta's own protocol — express-mongo-sanitize
// strips any key containing a literal "." (NoSQL-injection prevention),
// silently deleting all three and making the handshake fail with every
// token, correct or not. Skip sanitization for only this one GET route;
// it does no DB queries built from user input anyway, nothing else here
// depends on req.query having dots.
app.use((req, res, next) => {
  if (req.method === 'GET' && req.path === '/api/whatsapp/webhook') return next();
  mongoSanitize()(req, res, next);
});
app.use(hpp());

// Passport (stateless — no session)
const passport = require('passport');
app.use(passport.initialize());

// CORS
const allowedOrigins = [
  'http://localhost:5173',
  'http://localhost:5174',
  'http://localhost:5175',
  'http://localhost:3000',
  'https://resplendent-shortbread-91ee46.netlify.app',
  'https://backero-worktaskflow.netlify.app',
  'https://backero-frontend-beta.vercel.app',
  'https://employee.backero.in',
  'https://workflow.backero.in',
  ...(process.env.FRONTEND_URL ? [process.env.FRONTEND_URL] : []),
];

app.use(cors({
  origin: (origin, callback) => {
    // Allow requests with no origin (curl, Postman, mobile apps)
    if (!origin) return callback(null, true);
    if (allowedOrigins.includes(origin)) return callback(null, true);
    // In development, allow any localhost port
    if (process.env.NODE_ENV !== 'production' && /^http:\/\/(localhost|127\.0\.0\.1):\d+$/.test(origin)) {
      return callback(null, true);
    }
    // Allow Netlify preview deploys
    if (/^https:\/\/[a-z0-9-]+--(resplendent-shortbread-91ee46|backero-worktaskflow)\.netlify\.app$/.test(origin)) {
      return callback(null, true);
    }
    // Allow all Vercel deployments for this project (preview + production)
    if (/^https:\/\/task-workflow[a-z0-9-]*\.vercel\.app$/.test(origin)) {
      return callback(null, true);
    }
    // Allow all Vercel deployments for the backero-frontend project (preview + production)
    if (/^https:\/\/backero-frontend[a-z0-9-]*\.vercel\.app$/.test(origin)) {
      return callback(null, true);
    }
    // Allow all Vercel deployments for the backero-employee-portal project (preview + production)
    if (/^https:\/\/backero-employee-portal[a-z0-9-]*\.vercel\.app$/.test(origin)) {
      return callback(null, true);
    }
    callback(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization', 'X-Requested-With'],
}));

// Rate limiting — only applied to unauthenticated auth routes (login/register)
// Authenticated API requests are NOT rate-limited at app level; JWT already
// ensures only valid users reach those endpoints.
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, // 15 min
  max: 60,
  message: { success: false, message: 'Too many authentication attempts. Please try again later.' },
  standardHeaders: true,
  legacyHeaders: false,
  skip: (req) => !!req.headers.authorization || process.env.NODE_ENV !== 'production',
});
app.use('/api/auth/', authLimiter);

// Body parsing — `verify` stashes the raw bytes alongside the parsed body so
// routes needing HMAC signature verification (e.g. jiSECURE's webhook) can
// hash the exact bytes that were signed, not a re-serialization of req.body
// (which could byte-differ from the original and fail the signature check).
app.use(express.json({
  limit: '10mb',
  verify: (req, res, buf) => { req.rawBody = buf; },
}));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use(cookieParser());
app.use(compression());

// Logging
if (process.env.NODE_ENV === 'development') {
  app.use(morgan('dev'));
}

// Health check
const mongoose = require('mongoose');
app.get('/health', (req, res) => {
  const dbState = mongoose.connection.readyState;
  const dbStatus = ['disconnected', 'connected', 'connecting', 'disconnecting'][dbState] || 'unknown';
  res.json({
    status: dbState === 1 ? 'ok' : 'degraded',
    db: dbStatus,
    timestamp: new Date().toISOString(),
    env: process.env.NODE_ENV,
    jwt_secret: process.env.JWT_SECRET ? 'set' : 'MISSING',
    jwt_refresh: process.env.JWT_REFRESH_SECRET ? 'set' : 'MISSING',
    // RENDER_GIT_COMMIT is set automatically by Render at build time — lets
    // us confirm which commit is actually live without dashboard access.
    version: process.env.RENDER_GIT_COMMIT || 'v4-catalog-rawmaterials',
    cloudinary: process.env.CLOUDINARY_CLOUD_NAME ? 'configured' : 'MISSING',
  });
});

// DB availability check for API routes
app.use('/api/', (req, res, next) => {
  if (mongoose.connection.readyState !== 1) {
    return res.status(503).json({
      success: false,
      message: 'Database not connected. Please whitelist your IP in MongoDB Atlas → Network Access.',
    });
  }
  next();
});

// Public routes (no auth required)
app.use('/api/public', publicRoutes);
app.use('/api/call-intelligence', callIntelligenceRoutes);
app.use('/api/email-leads', emailLeadSyncRoutes);
app.use('/api/automation', automationHealthRoutes);

// API Routes
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/tasks', taskRoutes);
app.use('/api/approvals', approvalRoutes);
app.use('/api/crm', crmRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/production', productionRoutes);
app.use('/api/production-schedule', productionScheduleRoutes);
app.use('/api/finance', financeRoutes);
app.use('/api/notifications', notificationRoutes);
app.use('/api/client-journey', clientJourneyRoutes);
app.use('/api/whatsapp/messages', whatsappMessagesRoutes);
app.use('/api/leads', leadsRoutes);
app.use('/api/reports', reportRoutes);
app.use('/api/dashboard', dashboardRoutes);
app.use('/api/departments', departmentRoutes);
app.use('/api/organizations', organizationRoutes);
app.use('/api/marketing', marketingRoutes);
app.use('/api/marketplace', marketplaceRoutes);
app.use('/api/whatsapp',  whatsappRoutes);
app.use('/api/workflow', workflowRoutes);
app.use('/api/help',    chatRoutes);
app.use('/api/catalog',            catalogRoutes);
app.use('/api/rawmaterials',       rawMaterialRoutes);
app.use('/api/production-usage',   productionUsageRoutes);
app.use('/api/team-rewards',       teamRewardRoutes);
app.use('/api/production-customers', productionCustomerRoutes);
app.use('/api/social-approvals', socialApprovalRoutes);
app.use('/api/integrations', integrationRoutes);
app.use('/api/documents', documentWalletRoutes);
app.use('/api/social-engine', socialEngineRoutes);
app.use('/api/marketflow', marketflowRoutes);
app.use('/api/reports', reportsRoutes);
app.use('/api/employees', employeeRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/attendance', attendancePunchRoutes);
app.use('/api/attendance', attendanceAdminRoutes);
app.use('/api/devices', biometricDeviceRoutes);
app.use('/api/locations', locationRoutes);
app.use('/api/payroll', payrollRoutes);
app.use('/api/advances', employeeAdvanceRoutes);
app.use('/api/settlements', employeeSettlementRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/saved-quotes', savedQuotesRoutes);
app.use('/api/product-history', productHistoryRoutes);
app.use('/api/remainders', remainderRoutes);
app.use('/api/wa-chats', waChatsRoutes);
app.use('/api/bounce-guard', bounceGuardCallsRoutes);
// Mounted at the root, not under /api — ZKTeco/eSSL device firmware always
// hits a fixed /iclock/... path regardless of the server URL configured on
// the device, and can't send our JWT auth. See admsPush.routes.js.
app.use('/iclock', admsPushRoutes);
// Also mounted at the root — jiSECURE's cloud calls a URL you register with
// them (not a fixed path like /iclock), but kept out of /api for the same
// reason: it can't send our JWT, trust comes from HMAC signature instead.
// See jisecure.routes.js.
app.use('/jisecure', jisecureRoutes);
app.use('/api/internal', internalSyncRoutes);

// 404 handler
app.use('*', (req, res) => {
  res.status(404).json({ success: false, message: `Route ${req.originalUrl} not found` });
});

// Global error handler
app.use(errorHandler);

// Start automation + WhatsApp + Marketplace Sync
if (process.env.NODE_ENV !== 'test') {
  const { startAutomationEngine } = require('./src/services/automation.service');
  const { startAttendanceCron } = require('./src/services/attendanceCron.service');
  const { initWhatsApp } = require('./src/services/whatsapp.service');
  const { initWhatsAppCroSync } = require('./src/services/whatsappCroSync.service');
  const { setSocketIO } = require('./src/services/workflowEngine.service');
  const { initSyncJob } = require('./src/jobs/syncMarketplaceData.job');
  const { initSellerHistoryJob } = require('./src/jobs/archiveSellerHistory.job');
  const { initMarketplaceSheetJob } = require('./src/jobs/syncMarketplaceSheet.job');
  const { initLocationSessionCleanupJob } = require('./src/jobs/locationSessionCleanup.job');
  const initCaptureMarketplaceDaily = require('./src/jobs/captureMarketplaceDaily.job');
  // Cron jobs send real WhatsApp/in-app notifications against the live database.
  // Only auto-start on Render (NODE_ENV=production, set in render.yaml); a local
  // dev run would otherwise fire duplicate real notifications alongside prod.
  if (process.env.NODE_ENV === 'production' || process.env.FORCE_AUTOMATION === 'true') {
    startAutomationEngine(io);
    startAttendanceCron(io);
    initSyncJob();
    initSellerHistoryJob();
    initMarketplaceSheetJob();
    initLocationSessionCleanupJob();
    initCaptureMarketplaceDaily();
  } else {
    logger.info('[Automation] Skipped — not running in production (set FORCE_AUTOMATION=true to override for local testing)');
    logger.info('[Marketplace Sync] Skipped — not running in production (set FORCE_AUTOMATION=true to override for local testing)');
  }
  // Skip WhatsApp on local when WHATSAPP_ENABLED=false — prevents local from fighting
  // with Render over the same MongoDB session (causes 440 disconnect loop on both)
  if (process.env.WHATSAPP_ENABLED !== 'false') {
    initWhatsApp(io);
    initWhatsAppCroSync(io);
  } else {
    logger.info('[WhatsApp] Disabled via WHATSAPP_ENABLED=false — skipping init');
  }
  setSocketIO(io);
}

const PORT = process.env.PORT || 5000;
server.listen(PORT, () => {
  logger.info(`Backero server running on port ${PORT} in ${process.env.NODE_ENV} mode`);
});

module.exports = { app, server };
