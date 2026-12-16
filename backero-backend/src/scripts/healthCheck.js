require('dotenv').config();
const mongoose = require('mongoose');
const MarketflowSnapshot = require('../models/MarketflowSnapshot');
const AmazonSellerMirror = require('../models/AmazonSellerMirror');

async function run() {
  await mongoose.connect(process.env.MONGODB_URI, { readPreference: 'primary' });
  const now = new Date();

  for (const platform of ['meesho', 'snapdeal', 'flipkart']) {
    const snap = await MarketflowSnapshot.findOne({ platform, endpoint: 'overview' }).lean();
    const ageMin = snap ? Math.round((now - new Date(snap.syncedAt)) / 60000) : null;
    console.log(`${platform}: syncedAt=${snap?.syncedAt} (${ageMin}min ago)`);
  }

  const mirror = await AmazonSellerMirror.findOne().sort({ syncedAt: -1 }).lean();
  const ageMin = mirror ? Math.round((now - new Date(mirror.syncedAt)) / 60000) : null;
  console.log(`amazon: syncedAt=${mirror?.syncedAt} (${ageMin}min ago) status=${mirror?.data?.status?.state}`);

  await mongoose.disconnect();
}
run().catch((e) => { console.error(e); process.exit(1); });
