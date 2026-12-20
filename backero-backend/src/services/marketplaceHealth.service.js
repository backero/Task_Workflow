const MarketplaceSellerSnapshot = require('../models/MarketplaceSellerSnapshot');
const User = require('../models/User');
const Organization = require('../models/Organization');
const Notification = require('../models/Notification');
const { createNotification } = require('./notification.service');
const { ROLES, DEPARTMENTS } = require('../utils/constants');

const PLATFORMS = ['amazon', 'flipkart', 'meesho', 'snapdeal'];
const todayInIst = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });

async function alertMissingMarketplaceCaptures(io) {
  const today = todayInIst();
  // Start with all active organisations, not just organisations that already
  // have a snapshot. Otherwise a newly connected seller account that fails
  // before its first successful capture is silently skipped forever.
  const organizations = await Organization.find({ isActive: true }).select('_id').lean();
  for (const organization of organizations) {
    const organizationId = organization._id;
    const found = await MarketplaceSellerSnapshot.distinct('platform', { organizationId, date: today });
    const missing = PLATFORMS.filter((platform) => !found.includes(platform));
    if (!missing.length) continue;
    const alreadyAlerted = await Notification.exists({ organizationId, 'metadata.kind': 'marketplace_capture_missing', 'metadata.date': today });
    if (alreadyAlerted) continue;
    const recipients = await User.find({
      organizationId,
      isActive: true,
      $or: [
        { role: { $in: [ROLES.ADMIN, ROLES.FOUNDER, ROLES.CHAIRMAN, ROLES.SUPER_ADMIN] } },
        { role: ROLES.MANAGER, department: DEPARTMENTS.MARKETPLACE },
      ],
    }).select('_id');
    await Promise.all(recipients.map((recipient) => createNotification({
      organizationId, recipient: recipient._id, type: 'system', priority: 'high',
      title: 'Marketplace daily capture needs attention',
      message: `No real ${missing.join(', ')} capture was saved for ${today}. Sign in or restore the affected seller session.`,
      // A missing daily seller capture blocks truthful history and Sheets
      // exports, so surface it through WhatsApp as well as the in-app bell.
      actionUrl: '/departments/marketplace', channels: { inApp: true, whatsapp: true },
      metadata: { kind: 'marketplace_capture_missing', date: today, missing },
    }, io)));
  }
}

module.exports = { alertMissingMarketplaceCaptures };
