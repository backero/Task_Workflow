// Holiday calendar endpoints.
const { asyncHandler, sendSuccess } = require('../utils/helpers');
const rulesService = require('../services/attendanceRules.service');
const Employee = require('../models/Employee');
const whatsapp = require('../services/whatsapp.service');
const logger = require('../utils/logger');

exports.list = asyncHandler(async (req, res) => {
  const holidays = await rulesService.listHolidays(req.user.organizationId);
  sendSuccess(res, { holidays });
});

// Fire-and-forget — notifying every employee over WhatsApp is slow (one
// message at a time, see whatsapp.service.js#sendMessage) and isn't worth
// making the admin's "Add Holiday" click wait on; a failed send for one
// employee is logged and skipped rather than blocking the rest.
async function notifyEmployeesOfHoliday(organizationId, holiday) {
  const employees = await Employee.find({ organizationId, deletedAt: null, phone: { $ne: null } }).select('phone');
  for (const employee of employees) {
    try {
      // eslint-disable-next-line no-await-in-loop
      await whatsapp.sendHolidayAnnouncement(employee.phone, {
        name: holiday.name, date: holiday.date, isRecurringAnnually: holiday.isRecurringAnnually,
      });
    } catch (err) {
      logger.error(`[Holiday] WhatsApp notify failed for employee ${employee._id}: ${err.message}`);
    }
  }
}

exports.create = asyncHandler(async (req, res) => {
  const { name, date, is_recurring_annually: isRecurringAnnually } = req.body;
  const holiday = await rulesService.createHoliday(req.user.organizationId, req.user._id, {
    name, date: new Date(date), isRecurringAnnually,
  });
  notifyEmployeesOfHoliday(req.user.organizationId, holiday).catch((err) => logger.error(`[Holiday] notify batch failed: ${err.message}`));
  sendSuccess(res, { holiday }, 'Holiday created', 201);
});

exports.remove = asyncHandler(async (req, res) => {
  await rulesService.deleteHoliday(req.user.organizationId, req.user._id, req.params.id);
  sendSuccess(res, {}, 'Holiday deleted');
});
