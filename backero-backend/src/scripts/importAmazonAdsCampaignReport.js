/* Import a completed Amazon Ads Campaign CSV without estimates or credentials. */
require('dotenv').config();
const fs = require('fs');
const mongoose = require('mongoose');
const { parse } = require('csv-parse/sync');
const Organization = require('../models/Organization');
const MarketplaceSellerSnapshot = require('../models/MarketplaceSellerSnapshot');
const { syncMarketplaceSheet } = require('../services/marketplaceSheet.service');

const file = process.argv[2];
if (!file) throw new Error('Usage: node src/scripts/importAmazonAdsCampaignReport.js <campaign-report.csv>');

const amount = (value) => {
  const parsed = Number(String(value ?? '').replace(/[₹,%\s,]/g, ''));
  return Number.isFinite(parsed) ? parsed : 0;
};
const reportDate = (value) => {
  const date = new Date(`${value} UTC`);
  if (Number.isNaN(date.getTime())) return null;
  return date.toISOString().slice(0, 10);
};

async function main() {
  const rows = parse(fs.readFileSync(file, 'utf8'), { columns: true, skip_empty_lines: true, bom: true });
  const grouped = new Map();
  for (const row of rows) {
    const date = reportDate(row.Date);
    if (!date) continue;
    const item = grouped.get(date) || { date, impressions: 0, clicks: 0, spend: 0, orders: 0, sales: 0, campaigns: 0 };
    item.impressions += amount(row.Impressions);
    item.clicks += amount(row.Clicks);
    item.spend += amount(row.Spend);
    item.orders += amount(row['7 Day Total Orders (#)']);
    item.sales += amount(row['7 Day Total Sales']);
    item.campaigns += 1;
    grouped.set(date, item);
  }
  const readings = [...grouped.values()].map((item) => ({
    ...item,
    ctr: item.impressions ? item.clicks / item.impressions * 100 : 0,
    cvr: item.clicks ? item.orders / item.clicks * 100 : 0,
    acos: item.sales ? item.spend / item.sales * 100 : 0,
  }));
  await mongoose.connect(process.env.MONGODB_URI);
  const orgs = await Organization.find({ 'marketplaceSheets.enabled': true }).select('_id');
  const capturedAt = new Date();
  for (const org of orgs) {
    for (const ads of readings) {
      const existing = await MarketplaceSellerSnapshot.findOne({ organizationId: org._id, platform: 'amazon', date: ads.date }).lean();
      await MarketplaceSellerSnapshot.updateOne(
        { organizationId: org._id, platform: 'amazon', date: ads.date },
        { $set: {
          capturedAt,
          source: 'amazon_ads_campaign_report',
          metrics: { ...(existing?.metrics || {}), 'ads.impressions': ads.impressions, 'ads.clicks': ads.clicks, 'ads.ctr': ads.ctr, 'ads.cvr': ads.cvr, 'ads.orders': ads.orders, 'ads.sales': ads.sales, 'ads.spend': ads.spend, 'ads.acos': ads.acos },
          data: { ...(existing?.data || {}), ads },
        } },
        { upsert: true },
      );
    }
    await syncMarketplaceSheet(org._id);
  }
  console.log(JSON.stringify({ ok: true, days: readings.length, rows: rows.length }));
  await mongoose.disconnect();
}

main().catch(async (error) => { console.error(error.stack || error.message); await mongoose.disconnect(); process.exit(1); });
