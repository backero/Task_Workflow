// Shared-kiosk-phone punching — one phone mounted at the entrance, logged in
// once under its own account, punches attendance for WHOEVER scans their QR
// badge or types their PIN (no per-employee login on the shared device).
// Reuses the exact same "alternate CHECK_IN/CHECK_OUT based on the last
// event today" rule already built for the ADMS biometric push integration
// (see admsPush.service.js#inferEventType) — a kiosk punch is conceptually
// the same kind of device-agnostic punch, just arriving over our own API
// instead of the ZKTeco wire protocol.
const crypto = require('crypto');
const Employee = require('../models/Employee');
const { ingestEvent } = require('./attendanceIngest.service');
const { inferEventType } = require('./admsPush.service');

function fail(status, message) {
  const err = new Error(message);
  err.statusCode = status;
  return err;
}

function isValidPin(pin) {
  return /^\d{4,6}$/.test(String(pin || ''));
}

async function generateBadge(organizationId, employeeId) {
  const employee = await Employee.findOne({ _id: employeeId, organizationId, deletedAt: null });
  if (!employee) throw fail(404, 'Employee not found.');

  // 24 hex chars (96 bits) — long enough that guessing one is infeasible,
  // short enough a QR code of it stays easy to scan at a normal badge size.
  employee.kioskQrToken = crypto.randomBytes(12).toString('hex');
  await employee.save();
  return employee;
}

async function setPin(organizationId, employeeId, pin) {
  if (!isValidPin(pin)) throw fail(422, 'PIN must be 4–6 digits.');
  const employee = await Employee.findOne({ _id: employeeId, organizationId, deletedAt: null });
  if (!employee) throw fail(404, 'Employee not found.');
  employee.kioskPin = String(pin);
  await employee.save();
  return employee;
}

async function clearPin(organizationId, employeeId) {
  const employee = await Employee.findOne({ _id: employeeId, organizationId, deletedAt: null });
  if (!employee) throw fail(404, 'Employee not found.');
  employee.kioskPin = null;
  await employee.save();
  return employee;
}

async function resolveEmployee(organizationId, { qrToken, employeeCode, pin }) {
  if (qrToken) {
    const employee = await Employee.findOne({ organizationId, kioskQrToken: qrToken, deletedAt: null });
    if (!employee) throw fail(404, 'Badge not recognized.');
    return employee;
  }
  if (employeeCode && pin) {
    const employee = await Employee.findOne({ organizationId, employeeCode, deletedAt: null }).select('+kioskPin');
    if (!employee || !employee.kioskPin || employee.kioskPin !== String(pin)) {
      throw fail(401, 'Employee code or PIN is incorrect.');
    }
    return employee;
  }
  throw fail(422, 'Scan a badge, or provide employee_code and pin.');
}

/** @returns {Promise<{employee, eventType: 'CHECK_IN'|'CHECK_OUT'}>} */
async function punch(organizationId, { qrToken, employeeCode, pin }, { io } = {}) {
  const employee = await resolveEmployee(organizationId, { qrToken, employeeCode, pin });
  const eventTimestamp = new Date();
  const eventType = await inferEventType(organizationId, employee._id, eventTimestamp);
  const dedupeKey = `kiosk:${employee._id}:${eventTimestamp.toISOString()}`;

  await ingestEvent(organizationId, {
    deviceEmployeeRef: employee.employeeCode,
    resolvedEmployeeId: employee._id,
    eventType,
    rawEvent: { source: 'KIOSK', matchedBy: qrToken ? 'qr' : 'pin' },
    source: 'KIOSK',
    dedupeKey,
    eventTimestamp,
  }, { io });

  return { employee, eventType };
}

module.exports = { generateBadge, setPin, clearPin, punch };
