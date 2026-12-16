require('dotenv').config();
const mongoose = require('mongoose');
const nodemailer = require('nodemailer');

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

// Client Schema
const clientSchema = new mongoose.Schema({
  _id: mongoose.Schema.Types.ObjectId,
  name: String,
  email: String,
  phone: String,
  status: String,
}, { collection: 'clients' });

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

async function sendNotification(type, data) {
  try {
    // Get admin and production manager emails
    const admins = await User.find({ role: 'admin' });
    const managers = await User.find({ role: 'production_manager' });

    const recipients = [
      ...admins.map(a => a.email),
      ...managers.map(m => m.email),
    ].filter(Boolean);

    if (!recipients.length) {
      console.log('[KYC Monitor] No admin/manager emails found');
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
        <p>⚠️ This client's KYC has been pending for over 7 days. Please follow up.</p>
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
    }

    for (const email of recipients) {
      await emailTransporter.sendMail({
        from: process.env.EMAIL_USER || 'backeroindia@gmail.com',
        to: email,
        subject,
        html: htmlContent,
      });
    }

    console.log(`[KYC Monitor] ✅ Notification sent: ${type}`);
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

async function runMonitoringCycle() {
  console.log(
    `\n[KYC Monitor] 📊 Cycle started at ${new Date().toLocaleString()}`
  );

  try {
    const stalledCount = await checkStalledKYCs();
    const returningCount = await checkReturningClients();

    console.log(
      `[KYC Monitor] ✅ Cycle complete: ${stalledCount} stalled, ${returningCount} returning`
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
  console.log(`[KYC Monitor] ⚠️ Stalled threshold: 7 days`);

  // Run immediately
  await runMonitoringCycle();

  // Then run every hour
  setInterval(runMonitoringCycle, CHECK_INTERVAL);
}

start().catch((error) => {
  console.error('[KYC Monitor] Fatal Error:', error);
  process.exit(1);
});
