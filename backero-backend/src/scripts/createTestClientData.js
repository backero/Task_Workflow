require('dotenv').config();
const mongoose = require('mongoose');

const MONGODB_URI = process.env.MONGODB_URI || 'mongodb://localhost/backero';

async function createTestClients() {
  try {
    await mongoose.connect(MONGODB_URI, {
      useNewUrlParser: true,
      useUnifiedTopology: true,
    });

    const clientSchema = new mongoose.Schema({}, { collection: 'clients', strict: false });
    const Client = mongoose.model('Client', clientSchema);

    console.log('=== CREATING TEST CLIENT DATA ===\n');

    // Test data: Clients with old last follow-up dates
    const testClients = [
      {
        name: 'TEST: Long Follow-up 1',
        email: 'test1@backero.local',
        phone: '9876543210',
        status: 'active',
        createdAt: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000), // 30 days ago
        lastFollowupDate: new Date(Date.now() - 15 * 24 * 60 * 60 * 1000), // 15 days ago (> 7 days)
        nextExpectedVisitDate: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000), // 3 days from now
      },
      {
        name: 'TEST: Long Follow-up 2',
        email: 'test2@backero.local',
        phone: '9876543211',
        status: 'active',
        createdAt: new Date(Date.now() - 25 * 24 * 60 * 60 * 1000), // 25 days ago
        lastFollowupDate: new Date(Date.now() - 10 * 24 * 60 * 60 * 1000), // 10 days ago (> 7 days)
        nextExpectedVisitDate: new Date(Date.now() + 5 * 24 * 60 * 60 * 1000), // 5 days from now
      },
      {
        name: 'TEST: Long Follow-up 3',
        email: 'test3@backero.local',
        phone: '9876543212',
        status: 'active',
        createdAt: new Date(Date.now() - 40 * 24 * 60 * 60 * 1000), // 40 days ago
        lastFollowupDate: new Date(Date.now() - 20 * 24 * 60 * 60 * 1000), // 20 days ago (> 7 days)
        nextExpectedVisitDate: new Date(Date.now() + 2 * 24 * 60 * 60 * 1000), // 2 days from now
      },
    ];

    for (const clientData of testClients) {
      // Check if exists
      const existing = await Client.findOne({ email: clientData.email });

      if (!existing) {
        const newClient = new Client(clientData);
        await newClient.save();
        console.log(`✅ Created: ${clientData.name}`);
        console.log(`   Email: ${clientData.email}`);
        console.log(`   Days Without Follow-up: ${Math.floor((Date.now() - clientData.lastFollowupDate.getTime()) / (1000 * 60 * 60 * 24))}`);
        console.log(`   Days Until Expected Visit: ${Math.floor((clientData.nextExpectedVisitDate.getTime() - Date.now()) / (1000 * 60 * 60 * 24))}\n`);
      } else {
        console.log(`⏭️  Skipped (already exists): ${clientData.name}\n`);
      }
    }

    console.log('✅ Test client data setup complete!');
    console.log('KYC Monitor will now send alerts for these clients in the next cycle.');
    console.log('Check your WhatsApp in 1-2 minutes for alerts!\n');

    process.exit(0);
  } catch (error) {
    console.error('Error:', error.message);
    process.exit(1);
  }
}

createTestClients();
