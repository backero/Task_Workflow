require('dotenv').config();
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

let Notification, User;

function initModels() {
  try {
    Notification = mongoose.model('Notification');
  } catch {
    const notifSchema = new mongoose.Schema({}, { collection: 'notifications', strict: false });
    Notification = mongoose.model('Notification', notifSchema);
  }

  try {
    User = mongoose.model('User');
  } catch {
    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    User = mongoose.model('User', userSchema);
  }
}

async function checkNotifs() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });
    initModels();

    console.log('=== CHECKING NOTIFICATIONS ===\n');

    // Get latest notifications
    const recentNotifs = await Notification.find()
      .sort({ createdAt: -1 })
      .limit(20)
      .select('title type priority isRead recipient createdAt');

    console.log(`📊 Total notifications in database: ${await Notification.countDocuments()}\n`);

    if (recentNotifs.length === 0) {
      console.log('❌ NO notifications found!\n');
    } else {
      console.log(`✅ Found ${recentNotifs.length} recent notifications:\n`);

      for (const notif of recentNotifs) {
        const user = await User.findById(notif.recipient).select('email role');
        const readStatus = notif.isRead ? '✅ Read' : '🆕 Unread';

        console.log(`${readStatus}`);
        console.log(`  Title: ${notif.title}`);
        console.log(`  Type: ${notif.type}`);
        console.log(`  Priority: ${notif.priority}`);
        console.log(`  Recipient: ${user?.email || 'Unknown'} (${user?.role})`);
        console.log(`  Created: ${new Date(notif.createdAt).toLocaleString()}\n`);
      }
    }

    // Check if any recent notifications were created
    const last5min = new Date(Date.now() - 5 * 60 * 1000);
    const recent = await Notification.countDocuments({ createdAt: { $gte: last5min } });
    console.log(`\n📱 Notifications created in last 5 mins: ${recent}`);

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

checkNotifs();
