// ZKTeco/eSSL "ADMS" (aka iClock) push protocol — the device dials out to
// us, so there's no VPN/port-forwarding/local relay needed. Endpoints live
// at fixed, firmware-hardcoded paths (/iclock/cdata, /iclock/getrequest),
// mounted unauthenticated directly on the app (see admsPush.routes.js) since
// a physical device can't do our JWT auth. The device's own serial number
// (entered once into BiometricDevice.serialNumber when the device is
// registered — see Comm -> Cloud Server Setting on the device itself) is
// the only thing identifying which org a push belongs to.
//
// Wire format (widely documented across ZKTeco and its many clones, not
// something this vendor keeps secret):
//   GET  /iclock/cdata?SN=<serial>&options=all   -> handshake; we reply with
//     plain-text config telling the device how/when to push.
//   GET  /iclock/getrequest?SN=<serial>          -> device polls for a
//     remote command; we have none to give, always "OK".
//   POST /iclock/cdata?SN=<serial>&table=ATTLOG  -> the actual punches, one
//     per line, tab-separated: PIN\tTime\tStatus\tVerify\t...
//
// Not validated against real hardware yet — built against the documented
// spec since no device existed at the time of writing. A clone's firmware
// can vary slightly (line terminators, extra fields); expect a short
// calibration pass once real traffic is seen from the purchased device.
const BiometricDevice = require('../models/BiometricDevice');
const Employee = require('../models/Employee');
const AttendanceEvent = require('../models/AttendanceEvent');
const { ingestEvent } = require('./attendanceIngest.service');

function findDeviceBySerial(serialNumber) {
  if (!serialNumber) return null;
  return BiometricDevice.findOne({ serialNumber });
}

// ErrorDelay/Delay/TransInterval are in seconds; Realtime=1 asks the device
// to push each punch as it happens rather than batching. TransTables=ATTLOG
// only — this integration has no use for OPERLOG (enrollment/admin events)
// or ATTPHOTO (captured face photos) yet.
function handshakeResponse() {
  return [
    'GET OPTION FROM: AllOptions',
    'ATTLOGStamp=None',
    'OPERLOGStamp=None',
    'ATTPHOTOStamp=None',
    'ErrorDelay=30',
    'Delay=10',
    'TransFlag=1111000000',
    'TransInterval=1',
    'TransTables=ATTLOG',
    'Realtime=1',
    'Encrypt=None',
  ].join('\r\n');
}

/** One ATTLOG line looks like "<PIN>\t<yyyy-mm-dd HH:MM:SS>\t<status>\t<verify>\t...".
 * Only the PIN and timestamp are relied on — the status/verify fields that
 * follow aren't trusted (see inferEventType's comment) and vary by firmware,
 * so they're kept only inside rawEvent for audit, never parsed. */
function parseAttLogLine(line) {
  const parts = line.split('\t');
  if (parts.length < 2) return null;
  const pin = parts[0].trim();
  const eventTimestamp = new Date(parts[1].trim().replace(' ', 'T'));
  if (!pin || Number.isNaN(eventTimestamp.getTime())) return null;
  return { pin, eventTimestamp, rawLine: line };
}

async function resolveEmployee(organizationId, pin) {
  return Employee.findOne({
    organizationId, deletedAt: null, $or: [{ biometricDeviceId: pin }, { employeeCode: pin }],
  });
}

/** The device's own in/out status byte is frequently left at one fixed
 * value in real deployments (installers rarely train staff to press a
 * state key before scanning), so it isn't trusted here. Instead this
 * mirrors attendanceProcessor.service.js#pairSessions' own rule: a CHECK_IN
 * opens a session, the next punch that day closes it as CHECK_OUT —
 * regardless of what the device's status byte claims. */
async function inferEventType(organizationId, employeeId, eventTimestamp) {
  const dayStart = new Date(Date.UTC(eventTimestamp.getUTCFullYear(), eventTimestamp.getUTCMonth(), eventTimestamp.getUTCDate()));
  const dayEnd = new Date(dayStart.getTime() + 24 * 60 * 60 * 1000);
  const last = await AttendanceEvent.findOne({
    organizationId, employeeId, eventTimestamp: { $gte: dayStart, $lt: dayEnd }, eventType: { $in: ['CHECK_IN', 'CHECK_OUT'] },
  }).sort({ eventTimestamp: -1 });
  return (!last || last.eventType === 'CHECK_OUT') ? 'CHECK_IN' : 'CHECK_OUT';
}

/** @returns {Promise<{ingested: number, matched: number, unmatched: number}>} */
async function ingestAttLog(device, bodyText, { io } = {}) {
  const parsedLines = (bodyText || '')
    .split('\n')
    .map((l) => parseAttLogLine(l.trim()))
    .filter(Boolean)
    .sort((a, b) => a.eventTimestamp.getTime() - b.eventTimestamp.getTime());

  let ingested = 0;
  let matched = 0;
  let unmatched = 0;

  for (const { pin, eventTimestamp, rawLine } of parsedLines) {
    // eslint-disable-next-line no-await-in-loop
    const employee = await resolveEmployee(device.organizationId, pin);
    // eslint-disable-next-line no-await-in-loop
    const eventType = employee ? await inferEventType(device.organizationId, employee._id, eventTimestamp) : 'UNKNOWN';
    const dedupeKey = `${device._id}:${pin}:${eventTimestamp.toISOString()}`;

    // eslint-disable-next-line no-await-in-loop
    const { wasNewlyInserted } = await ingestEvent(device.organizationId, {
      deviceId: device._id,
      deviceEmployeeRef: pin,
      resolvedEmployeeId: employee ? employee._id : null,
      eventType,
      rawEvent: { line: rawLine },
      source: 'DEVICE',
      dedupeKey,
      eventTimestamp,
    }, { io });

    if (wasNewlyInserted) {
      ingested += 1;
      if (employee) matched += 1;
      else unmatched += 1;
    }
  }

  device.status = 'ONLINE';
  device.lastSeenAt = new Date();
  await device.save();

  return { ingested, matched, unmatched };
}

module.exports = { findDeviceBySerial, handshakeResponse, ingestAttLog, inferEventType };
