require('dotenv').config();
const whatsappCloud = require('../services/whatsappCloud.service');

async function testWhatsApp() {
  console.log('=== WHATSAPP CONFIGURATION CHECK ===');
  console.log(`Token configured: ${process.env.WHATSAPP_CLOUD_ACCESS_TOKEN ? '✅' : '❌'}`);
  console.log(`Phone ID configured: ${process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID ? '✅' : '❌'}`);

  if (!process.env.WHATSAPP_CLOUD_ACCESS_TOKEN || !process.env.WHATSAPP_CLOUD_PHONE_NUMBER_ID) {
    console.error('\n❌ WhatsApp Cloud is NOT configured!');
    console.log('Set these env vars in your .env:');
    console.log('  WHATSAPP_CLOUD_ACCESS_TOKEN=your_token');
    console.log('  WHATSAPP_CLOUD_PHONE_NUMBER_ID=your_phone_id');
    process.exit(1);
  }

  console.log('\n=== SENDING TEST MESSAGE ===');
  const testPhone = '9488952933'; // Admin phone
  const testMessage = `🧪 Test WhatsApp from KYC Monitor

This is a test notification.
If you received this, WhatsApp is working! ✅`;

  console.log(`Sending to: ${testPhone}`);
  const result = await whatsappCloud.sendText(testPhone, testMessage);

  if (result) {
    console.log('✅ Message sent successfully!');
  } else {
    console.log('❌ Message failed to send. Check logs above.');
  }

  process.exit(result ? 0 : 1);
}

testWhatsApp().catch(err => {
  console.error('Error:', err.message);
  process.exit(1);
});
