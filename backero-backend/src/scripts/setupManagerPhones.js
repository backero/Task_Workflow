require('dotenv').config();
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

async function setupManagers() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    const User = mongoose.model('User', userSchema);

    console.log('=== CHECKING MANAGER USERS ===\n');

    const managers = await User.find({ role: 'manager' }).select('email phone name');

    console.log(`Total Managers: ${managers.length}\n`);

    let withPhone = 0;
    let withoutPhone = 0;

    console.log('Manager Status:');
    for (const manager of managers) {
      if (manager.phone) {
        console.log(`✅ ${manager.email || manager.name} → ${manager.phone}`);
        withPhone++;
      } else {
        console.log(`❌ ${manager.email || manager.name} → NO PHONE`);
        withoutPhone++;
      }
    }

    console.log(`\n📊 Summary: ${withPhone} with phone, ${withoutPhone} without phone`);

    if (withPhone > 0) {
      console.log(`\n✅ Ready to send WhatsApp alerts to ${withPhone} managers!`);
    } else {
      console.log('\n⚠️ No managers have phone numbers. Add them via dashboard.');
    }

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

setupManagers();
