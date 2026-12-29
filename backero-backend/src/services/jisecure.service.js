// jiSECURE Smart Office webhook receiver — the jiSECURE XS1000 (and any
// other XS-series reader) doesn't talk to us directly like the ZKTeco/eSSL
// ADMS integration does; it reports to jiSECURE's own cloud ("Smart
// Office"), which then POSTs a webhook here on every punch. Calibrated
// 2026-12-22 against a real "Test Webhook" send from a live Backero
// jiSECURE account — the previous version of this file was written purely
// from jiSECURE's docs page and both its auth scheme and payload shape
// turned out to differ from what actually arrives:
//   - No HMAC signature exists. jiSECURE sends the webhook's own configured
//     "Secret Key"/Access Key verbatim, either as `Authorization: Bearer
//     <key>` or as `x-webhook-secret: <key>` (observed both across retries
//     of the same send) — so this just does a constant-time string compare
//     against JISECURE_WEBHOOK_SECRET, not an HMAC digest.
//   - The payload is flat, not nested under `data`, and carries no `event`
//     field — just {emp_code, company_id, type_id, created_on}, with
//     type_id matching the webhook's own Trigger Type dropdown values seen
//     in Smart Office (In=0, Out=1). A separate webhook must be registered
//     per trigger type on jiSECURE's side (its UI has no combined option),
//     both pointed at this same endpoint.
//   - created_on is "YYYY-MM-DD HH:MM:SS" IST with no offset marker (same
//     shape jiSECURE's own dashboard displays), not UTC — parsed with an
//     explicit +05:30 below so it isn't silently misread as UTC and shifted
//     5.5 hours.
//
// Single-tenant by design: unlike the ADMS integration (which identifies an
// org via the device's own serial number baked into BiometricDevice), this
// webhook's payload only carries jiSECURE's own numeric company_id, which we
// have no stored mapping for. JISECURE_ORGANIZATION_ID pins every event from
// this webhook to one configured org — correct for "we bought one jiSECURE
// account for our own company," revisit if multiple orgs ever each connect
// their own jiSECURE account.
const crypto = require('crypto');
const Employee = require('../models/Employee');
const { ingestEvent } = require('./attendanceIngest.service');

const TYPE_ID_TO_EVENT = { 0: 'CHECK_IN', 1: 'CHECK_OUT' };

function fail(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

/** jiSECURE sends its webhook's configured secret verbatim (no HMAC) as
 * either an `Authorization: Bearer <secret>` or `x-webhook-secret: <secret>`
 * header — accept whichever arrives. Constant-time compare since this is a
 * credential check. */
function verifySecret(headers, secret) {
  const bearerMatch = /^Bearer\s+(.+)$/i.exec(headers?.authorization || '');
  const candidate = bearerMatch ? bearerMatch[1] : headers?.['x-webhook-secret'];
  if (!candidate) return false;
  const expectedBuf = Buffer.from(String(secret), 'utf8');
  const actualBuf = Buffer.from(String(candidate), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/** jiSECURE's emp_code is whatever was entered as the employee's code on
 * jiSECURE's own side — matched here against our own employeeCode first
 * (the natural choice if emp_code was set to that), falling back to
 * biometricDeviceId for an employee enrolled under a separate device PIN
 * instead. */
async function resolveEmployee(organizationId, empCode) {
  return Employee.findOne({
    organizationId, deletedAt: null, $or: [{ employeeCode: empCode }, { biometricDeviceId: empCode }],
  });
}

/** @returns {Promise<{matched: boolean, wasNewlyInserted: boolean}>} */
async function handleWebhook(headers, payload, { io } = {}) {
  const secret = process.env.JISECURE_WEBHOOK_SECRET;
  const organizationId = process.env.JISECURE_ORGANIZATION_ID;
  if (!secret || !organizationId) {
    throw fail(503, 'jiSECURE integration is not configured on this server yet.');
  }
  if (!verifySecret(headers, secret)) {
    throw fail(401, 'Invalid webhook signature.');
  }

  const eventType = TYPE_ID_TO_EVENT[Number(payload?.type_id)];
  if (!eventType) {
    throw fail(422, `Unrecognized or missing type_id: ${payload?.type_id}`);
  }

  const empCode = payload?.emp_code;
  const createdOn = payload?.created_on;
  if (!empCode || !createdOn) {
    throw fail(422, 'emp_code and created_on are required.');
  }
  // "YYYY-MM-DD HH:MM:SS" IST, no offset marker — see header comment.
  const eventTimestamp = new Date(`${createdOn.replace(' ', 'T')}+05:30`);
  if (Number.isNaN(eventTimestamp.getTime())) {
    throw fail(422, 'created_on is not a valid date.');
  }

  const employee = await resolveEmployee(organizationId, empCode);
  const dedupeKey = `jisecure:${empCode}:${payload.type_id}:${createdOn}`;

  const { wasNewlyInserted } = await ingestEvent(organizationId, {
    deviceEmployeeRef: empCode,
    resolvedEmployeeId: employee ? employee._id : null,
    eventType,
    rawEvent: payload,
    source: 'JISECURE',
    dedupeKey,
    eventTimestamp,
  }, { io });

  return { matched: !!employee, wasNewlyInserted };
}

module.exports = { verifySecret, handleWebhook };
