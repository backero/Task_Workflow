require('dotenv').config();
const whatsappCloud = require('../services/whatsappCloud.service');

async function testDirectMessage() {
  console.log('=== TESTING DIRECT WHATSAPP MESSAGE ===\n');

  // Sanjai K's phone number
  const sanjaPhone = '9486919702';

  console.log(`Sending test message to: ${sanjaPhone}\n`);

  const testMessage = `🧪 TEST MESSAGE - Direct WhatsApp Test

This is a direct test message to verify WhatsApp is working.

If you received this, the system is working! ✅`;

  try {
    console.log('⏳ Sending...');
    const result = await whatsappCloud.sendText(sanjaPhone, testMessage);

    if (result) {
      console.log('\n✅ SUCCESS! Message sent to Sanjai K (9486919702)');
      console.log('   The alert system is now working correctly.');
    } else {
      console.log('\n❌ FAILED! Message was not sent.');
      console.log('   There may be an issue with the WhatsApp configuration.');
      console.log('   Or the phone number format may be incorrect.');
    }
  } catch (error) {
    console.error('\n❌ ERROR:', error.message);
  }

  process.exit(0);
}

testDirectMessage();
