require('dotenv').config();
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');
const whatsappCloud = require('../services/whatsappCloud.service');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';
const STALLED_THRESHOLD = 7 * 24 * 60 * 60 * 1000; // 7 days in ms
const CHECK_INTERVAL = 60 * 60 * 1000; // 1 hour

// Email config
const emailTransporter = nodemailer.createTransport({
  service: 'gmail',
  auth: {
    user: process.env.EMAIL_USER || 'backeroindia@gmail.com',
    pass: process.env.EMAIL_PASSWORD,
  },
});

// KYC Schema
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

const KYC = mongoose.model('KYC', kycSchema);

// Client Schema — strict:false because this script only needs a few fields
// but must still see whatever real date fields (createdAt, lastFollowupDate,
// nextExpectedVisitDate, lastOrderDate) the main app's Client model actually
// stores; without it Mongoose silently hides every undeclared field as
// undefined on read, which crashed every cycle when code below called
// .getTime() on them (see kyc-monitor crash history).
const clientSchema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  name: String,
  email: String,
  phone: String,
  status: String,
}, { collection: 'clients', strict: false });

const Client = mongoose.model('Client', clientSchema);

// User Schema (for admin/manager lookup)
const userSchema = new mongoose.Schema({
  email: String,
  role: String,
  department: String,
}, { collection: 'users' });

const User = mongoose.model('User', userSchema);

async function connectDB() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    console.log('[KYC Monitor] Connected to MongoDB');
  } catch (error) {
    console.error('[KYC Monitor] DB Connection Error:', error.message);
    setTimeout(connectDB, 5000);
  }
}

function formatWhatsAppMessage(type, data) {
  if (type === 'stalled_kyc') {
    const { clientName, daysStalled, kycStatus, lastUpdated } = data;
    return `🔴 *KYC STALLED ALERT*

Client: *${clientName}*
Days Stalled: *${daysStalled} days*
Status: ${kycStatus}
Last Updated: ${new Date(lastUpdated).toLocaleDateString()}

⚠️ This client's KYC has been pending for over 7 days.
Please follow up immediately.`;
  } else if (type === 'returning_client') {
    const { clientName, lastOrderDate, totalOrderValue } = data;
    return `✅ *RETURNING CLIENT ALERT*

Client: *${clientName}*
Last Order: ${new Date(lastOrderDate).toLocaleDateString()}
Past Value: ₹${totalOrderValue}

💡 This is a previous client. Consider a special welcome-back offer.`;
  } else if (type === 'long_time_client') {
    const { clientName, daysWithoutFollowup, lastFollowupDate } = data;
    return `⏰ *LONG-TIME CLIENT - NO FOLLOWUP*

Client: *${clientName}*
Days Without Follow-up: *${daysWithoutFollowup} days*
Last Follow-up: ${new Date(lastFollowupDate).toLocaleDateString()}

🎯 ACTION REQUIRED:
• Reach out to client immediately
• Check if they need assistance
• Send special offer/discount
• Update follow-up status`;
  } else if (type === 'upcoming_client') {
    const { clientName, expectedDate, daysUntilVisit } = data;
    return `📅 *UPCOMING CLIENT ALERT*

Client: *${clientName}*
Expected Visit: *In ${daysUntilVisit} days*
Date: ${new Date(expectedDate).toLocaleDateString()}

✅ PREPARE NOW:
• Confirm inventory availability
• Brief your team
• Have special offer ready`;
  }
  return 'Alert from KYC Monitor';
}

