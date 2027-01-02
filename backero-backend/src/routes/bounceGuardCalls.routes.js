const crypto = require('crypto');
const express = require('express');
const mongoose = require('mongoose');
const router = express.Router();
const BounceGuardCall = require('../models/BounceGuardCall');
const { authenticate } = require('../middleware/auth.middleware');
const { orgIsolation } = require('../middleware/orgIsolation.middleware');
const { ROLE_HIERARCHY } = require('../utils/constants');
const { asyncHandler, sendSuccess, sendError, paginate, paginateResponse } = require('../utils/helpers');

// Bounce Guard's call tracker (missed-call SLA/escalation system) posts every
// call here as it changes — same shared-secret convention as the WhatsApp
// chats ingest in waChats.routes.js (header x-bounce-guard-secret, single
// tenant pinned by BOUNCE_GUARD_ORGANIZATION_ID or WA_CHATS_ORG_ID since it's
// the same org on this deployment). See /opt/bounce-guard/src/notify.js's
// pushToSaas() on the droplet for the exact sender.
const authenticateBounceGuard = (req, res, next) => {
  const expected = process.env.BOUNCE_GUARD_SECRET || '';
  const orgId = process.env.BOUNCE_GUARD_ORGANIZATION_ID || process.env.WA_CHATS_ORG_ID || '';
  if (expected.length < 24 || !mongoose.isValidObjectId(orgId)) {
    return sendError(res, 'Bounce Guard call ingest is not configured.', 503);
  }
  const given = Buffer.from(String(req.headers['x-bounce-guard-secret'] || ''));
  const want = Buffer.from(expected);
  if (given.length !== want.length || !crypto.timingSafeEqual(given, want)) {
    return sendError(res, 'Invalid secret.', 401);
  }
  req.orgId = orgId;
  next();
};

// Body: { event: 'call', call: { call_sid, provider, caller, called_number, line_label,
// started_at, duration_sec, status, answered_by, recording_url, ivr_digits, assigned_to,
// callback_status, callback_at, callback_by, callback_note, escalation_level, created_at } }
router.post('/calls', authenticateBounceGuard, asyncHandler(async (req, res) => {
  const call = req.body?.call;
  if (req.body?.event !== 'call' || !call || !call.call_sid || !call.caller || !call.started_at || !call.status) {
    return sendError(res, 'call_sid, caller, started_at and status are required.', 422);
  }

  const update = {
    provider: call.provider ? String(call.provider) : null,
    caller: String(call.caller),
    calledNumber: call.called_number ? String(call.called_number) : null,
    lineLabel: call.line_label ? String(call.line_label) : null,
    startedAt: new Date(call.started_at),
    durationSec: Number(call.duration_sec) || 0,
    status: String(call.status),
    answeredBy: call.answered_by ? String(call.answered_by) : null,
    recordingUrl: call.recording_url ? String(call.recording_url) : null,
    ivrDigits: call.ivr_digits ? String(call.ivr_digits) : null,
    assignedTo: call.assigned_to ? String(call.assigned_to) : null,
    callbackStatus: call.callback_status ? String(call.callback_status) : 'none',
    callbackAt: call.callback_at ? new Date(call.callback_at) : null,
    callbackBy: call.callback_by ? String(call.callback_by) : null,
    callbackNote: call.callback_note ? String(call.callback_note) : null,
    escalationLevel: Number(call.escalation_level) || 0,
    sourceCreatedAt: call.created_at ? new Date(call.created_at) : null,
  };

  await BounceGuardCall.updateOne(
    { organizationId: req.orgId, callSid: String(call.call_sid) },
    { $set: update, $setOnInsert: { organizationId: req.orgId, callSid: String(call.call_sid) } },
    { upsert: true },
  );
  sendSuccess(res, {}, 'ok');
}));

// ---- Read side, for a future dashboard/report ----
router.use(authenticate, orgIsolation);

const canRead = (user) => (ROLE_HIERARCHY[user?.role] || 0) >= ROLE_HIERARCHY.manager;

router.get('/calls', asyncHandler(async (req, res) => {
  if (!canRead(req.user)) return sendError(res, 'Not authorized.', 403);
  const { page = 1, limit = 30, status, callbackStatus } = req.query;
  const { skip } = paginate(page, limit);
  const filter = { organizationId: req.user.organizationId };
  if (status) filter.status = status;
  if (callbackStatus) filter.callbackStatus = callbackStatus;
  const [calls, total] = await Promise.all([
    BounceGuardCall.find(filter).sort({ startedAt: -1 }).skip(skip).limit(Number(limit)).lean(),
    BounceGuardCall.countDocuments(filter),
  ]);
  sendSuccess(res, paginateResponse(calls, total, page, limit));
}));

module.exports = router;
