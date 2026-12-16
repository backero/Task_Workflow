require('dotenv').config();
const mongoose = require('mongoose');
const whatsappCloud = require('../services/whatsappCloud.service');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

async function sendUrgentAlerts() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    console.log('=== URGENT CLIENT FOLLOW-UP ALERT SYSTEM ===\n');

    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    const clientSchema = new mongoose.Schema({}, { collection: 'clients', strict: false });

    const User = mongoose.model('User', userSchema);
    const Client = mongoose.model('Client', clientSchema);

    // Get admin and manager phone numbers
    const admins = await User.find({ role: 'admin' }).select('phone');
    const managers = await User.find({ role: 'manager' }).select('phone');

    const recipients = [
      ...admins.map(a => a.phone),
      ...managers.map(m => m.phone),
    ].filter(Boolean);

    console.log(`📱 Alert Recipients: ${recipients.length} people`);
    recipients.forEach(r => console.log(`   ✅ ${r}`));
    console.log('');

    // Find clients with old follow-up dates (> 7 days)
    const sevenDaysAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);

    const needFollowup = await Client.find({
      status: 'active',
      $or: [
        { lastFollowupDate: { $lt: sevenDaysAgo } },
        { lastFollowupDate: { $exists: false }, createdAt: { $lt: sevenDaysAgo } }
      ]
    }).limit(50);

    console.log(`\n🔍 Found ${needFollowup.length} clients needing follow-up\n`);

    if (needFollowup.length === 0) {
      console.log('✅ All clients are up-to-date! No follow-ups needed.');
      process.exit(0);
    }

    // Send alerts
    let alertsSent = 0;
    for (const client of needFollowup) {
      const daysWithoutFollowup = Math.floor(
        (Date.now() - (client.lastFollowupDate?.getTime() || client.createdAt.getTime())) /
        (1000 * 60 * 60 * 24)
      );

      const message = `⏰ *CLIENT NEEDS FOLLOW-UP*

Client: *${client.name || 'Unknown'}*
Email: ${client.email || 'N/A'}
Phone: ${client.phone || 'N/A'}

Days Without Contact: *${daysWithoutFollowup} days* 🔴
Status: ${client.status}

🎯 ACTION REQUIRED:
✓ Reach out immediately
✓ Check their requirements
✓ Send offer/update
✓ Update follow-up date`;

      // Send to all recipients
      for (const phone of recipients) {
        try {
          const sent = await whatsappCloud.sendText(phone, message);
          if (sent) {
            alertsSent++;
            console.log(`✅ Alert sent to ${phone}`);
          }
        } catch (err) {
          console.error(`❌ Failed to send to ${phone}: ${err.message}`);
        }
      }

      console.log(`   Client: ${client.name} (${daysWithoutFollowup} days)\n`);
    }

    console.log(`\n📊 Summary:`);
    console.log(`   Total Clients: ${needFollowup.length}`);
    console.log(`   Total Alerts Sent: ${alertsSent}`);
    console.log(`   Recipients: ${recipients.length}`);
    console.log(`\n✅ Urgent alerts completed!`);

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

sendUrgentAlerts();
