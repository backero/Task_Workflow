const QRCode = require('qrcode');
const { asyncHandler, sendSuccess, sendError } = require('../utils/helpers');
const service = require('../services/employeeKiosk.service');

exports.generateBadge = asyncHandler(async (req, res) => {
  const employee = await service.generateBadge(req.user.organizationId, req.params.id);
  const qrImage = await QRCode.toDataURL(employee.kioskQrToken, { width: 300, margin: 2 });
  sendSuccess(res, { kiosk_qr_token: employee.kioskQrToken, qr_image: qrImage }, 'Badge generated');
});

exports.setPin = asyncHandler(async (req, res) => {
  const { pin } = req.body;
  await service.setPin(req.user.organizationId, req.params.id, pin);
  sendSuccess(res, {}, 'PIN set');
});

exports.clearPin = asyncHandler(async (req, res) => {
  await service.clearPin(req.user.organizationId, req.params.id);
  sendSuccess(res, {}, 'PIN cleared');
});

exports.punch = asyncHandler(async (req, res) => {
  const { qr_token: qrToken, employee_code: employeeCode, pin } = req.body;
  if (!qrToken && !(employeeCode && pin)) {
    return sendError(res, 'qr_token, or employee_code and pin, is required.', 422);
  }
  const { employee, eventType } = await service.punch(
    req.user.organizationId, { qrToken, employeeCode, pin }, { io: req.app.get('io') },
  );
  sendSuccess(res, {
    employee_code: employee.employeeCode, full_name: employee.fullName, event_type: eventType, timestamp: new Date(),
  }, eventType === 'CHECK_IN' ? `Checked in — ${employee.fullName}` : `Checked out — ${employee.fullName}`);
});
