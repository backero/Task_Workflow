const { asyncHandler, sendSuccess } = require('../utils/helpers');
const { getAutomationHealth } = require('../services/automationHealth.service');

exports.status = asyncHandler(async (req, res) => {
  const health = await getAutomationHealth(req.user.organizationId);
  sendSuccess(res, health);
});
