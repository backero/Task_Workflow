require('dotenv').config();
const mongoose = require('mongoose');
const { createNotification, bulkCreateNotifications } = require('../services/notification.service');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

let Client, User;

function initModels() {
  try {
    Client = mongoose.model('Client');
  } catch {
    const clientSchema = new mongoose.Schema({
      name: String,
      email: String,
      phone: String,
      status: String,
      createdAt: Date,
      lastFollowupDate: Date,
      nextExpectedVisitDate: Date,
    }, { collection: 'clients' });
    Client = mongoose.model('Client', clientSchema);
  }

  try {
    User = mongoose.model('User');
  } catch {
    const userSchema = new mongoose.Schema({
      email: String,
      role: String,
      organizationId: mongoose.Schema.Types.ObjectId,
    }, { collection: 'users' });
    User = mongoose.model('User', userSchema);
  }
}

async function sendFollowupAlert() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    initModels();

    console.log('=== SENDING FOLLOW-UP ALERTS ===\n');

    // Get all admins and production managers
    const admins = await User.find({ role: 'admin' });
    const managers = await User.find({ role: 'manager' });

    const recipients = [
      ...admins.map(a => a._id),
      ...managers.map(m => m._id),
    ].filter(Boolean);

    console.log(`📱 Alert Recipients: ${recipients.length} people`);
    console.log(`   - Admins: ${admins.length}`);
    console.log(`   - Managers: ${managers.length}\n`);

    if (recipients.length === 0) {
      console.log('❌ No recipients found');
      process.exit(1);
    }

    // Get organization ID
    const firstUser = [...admins, ...managers][0];
    const organizationId = firstUser?.organizationId;

    if (!organizationId) {
      console.log('⚠️ No organization ID found, using default');
    }

    // Find all clients needing follow-up
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

    // 7+ days
    const sevenPlus = await Client.find({
      status: 'active',
      $or: [
        { lastFollowupDate: { $lt: sevenDaysAgo } },
        { lastFollowupDate: { $exists: false }, createdAt: { $lt: sevenDaysAgo } }
      ]
    }).sort({ lastFollowupDate: 1 });

    // 30+ days
    const thirtyPlus = sevenPlus.filter(c => {
      const days = Math.floor(
        (Date.now() - (c.lastFollowupDate?.getTime() || c.createdAt.getTime())) /
        (1000 * 60 * 60 * 24)
      );
      return days >= 30;
    });

    // 90+ days
    const ninetyPlus = sevenPlus.filter(c => {
      const days = Math.floor(
        (Date.now() - (c.lastFollowupDate?.getTime() || c.createdAt.getTime())) /
        (1000 * 60 * 60 * 24)
      );
      return days >= 90;
    });

    console.log(`\n📊 Clients Needing Follow-up:`);
    console.log(`   🔴 90+ days: ${ninetyPlus.length} clients`);
    console.log(`   🟠 30-89 days: ${thirtyPlus.length - ninetyPlus.length} clients`);
    console.log(`   🟡 7-29 days: ${sevenPlus.length - thirtyPlus.length} clients`);
    console.log(`   Total: ${sevenPlus.length} clients\n`);

    if (sevenPlus.length === 0) {
      console.log('✅ All clients are up-to-date! No follow-ups needed.');
      process.exit(0);
    }

    // Build notification message
    let message = `🔴 *CLIENTS NEEDING IMMEDIATE FOLLOW-UP*\n\n`;

    if (ninetyPlus.length > 0) {
      message += `*CRITICAL (90+ days):* ${ninetyPlus.length} clients\n`;
      ninetyPlus.slice(0, 10).forEach((c, i) => {
        const days = Math.floor(
          (Date.now() - (c.lastFollowupDate?.getTime() || c.createdAt.getTime())) /
          (1000 * 60 * 60 * 24)
        );
        message += `${i + 1}. ${c.name} (${days} days)\n`;
      });
      if (ninetyPlus.length > 10) message += `... and ${ninetyPlus.length - 10} more\n`;
      message += '\n';
    }

    if (thirtyPlus.length - ninetyPlus.length > 0) {
      message += `*HIGH PRIORITY (30-89 days):* ${thirtyPlus.length - ninetyPlus.length} clients\n`;
      thirtyPlus.filter(c => {
        const days = Math.floor(
          (Date.now() - (c.lastFollowupDate?.getTime() || c.createdAt.getTime())) /
          (1000 * 60 * 60 * 24)
        );
        return days >= 30 && days < 90;
      }).slice(0, 10).forEach((c, i) => {
        const days = Math.floor(
          (Date.now() - (c.lastFollowupDate?.getTime() || c.createdAt.getTime())) /
          (1000 * 60 * 60 * 24)
        );
        message += `${i + 1}. ${c.name} (${days} days)\n`;
      });
      message += '\n';
    }

    message += `\n🎯 *ACTION REQUIRED:*\n`;
    message += `✓ Follow up with these clients\n`;
    message += `✓ Check their status\n`;
    message += `✓ Send updates/offers\n`;
    message += `✓ Update follow-up date\n`;

    // Send notification to all recipients
    console.log('📤 Sending notifications to all recipients...\n');

    await bulkCreateNotifications(recipients, {
      organizationId,
      title: `🔴 ${sevenPlus.length} Clients Need Follow-up`,
      message,
      type: 'escalation',
      priority: 'high',
      channels: { inApp: true, whatsapp: false, email: false },
      metadata: {
        alertType: 'mass_followup',
        totalClients: sevenPlus.length,
        critical90: ninetyPlus.length,
        high30: thirtyPlus.length - ninetyPlus.length,
      },
    });

    console.log(`✅ Notifications sent to ${recipients.length} users!\n`);
    console.log(`📱 Check Backero workflow app for detailed alerts`);
    console.log(`⏰ Automated hourly checks are enabled`);

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

sendFollowupAlert();
