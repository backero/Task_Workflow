require('dotenv').config();
const mongoose = require('mongoose');
const whatsappCloud = require('../services/whatsappCloud.service');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

let KYC, User;

function initModels() {
  try {
    KYC = mongoose.model('KYC');
  } catch {
    const kycSchema = new mongoose.Schema({}, { collection: 'kycs', strict: false });
    KYC = mongoose.model('KYC', kycSchema);
  }

  try {
    User = mongoose.model('User');
  } catch {
    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    User = mongoose.model('User', userSchema);
  }
}

async function sendStalledKycAlert() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    initModels();

    console.log('=== CHECKING STALLED KYCs ===\n');

    // Find stalled KYCs (> 7 days)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

    const stalledKycs = await KYC.find({
      status: { $in: ['pending', 'submitted'] },
      updatedAt: { $lt: sevenDaysAgo }
    }).sort({ updatedAt: 1 }).limit(50);

    console.log(`📊 Found ${stalledKycs.length} stalled KYCs\n`);

    if (stalledKycs.length === 0) {
      console.log('✅ All KYCs are up-to-date! No follow-ups needed.\n');
      process.exit(0);
    }

    // Group by severity
    const ninetyPlus = stalledKycs.filter(k => k.updatedAt < ninetyDaysAgo);
    const thirtyToNinety = stalledKycs.filter(k => k.updatedAt >= ninetyDaysAgo && k.updatedAt < thirtyDaysAgo);
    const sevenToThirty = stalledKycs.filter(k => k.updatedAt >= thirtyDaysAgo);

    console.log(`🔴 90+ days: ${ninetyPlus.length} KYCs`);
    console.log(`🟠 30-89 days: ${thirtyToNinety.length} KYCs`);
    console.log(`🟡 7-29 days: ${sevenToThirty.length} KYCs\n`);

    // Get admins and managers
    const managers = await User.find({
      role: { $in: ['admin', 'manager'] },
      phone: { $exists: true, $ne: null }
    }).select('email phone role name');

    console.log(`📱 Sending alerts to ${managers.length} people\n`);

    // Send WhatsApp to each manager
    for (const manager of managers) {
      let message = `🔴 *STALLED KYC ALERT - IMMEDIATE FOLLOW-UP REQUIRED*\n\n`;

      message += `Total stalled KYCs: *${stalledKycs.length}*\n`;
      message += `🔴 Critical (90+ days): ${ninetyPlus.length}\n`;
      message += `🟠 High (30-89 days): ${thirtyToNinety.length}\n`;
      message += `🟡 Medium (7-29 days): ${sevenToThirty.length}\n\n`;

      // Show top 10 critical
      message += `*TOP CRITICAL (90+ DAYS):*\n`;
      ninetyPlus.slice(0, 10).forEach((kyc, i) => {
        const days = Math.floor((Date.now() - kyc.updatedAt.getTime()) / (1000 * 60 * 60 * 24));
        message += `${i + 1}. ${kyc.clientName || 'Unknown'} - ${days} days\n`;
      });

      if (ninetyPlus.length > 10) {
        message += `... and ${ninetyPlus.length - 10} more critical KYCs\n`;
      }

      message += `\n🎯 *ACTION REQUIRED:*\n`;
      message += `✓ Contact these clients immediately\n`;
      message += `✓ Ask for missing documents\n`;
      message += `✓ Accelerate verification process\n`;
      message += `✓ Update status in system\n`;

      console.log(`📤 Sending to ${manager.email}...`);

      const sent = await whatsappCloud.sendText(manager.phone, message);

      if (sent) {
        console.log(`   ✅ Sent to ${manager.phone}\n`);
      } else {
        console.log(`   ❌ Failed to send to ${manager.phone}\n`);
      }
    }

    console.log('=== ALERT SUMMARY ===\n');
    console.log(`✅ Alerts sent: ${managers.length} managers`);
    console.log(`📊 Stalled KYCs: ${stalledKycs.length} requiring follow-up`);
    console.log(`\nTop 5 Most Stalled:`);
    stalledKycs.slice(0, 5).forEach((kyc, i) => {
      const days = Math.floor((Date.now() - kyc.updatedAt.getTime()) / (1000 * 60 * 60 * 24));
      console.log(`${i + 1}. ${kyc.clientName} - ${days} days (Status: ${kyc.status})`);
    });

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

sendStalledKycAlert();