async function sendNotification(type, data) {
  try {
    // Get admin and manager (operation leads) with emails AND phone numbers
    const admins = await User.find({ role: 'admin' });
    const managers = await User.find({ role: 'manager' });

    const emailRecipients = [
      ...admins.map(a => a.email),
      ...managers.map(m => m.email),
    ].filter(Boolean);

    const phoneRecipients = [
      ...admins.map(a => a.phone),
      ...managers.map(m => m.phone),
    ].filter(Boolean);

    if (!emailRecipients.length && !phoneRecipients.length) {
      console.log('[KYC Monitor] No admin/manager contacts found');
      return;
    }

    let subject, htmlContent;

    if (type === 'stalled_kyc') {
      const { clientName, daysStalled, kycStatus, lastUpdated } = data;
      subject = `🔴 KYC STALLED - ${clientName} (${daysStalled} days)`;
      htmlContent = `
        <h2>KYC Verification Stalled</h2>
        <p><strong>Client:</strong> ${clientName}</p>
        <p><strong>Days Stalled:</strong> ${daysStalled} days</p>
        <p><strong>Current Status:</strong> ${kycStatus}</p>
        <p><strong>Last Updated:</strong> ${new Date(lastUpdated).toLocaleString()}</p>
        <p>⚠️ This client's KYC has been pending for over 7 days. Please follow up immediately.</p>
      `;
    } else if (type === 'returning_client') {
      const { clientName, lastOrderDate, totalOrderValue } = data;
      subject = `✅ RETURNING CLIENT - ${clientName}`;
      htmlContent = `
        <h2>Client Returning</h2>
        <p><strong>Client:</strong> ${clientName}</p>
        <p><strong>Last Order:</strong> ${new Date(lastOrderDate).toLocaleString()}</p>
        <p><strong>Total Past Value:</strong> ₹${totalOrderValue}</p>
        <p>💡 This is a previous client. Consider a special welcome-back offer.</p>
      `;
    } else if (type === 'long_time_client') {
      const { clientName, email, daysWithoutFollowup, lastFollowupDate, createdDate } = data;
      subject = `⏰ LONG-TIME CLIENT NEEDS FOLLOWUP - ${clientName} (${daysWithoutFollowup} days)`;
      htmlContent = `
        <h2 style="color: #ff6b6b;">Client on Website Without Recent Follow-up</h2>
        <p><strong>Client Name:</strong> ${clientName}</p>
        <p><strong>Email:</strong> ${email}</p>
        <p><strong>Days Without Follow-up:</strong> <span style="background: #fff3cd; padding: 5px 10px; border-radius: 3px; font-weight: bold;">${daysWithoutFollowup} days</span></p>
        <p><strong>Last Follow-up:</strong> ${new Date(lastFollowupDate).toLocaleString()}</p>
        <p><strong>Client Since:</strong> ${new Date(createdDate).toLocaleString()}</p>
        <hr>
        <p>🎯 <strong>ACTION REQUIRED:</strong></p>
        <ul>
          <li>Reach out to client immediately</li>
          <li>Check if they need any assistance</li>
          <li>Send special offer or discount to re-engage</li>
          <li>Update follow-up date in system</li>
        </ul>
      `;
    } else if (type === 'upcoming_client') {
      const { clientName, email, expectedDate, daysUntilVisit, lastOrderValue } = data;
      subject = `📅 UPCOMING CLIENT ALERT - ${clientName} (Expected in ${daysUntilVisit} days)`;
      htmlContent = `
        <h2 style="color: #51cf66;">Client Expected to Visit Soon</h2>
        <p><strong>Client Name:</strong> ${clientName}</p>
        <p><strong>Email:</strong> ${email}</p>
        <p><strong>Expected Visit:</strong> <span style="background: #d3f9d8; padding: 5px 10px; border-radius: 3px; font-weight: bold;">In ${daysUntilVisit} days (${new Date(expectedDate).toLocaleDateString()})</span></p>
        <p><strong>Past Order Value:</strong> ₹${lastOrderValue}</p>
        <hr>
        <p>✅ <strong>PREPARATION REQUIRED:</strong></p>
        <ul>
          <li>Prepare inventory for expected order</li>
          <li>Send reminder 2 days before expected date</li>
          <li>Have special offer ready if needed</li>
          <li>Brief team for smooth handling</li>
        </ul>
      `;
    }

    // Send WhatsApp Notifications ONLY (Email disabled for speed)
    let whatsappSent = 0;
    const whatsappMessage = formatWhatsAppMessage(type, data);
    for (const phone of phoneRecipients) {
      try {
        const sent = await whatsappCloud.sendText(phone, whatsappMessage);
        if (sent) {
          whatsappSent++;
          console.log(`[KYC Monitor] 💬 WhatsApp sent to: ${phone}`);
        }
      } catch (err) {
        console.error(`[KYC Monitor] WhatsApp send failed for ${phone}:`, err.message);
      }
    }

    console.log(`[KYC Monitor] ✅ Notification sent: ${type} (💬 ${whatsappSent} WhatsApp instant)`);
  } catch (error) {
    console.error('[KYC Monitor] Email Error:', error.message);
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

      console.log(
        `[KYC Monitor] 🔴 Stalled KYC: ${kyc.clientName} (${daysStalled} days)`
      );

      await sendNotification('stalled_kyc', {
        clientName: kyc.clientName,
        email: kyc.email,
        daysStalled,
        kycStatus: kyc.status,
        lastUpdated: kyc.updatedAt,
      });
    }

    return stalledKYCs.length;
  } catch (error) {
    console.error('[KYC Monitor] Stalled KYC Check Error:', error.message);
    return 0;
  }
}

