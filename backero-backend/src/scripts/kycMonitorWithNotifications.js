require('dotenv').config();
const mongoose = require('mongoose');
const { createNotification, bulkCreateNotifications } = require('../services/notification.service');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';
const STALLED_THRESHOLD = 7 * 24 * 60 * 60 * 1000; // 7 days in ms
const CHECK_INTERVAL = 60 * 60 * 1000; // 1 hour

// Get models - use existing or create new
let KYC, Client, User;

function initModels() {
  // Try to get existing models, fallback to creating new ones
  try {
    KYC = mongoose.model('KYC');
  } catch {
    const kycSchema = new mongoose.Schema({
      clientId: String,
      clientName: String,
      email: String,
      phone: String,
      status: String,
      createdAt: Date,
      updatedAt: Date,
      verifiedAt: Date,
      rejectionReason: String,
    }, { collection: 'kycs' });
    KYC = mongoose.model('KYC', kycSchema);
  }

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

async function connectDB() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    initModels();
    console.log('[KYC Monitor] Connected to MongoDB');
  } catch (error) {
    console.error('[KYC Monitor] DB Connection Error:', error.message);
    setTimeout(connectDB, 5000);
  }
}

async function sendInAppNotification(type, data) {
  try {
    // Get all admins and managers
    const admins = await User.find({ role: 'admin' });
    const managers = await User.find({ role: 'manager' });

    const recipients = [
      ...admins.map(a => a._id),
      ...managers.map(m => m._id),
    ].filter(Boolean);

    if (recipients.length === 0) {
      console.log('[KYC Monitor] No admin/manager users found');
      return 0;
    }

    // Get organization ID from first user
    const firstUser = [...admins, ...managers][0];
    const organizationId = firstUser?.organizationId;

    if (!organizationId) {
      console.log('[KYC Monitor] No organization ID found');
      return 0;
    }

    // Format notification data
    let title, message, priority;

    if (type === 'stalled_kyc') {
      const { clientName, daysStalled, kycStatus } = data;
      title = `🔴 KYC STALLED - ${clientName}`;
      message = `Client: ${clientName}\nDays Stalled: ${daysStalled} days\nStatus: ${kycStatus}\n\nPlease follow up immediately.`;
      priority = 'high';
    } else if (type === 'long_time_client') {
      const { clientName, daysWithoutFollowup } = data;
      title = `⏰ FOLLOW-UP NEEDED - ${clientName}`;
      message = `Client: ${clientName}\nDays Without Contact: ${daysWithoutFollowup} days\n\nAction Required: Reach out and check requirements.`;
      priority = 'high';
    } else if (type === 'upcoming_client') {
      const { clientName, daysUntilVisit } = data;
      title = `📅 UPCOMING CLIENT - ${clientName}`;
      message = `Client: ${clientName}\nExpected Visit: In ${daysUntilVisit} days\n\nPrepare inventory and brief your team.`;
      priority = 'medium';
    } else if (type === 'returning_client') {
      const { clientName } = data;
      title = `✅ RETURNING CLIENT - ${clientName}`;
      message = `${clientName} is returning!\n\nConsider sending a welcome-back offer.`;
      priority = 'medium';
    }

    // Bulk create notifications for all recipients
    await bulkCreateNotifications(recipients, {
      organizationId,
      title,
      message,
      type: 'escalation',
      priority,
      channels: { inApp: true, whatsapp: false, email: false },
      metadata: { alertType: type, clientData: data },
    });

    console.log(
      `[KYC Monitor] 📱 In-App Notification sent: ${type} to ${recipients.length} users`
    );

    return recipients.length;
  } catch (error) {
    console.error('[KYC Monitor] Notification Error:', error.message);
    return 0;
  }
}

async function checkStalledKYCs() {
  try {
    const stalledThreshold = new Date(Date.now() - STALLED_THRESHOLD);
    const stalledKYCs = await KYC.find({
      status: { $in: ['pending', 'submitted'] },
      updatedAt: { $lt: stalledThreshold },
    }).limit(10);

    for (const kyc of stalledKYCs) {
      const daysStalled = Math.floor(
        (Date.now() - kyc.updatedAt.getTime()) / (1000 * 60 * 60 * 24)
      );
      console.log(`[KYC Monitor] 🔴 Stalled KYC: ${kyc.clientName} (${daysStalled} days)`);

      await sendInAppNotification('stalled_kyc', {
        clientName: kyc.clientName,
        daysStalled,
        kycStatus: kyc.status,
      });
    }

    return stalledKYCs.length;
  } catch (error) {
    console.error('[KYC Monitor] Stalled KYC Check Error:', error.message);
    return 0;
  }
}

