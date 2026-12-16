require('dotenv').config();
const mongoose = require('mongoose');
const whatsappCloud = require('../services/whatsappCloud.service');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';
const CHECK_INTERVAL = 60 * 60 * 1000; // 1 hour

let Lead, User;

function initModels() {
  try {
    Lead = mongoose.model('Lead');
  } catch {
    const leadSchema = new mongoose.Schema({}, { collection: 'leads', strict: false });
    Lead = mongoose.model('Lead', leadSchema);
  }

  try {
    User = mongoose.model('User');
  } catch {
    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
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
    console.log('[Leads Monitor] Connected to MongoDB');
  } catch (error) {
    console.error('[Leads Monitor] DB Connection Error:', error.message);
    setTimeout(connectDB, 5000);
  }
}

async function checkStalledLeads() {
  try {
    console.log('\n[Leads Monitor] 📊 Checking stalled leads...');

    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
    const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);

    // Get stalled leads
    const stalledLeads = await Lead.find({
      status: 'active',
      lastContactDate: { $lt: sevenDaysAgo },
    });

    console.log(`[Leads Monitor] Found ${stalledLeads.length} stalled leads\n`);

    // Group by organization
    const leadsByOrg = {};
    for (const lead of stalledLeads) {
      if (!leadsByOrg[lead.organizationId]) {
        leadsByOrg[lead.organizationId] = [];
      }
      leadsByOrg[lead.organizationId].push(lead);
    }

    // Send notifications per organization
    for (const [orgId, leads] of Object.entries(leadsByOrg)) {
      const managers = await User.find({
        organizationId: orgId,
        role: { $in: ['admin', 'manager'] },
        phone: { $exists: true, $ne: null },
      });

      for (const manager of managers) {
        // Count by time bracket
        const thirtyPlusDays = leads.filter(l => l.lastContactDate < thirtyDaysAgo).length;
        const sevenToThirtyDays = leads.length - thirtyPlusDays;

        let message = `🔴 *STALLED LEADS ALERT*\n\n`;
        message += `Total leads without contact: *${leads.length}*\n`;
        message += `🔴 30+ days: ${thirtyPlusDays} leads\n`;
        message += `🟠 7-29 days: ${sevenToThirtyDays} leads\n\n`;

        // Show top 5 stalled
        message += `*Top Stalled Leads:*\n`;
        leads.sort((a, b) => a.lastContactDate - b.lastContactDate).slice(0, 5).forEach((lead, i) => {
          const daysStalled = Math.floor((Date.now() - lead.lastContactDate.getTime()) / (1000 * 60 * 60 * 24));
          message += `${i + 1}. ${lead.name} (${daysStalled} days) - Stage: ${lead.stage}\n`;
        });

        message += `\n🎯 ACTION: Follow up immediately on these leads`;

        await whatsappCloud.sendText(manager.phone, message).catch(err => {
          console.error(`[Leads Monitor] WhatsApp failed for ${manager.phone}: ${err.message}`);
        });

        console.log(`[Leads Monitor] ✅ Alert sent to ${manager.phone || manager.email}`);
      }
    }

    return stalledLeads.length;
  } catch (error) {
    console.error('[Leads Monitor] Error:', error.message);
    return 0;
  }
}

async function runMonitoringCycle() {
  console.log(`\n[Leads Monitor] 📊 Cycle started at ${new Date().toLocaleString()}`);

  try {
    const stalledCount = await checkStalledLeads();
    console.log(`[Leads Monitor] ✅ Cycle complete: ${stalledCount} stalled leads checked`);
  } catch (error) {
    console.error('[Leads Monitor] Cycle Error:', error.message);
  }
}

async function start() {
  await connectDB();

  console.log('[Leads Monitor] 🚀 Leads Monitoring System Started');
  console.log(
    `[Leads Monitor] ⏱️ Checking every ${CHECK_INTERVAL / 60000} minutes`
  );
  console.log('─'.repeat(60));
  console.log('[Leads Monitor] 📋 MONITORING:');
  console.log('  ✓ Stalled leads (> 7 days without contact)');
  console.log('  ✓ Auto-alerts to managers via WhatsApp');
  console.log('  ✓ Grouped by severity (7-29 days vs 30+ days)');
  console.log('─'.repeat(60));

  // Run immediately
  await runMonitoringCycle();

  // Then run every hour
  setInterval(runMonitoringCycle, CHECK_INTERVAL);
}

start().catch((error) => {
  console.error('[Leads Monitor] Fatal Error:', error);
  process.exit(1);
});