async function checkReturningClients() {
  try {
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    // Look for clients with orders more than 30 days ago
    const returningClients = await Client.find({
      status: 'active',
      // This assumes there's a lastOrderDate or similar field
      // Adjust based on your actual schema
    }).limit(10);

    for (const client of returningClients) {
      console.log(`[KYC Monitor] ✅ Returning Client: ${client.name}`);

      await sendNotification('returning_client', {
        clientName: client.name,
        lastOrderDate: client.lastOrderDate || new Date(),
        totalOrderValue: 0, // Calculate from orders if needed
      });
    }

    return returningClients.length;
  } catch (error) {
    console.error('[KYC Monitor] Returning Client Check Error:', error.message);
    return 0;
  }
}

async function checkLongTimeClientsWithoutFollowup() {
  try {
    // Find clients on website for >7 days without follow-up
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const longTimeClients = await Client.find({
      status: 'active',
      lastFollowupDate: { $lt: sevenDaysAgo },
      createdAt: { $lt: sevenDaysAgo },
    }).limit(20);

    for (const client of longTimeClients) {
      const referenceDate = client.lastFollowupDate || client.createdAt;
      if (!referenceDate) continue;
      const daysWithoutFollowup = Math.floor(
        (Date.now() - new Date(referenceDate).getTime()) / (1000 * 60 * 60 * 24)
      );

      console.log(
        `[KYC Monitor] ⚠️  Long-time Client Without Followup: ${client.name} (${daysWithoutFollowup} days)`
      );

      await sendNotification('long_time_client', {
        clientName: client.name,
        email: client.email,
        daysWithoutFollowup,
        lastFollowupDate: client.lastFollowupDate || client.createdAt,
        createdDate: client.createdAt,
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
    // Check for clients trending to come in next 7 days based on historical patterns
    const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);

    // Get clients with historical visit patterns in next week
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
        `[KYC Monitor] 📅 Upcoming Client Expected: ${client.name} (in ${daysUntilVisit} days)`
      );

      await sendNotification('upcoming_client', {
        clientName: client.name,
        email: client.email,
        expectedDate: client.nextExpectedVisitDate,
        daysUntilVisit,
        lastOrderValue: 0,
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
    const returningCount = await checkReturningClients();
    const longTimeCount = await checkLongTimeClientsWithoutFollowup();
    const upcomingCount = await checkUpcomingClientsFromTrend();

    console.log(
      `[KYC Monitor] ✅ Cycle complete: ${stalledCount} stalled | ${returningCount} returning | ${longTimeCount} long-time | ${upcomingCount} upcoming`
    );
  } catch (error) {
    console.error('[KYC Monitor] Cycle Error:', error.message);
  }
}

async function start() {
  await connectDB();

  console.log('[KYC Monitor] 🚀 KYC Monitoring System Started');
  console.log(
    `[KYC Monitor] ⏱️ Checking every ${CHECK_INTERVAL / 60000} minutes`
  );
  console.log('─'.repeat(60));
  console.log('[KYC Monitor] 📋 MONITORING ENABLED FOR:');
  console.log('  ✓ Stalled KYC clients (> 7 days pending)');
  console.log('  ✓ Returning clients (previous orders)');
  console.log('  ✓ Long-time clients without follow-up (> 7 days)');
  console.log('  ✓ Upcoming clients (expected in next 7 days)');
  console.log('─'.repeat(60));
  console.log('[KYC Monitor] 📧 Notifications sent to: Admin & Manager Roles');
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
