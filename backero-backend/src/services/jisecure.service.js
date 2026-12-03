// jiSECURE Smart Office webhook receiver — the jiSECURE XS1000 (and any
// other XS-series reader) doesn't talk to us directly like the ZKTeco/eSSL
// ADMS integration does; it reports to jiSECURE's own cloud ("Smart
// Office"), which then POSTs a signed webhook here on every punch. Built
// against the documented contract at
// https://xs.jisecure.com/attendance/default/integrations#webhook — not yet
// validated against a real device/account (no device purchased at the time
// of writing), so expect a short calibration pass once real traffic arrives
// (same caveat admsPush.service.js notes for its own integration).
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

const EVENT_TO_TYPE = {
  'attendance.checkin': 'CHECK_IN',
  'attendance.checkout': 'CHECK_OUT',
};

function fail(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

/** Constant-time HMAC-SHA256 check over the exact bytes jiSECURE signed
 * (rawBody, captured by server.js's express.json `verify` hook before JSON
 * parsing) — never re-serialize req.body for this: re-stringifying JSON can
 * byte-differ from what was actually signed (key order, whitespace) and
 * silently break verification. */
function verifySignature(rawBody, signatureHeader, secret) {
  if (!signatureHeader || !rawBody) return false;
  const expected = crypto.createHmac('sha256', secret).update(rawBody).digest('hex');
  const expectedBuf = Buffer.from(expected, 'utf8');
  const actualBuf = Buffer.from(String(signatureHeader), 'utf8');
  if (expectedBuf.length !== actualBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, actualBuf);
}

/** jiSECURE's emp_code is whatever we gave it when pushing the employee
 * directory via their /api/employee/add — matched here against our own
 * employeeCode first (the natural choice if emp_code was set to that),
 * falling back to biometricDeviceId for an employee enrolled under a
 * separate device PIN instead. */
async function resolveEmployee(organizationId, empCode) {
  return Employee.findOne({
    organizationId, deletedAt: null, $or: [{ employeeCode: empCode }, { biometricDeviceId: empCode }],
  });
}

/** @returns {Promise<{matched: boolean, wasNewlyInserted: boolean}>} */
async function handleWebhook(rawBody, signatureHeader, payload, { io } = {}) {
  const secret = process.env.JISECURE_WEBHOOK_SECRET;
  const organizationId = process.env.JISECURE_ORGANIZATION_ID;
  if (!secret || !organizationId) {
    throw fail(503, 'jiSECURE integration is not configured on this server yet.');
  }
  if (!verifySignature(rawBody, signatureHeader, secret)) {
    throw fail(401, 'Invalid webhook signature.');
  }

  const eventType = EVENT_TO_TYPE[payload?.event];
  if (!eventType) {
    throw fail(422, `Unrecognized or missing event type: ${payload?.event}`);
  }

  const empCode = payload?.data?.emp_code;
  const punchTime = payload?.data?.punch_time;
  if (!empCode || !punchTime) {
    throw fail(422, 'data.emp_code and data.punch_time are required.');
  }
  // jiSECURE's punch_time is "YYYY-MM-DD HH:MM:SS" with no timezone marker —
  // the top-level `timestamp` field does carry one (+05:30), but data.punch_time
  // is the field documented as the actual punch time, so that's what's parsed.
  const eventTimestamp = new Date(punchTime.replace(' ', 'T'));
  if (Number.isNaN(eventTimestamp.getTime())) {
    throw fail(422, 'data.punch_time is not a valid date.');
  }

  const employee = await resolveEmployee(organizationId, empCode);
  const dedupeKey = `jisecure:${empCode}:${payload.event}:${punchTime}`;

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

module.exports = { verifySignature, handleWebhook };
