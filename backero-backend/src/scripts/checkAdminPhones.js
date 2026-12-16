require('dotenv').config();
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

async function checkPhones() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    const User = mongoose.model('User', userSchema);

    console.log('=== ADMIN USERS ===');
    const admins = await User.find({ role: 'admin' }).select('email phone role name');
    console.log(JSON.stringify(admins, null, 2));

    console.log('\n=== PRODUCTION MANAGERS ===');
    const managers = await User.find({ role: 'production_manager' }).select('email phone role name');
    console.log(JSON.stringify(managers, null, 2));

    // Update admins with phone if missing
    console.log('\n=== UPDATING MISSING PHONE NUMBERS ===');
    for (const admin of admins) {
      if (!admin.phone) {
        console.log(`Admin ${admin.name} (${admin.email}) has no phone. Add via dashboard.`);
      }
    }

    for (const manager of managers) {
      if (!manager.phone) {
        console.log(`Manager ${manager.name} (${manager.email}) has no phone. Add via dashboard.`);
      }
    }

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

checkPhones();
