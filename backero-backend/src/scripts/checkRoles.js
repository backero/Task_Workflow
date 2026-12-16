require('dotenv').config();
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

async function checkRoles() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    const User = mongoose.model('User', userSchema);

    // Get all unique roles
    const roles = await User.distinct('role');
    console.log('=== ALL ROLES IN DATABASE ===');
    console.log(roles);

    // Get managers/admins/supervisors
    console.log('\n=== USERS BY ROLE ===');
    for (const role of roles) {
      const count = await User.countDocuments({ role });
      const sample = await User.findOne({ role }).select('email phone name role');
      console.log(`\nRole: ${role} (Count: ${count})`);
      if (sample) {
        console.log(`  Sample: ${sample.email || sample.phone || 'no contact'}`);
      }
    }

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

checkRoles();
