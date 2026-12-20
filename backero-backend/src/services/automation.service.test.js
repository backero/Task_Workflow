const { __testOnly } = require('./automation.service');

describe('daily marketplace report KPI formatting', () => {
  test('reads normal dotted metric keys from scheduled snapshots', () => {
    const kpis = __testOnly.marketplaceKpis({ platform: 'amazon', metrics: {
      'business_reports.units_ordered': 12, 'ads.impressions': 2500, 'ads.clicks': 125, 'ads.ctr': 5, 'ads.cvr': 3.2,
    } });
    expect(kpis).toMatchObject({ orders: 12, impressions: 2500, clicks: 125, ctr: 5, cvr: 3.2 });
  });

  test('reads __ keys written by the seller mirror API route', () => {
    const kpis = __testOnly.marketplaceKpis({ platform: 'flipkart', metrics: {
      'home__new_orders': 7, 'ads__impressions': 1400, 'ads__clicks': 70, 'ads__ctr_pct': 5, 'ads__cvr_pct': 2.5,
    } });
    expect(kpis).toMatchObject({ orders: 7, impressions: 1400, clicks: 70, ctr: 5, cvr: 2.5 });
  });

  test('uses real source data only when a compact metric is absent', () => {
    const kpis = __testOnly.marketplaceKpis({ platform: 'meesho', data: { kpis: { orders_7d: 18, impressions_7d: 900, clicks_7d: 45, ctr: 5, conversion_pct_7d: 2 } } });
    expect(kpis).toMatchObject({ orders: 18, impressions: 900, clicks: 45, ctr: 5, cvr: 2 });
  });

  test('labels absent values unavailable rather than inventing zero', () => {
    const line = __testOnly.formatMarketplaceLine({ platform: 'snapdeal', metrics: {} });
    expect(line).toContain('Orders: unavailable');
    expect(line).toContain('CTR: unavailable');
    expect(line).not.toContain('Orders: 0');
  });
});
