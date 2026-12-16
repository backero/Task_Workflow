require('dotenv').config();
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

async function setupPhones() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    const userSchema = new mongoose.Schema({}, { collection: 'users', strict: false });
    const User = mongoose.model('User', userSchema);

    console.log('=== UPDATING PHONE NUMBERS ===\n');

    // Update rdmbackero@gmail.com with phone number
    const result1 = await User.updateOne(
      { email: 'rdmbackero@gmail.com' },
      { phone: '9486825703', role: 'manager' }
    );

    if (result1.modifiedCount > 0) {
      console.log('✅ Updated rdmbackero@gmail.com');
      console.log('   Phone: 9486825703');
      console.log('   Role: manager\n');
    }

    // Find and update Sanjai if exists
    const sanjai = await User.findOne({ email: { $regex: 'sanjai', $options: 'i' } });
    if (sanjai) {
      const updated = await User.updateOne(
        { _id: sanjai._id },
        { phone: '9486825703', role: 'manager' }
      );
      console.log(`✅ Updated ${sanjai.email}`);
      console.log('   Phone: 9486825703');
      console.log('   Role: manager\n');
    }

    // List all managers
    console.log('=== ALL MANAGERS (Updated) ===\n');
    const managers = await User.find({ role: 'manager' }).select('email phone name role');
    managers.forEach(m => {
      const hasPhone = m.phone ? '✅' : '❌';
      console.log(`${hasPhone} ${m.email || m.name || 'Unknown'} → ${m.phone || 'NO PHONE'}`);
    });

    console.log(`\n📊 Total Managers: ${managers.length}`);
    const withPhone = managers.filter(m => m.phone).length;
    console.log(`📱 With Phone Numbers: ${withPhone}`);

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

setupPhones();
