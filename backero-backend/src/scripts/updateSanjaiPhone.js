require('dotenv').config();
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

async function updateSanjai() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    const User = mongoose.model('User', userSchema);

    console.log('=== SANJAI PHONE UPDATE OPTIONS ===\n');

    // Find Sanjai by name and phone
    const sanjai = await User.findOne({ phone: '9486919702' });

    if (!sanjai) {
      console.log('❌ Sanjai not found with phone 9486919702');
      process.exit(1);
    }

    console.log(`Found: ${sanjai.name || sanjai.email}`);
    console.log(`Current Phone: ${sanjai.phone}`);
    console.log(`\n⚠️ ISSUE: This number may not be registered with WhatsApp Business API\n`);

    console.log('📱 SOLUTIONS:\n');
    console.log('Option 1: Register 9486919702 with WhatsApp Business Account');
    console.log('         (Contact WhatsApp support or account admin)\n');

    console.log('Option 2: Use an alternate registered WhatsApp number');
    console.log('         (Add phone_whatsapp field to database)\n');

    // List working numbers
    const admins = await User.find({ role: 'admin' }).select('email phone');
    console.log('Known WORKING WhatsApp Numbers in System:');
    admins.forEach(a => {
      if (a.phone) console.log(`  ✅ ${a.phone}`);
    });

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

updateSanjai();
