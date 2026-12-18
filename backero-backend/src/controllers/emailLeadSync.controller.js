const crypto = require('crypto');
const Organization = require('../models/Organization');
const drive = require('../services/googleDrive.service');
const { syncEmailLeadsForOrg } = require('../services/emailLeadSync.service');
const { asyncHandler, sendSuccess, sendError } = require('../utils/helpers');

function stateFor(orgId) {
  const payload = Buffer.from(JSON.stringify({ purpose: 'email-leads', organizationId: String(orgId), issuedAt: Date.now() })).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', process.env.JWT_SECRET).update(payload).digest('hex')}`;
}

exports.status = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId).select('emailLeadSync');
  if (!org) return sendError(res, 'Organization not found', 404);
  sendSuccess(res, { connected: Boolean(org.emailLeadSync?.enabled), email: org.emailLeadSync?.inbox || null, lastSyncedAt: org.emailLeadSync?.lastSyncedAt || null, processedCount: org.emailLeadSync?.lastSyncResult?.processed || 0, error: org.emailLeadSync?.lastError || null });
});

exports.connectUrl = asyncHandler(async (req, res) => {
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET) return sendError(res, 'Google OAuth is not configured', 503);
  sendSuccess(res, { url: drive.getConnectUrl(stateFor(req.user.organizationId), { includeGmail: true }) });
});

exports.syncNow = asyncHandler(async (req, res) => {
  const org = await Organization.findById(req.user.organizationId);
  if (!org?.emailLeadSync?.enabled) return sendError(res, 'Connect the business inbox first', 422);
  const result = await syncEmailLeadsForOrg(org, req.app.get('io'), { manual: true });
  sendSuccess(res, result, 'Inbox synced');
});