async function checkLongTimeClientsWithoutFollowup() {
  try {
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const longTimeClients = await Client.find({
      status: 'active',
      $or: [
        { lastFollowupDate: { $lt: sevenDaysAgo } },
        { lastFollowupDate: { $exists: false }, createdAt: { $lt: sevenDaysAgo } }
      ]
    }).limit(20);

    for (const client of longTimeClients) {
      const referenceDate = client.lastFollowupDate || client.createdAt;
      if (!referenceDate) continue;
      const daysWithoutFollowup = Math.floor(
        (Date.now() - new Date(referenceDate).getTime()) /
        (1000 * 60 * 60 * 24)
      );

      console.log(
        `[KYC Monitor] ⏰ Long-time Client: ${client.name} (${daysWithoutFollowup} days)`
      );

      await sendInAppNotification('long_time_client', {
        clientName: client.name,
        daysWithoutFollowup,
      });
    }

    return longTimeClients.length;
  } catch (error) {
    console.error('[KYC Monitor] Long-time Client Check Error:', error.message);
    return 0;
  }
}

async function checkUpcomingClientsFromTrend() {
  try {
    const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    const upcomingClients = await Client.find({
      status: 'active',
      nextExpectedVisitDate: {
        $gte: new Date(),
        $lte: nextWeek,
      },
    }).limit(15);

    for (const client of upcomingClients) {
      if (!client.nextExpectedVisitDate) continue;
      const daysUntilVisit = Math.floor(
        (new Date(client.nextExpectedVisitDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24)
      );

      console.log(
        `[KYC Monitor] 📅 Upcoming Client: ${client.name} (in ${daysUntilVisit} days)`
      );

      await sendInAppNotification('upcoming_client', {
        clientName: client.name,
        daysUntilVisit,
      });
    }

    return upcomingClients.length;
  } catch (error) {
    console.error('[KYC Monitor] Upcoming Client Check Error:', error.message);
    return 0;
  }
}

async function runMonitoringCycle() {
  console.log(
    `\n[KYC Monitor] 📊 Cycle started at ${new Date().toLocaleString()}`
  );

  try {
    const stalledCount = await checkStalledKYCs();
    const longTimeCount = await checkLongTimeClientsWithoutFollowup();
    const upcomingCount = await checkUpcomingClientsFromTrend();

    console.log(
      `[KYC Monitor] ✅ Cycle complete: ${stalledCount} stalled | ${longTimeCount} long-time | ${upcomingCount} upcoming`
    );
  } catch (error) {
    console.error('[KYC Monitor] Cycle Error:', error.message);
  }
}

async function start() {
  await connectDB();

  console.log('[KYC Monitor] 🚀 KYC Monitoring System Started (In-App Notifications)');
  console.log(
    `[KYC Monitor] ⏱️ Checking every ${CHECK_INTERVAL / 60000} minutes`
  );
  console.log('─'.repeat(60));
  console.log('[KYC Monitor] 📋 MONITORING ENABLED FOR:');
  console.log('  ✓ Stalled KYC clients (> 7 days pending)');
  console.log('  ✓ Long-time clients without follow-up (> 7 days)');
  console.log('  ✓ Upcoming clients (expected in next 7 days)');
  console.log('─'.repeat(60));
  console.log('[KYC Monitor] 📱 Notifications sent to: All Admins & Managers (In-App)');
  console.log('[KYC Monitor] ⚡ Real-time updates via Socket.io');
  console.log('─'.repeat(60));

  // Run immediately
  await runMonitoringCycle();

  // Then run every hour
  setInterval(runMonitoringCycle, CHECK_INTERVAL);
}

start().catch((error) => {
  console.error('[KYC Monitor] Fatal Error:', error);
  process.exit(1);
});
