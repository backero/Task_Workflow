const router = require('express').Router();
const CallRecord = require('../models/CallRecord');
const { authenticate } = require('../middleware/auth.middleware');
const { orgIsolation } = require('../middleware/orgIsolation.middleware');
const { authorizeManagerOrAbove, authorizeAdminOrAbove } = require('../middleware/role.middleware');
const { asyncHandler, sendSuccess, sendError, paginate, paginateResponse } = require('../utils/helpers');
const { verifyWebhook, ingestCallWebhook, processCallRecording } = require('../services/callIntelligence.service');

// Human-friendly readiness check. Telephony providers use the POST endpoint
// below; this GET response avoids a confusing 404 when an admin pastes the
// callback URL into a browser while configuring the provider dashboard.
router.get('/webhook/:provider', (req, res) => {
  const provider = String(req.params.provider || '').toLowerCase();
  if (!['exotel', 'myoperator'].includes(provider)) return sendError(res, 'Unsupported call provider.', 404);
  res.json({ success: true, data: { provider, status: 'ready', method: 'POST', authentication: 'X-Call-Intelligence-Secret' } });
});

router.post('/webhook/:provider', asyncHandler(async (req, res) => {
  const provider = String(req.params.provider || '').toLowerCase();
  if (!['exotel', 'myoperator'].includes(provider)) return sendError(res, 'Unsupported call provider.', 404);
  if (!verifyWebhook(req)) return sendError(res, 'Invalid call webhook signature.', 401);
  const result = await ingestCallWebhook(provider, req.body || {});
  res.status(202).json({ success: true, data: { callId: result.call._id, leadId: result.lead._id, queued: result.queued } });
}));

router.use(authenticate, orgIsolation, authorizeManagerOrAbove);

router.get('/calls', asyncHandler(async (req, res) => {
  const { page = 1, limit = 30, status, provider, leadId } = req.query;
  const { skip } = paginate(page, limit);
  const filter = { organizationId: req.user.organizationId };
  if (status) filter.status = status;
  if (provider) filter.provider = provider;
  if (leadId) filter.lead = leadId;
  const [calls, total] = await Promise.all([
    CallRecord.find(filter).populate('lead', 'name phone company status').populate('employee', 'firstName lastName avatar').sort({ startedAt: -1, createdAt: -1 }).skip(skip).limit(Number(limit)).lean(),
    CallRecord.countDocuments(filter),
  ]);
  sendSuccess(res, paginateResponse(calls, total, page, limit));
}));

router.get('/calls/:id', asyncHandler(async (req, res) => {
  const call = await CallRecord.findOne({ _id: req.params.id, organizationId: req.user.organizationId }).populate('lead', 'name phone company status').populate('employee', 'firstName lastName avatar').lean();
  if (!call) return sendError(res, 'Call record not found.', 404);
  sendSuccess(res, { call });
}));

router.post('/calls/:id/reprocess', authorizeAdminOrAbove, asyncHandler(async (req, res) => {
  const call = await CallRecord.findOne({ _id: req.params.id, organizationId: req.user.organizationId }).select('+recording.providerUrl');
  if (!call) return sendError(res, 'Call record not found.', 404);
  if (!call.recording?.providerUrl) return sendError(res, 'This call has no recording URL from the provider.', 409);
  setImmediate(() => processCallRecording(call._id).catch(() => {}));
  sendSuccess(res, { callId: call._id }, 'Recording reprocessing queued.');
}));

module.exports = router;
