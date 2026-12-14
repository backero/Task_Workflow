import React, { useCallback, useMemo } from 'react';
import { Alert, Badge, Button, Empty, Segmented, Skeleton, Space, Tag, Tooltip, Typography } from 'antd';
import { ExclamationCircleOutlined, ReloadOutlined, SafetyCertificateOutlined, ThunderboltOutlined } from '@ant-design/icons';
import { Link } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import api from '../api/axios';

const { Title, Text } = Typography;
const PLATFORM = {
  amazon: { label: 'Amazon', color: '#ff9900', route: '/amazon/overview' },
  flipkart: { label: 'Flipkart', color: '#2874f0', route: '/flipkart/overview' },
  meesho: { label: 'Meesho', color: '#9f2089', route: '/meesho/overview' },
  snapdeal: { label: 'Snapdeal', color: '#e40046', route: '/snapdeal/overview' },
};
const format = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 1 });
const captured = (value) => value ? new Date(value).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short' }) : 'Not captured';
const safeNumber = (value) => {
  if (value == null || (typeof value === 'string' && value.trim() === '')) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
};

function platformKey(value) {
  const key = String(value || '').toLowerCase().replace('_in', '');
  return PLATFORM[key] ? key : null;
}
// Kept only to neutralize retired combined checks below; new checks evaluate
// every metric independently so unknown values never turn into zero.
function firstNumber() { return null; }
function sumKnown(values) {
  const known = values.map(safeNumber).filter((value) => value != null);
  return known.length ? known.reduce((sum, value) => sum + value, 0) : null;
}
function firstKnown(candidates) {
  return candidates.find((candidate) => safeNumber(candidate.value) != null) || { value: null, source: 'No connected source' };
}
function severityOf(item) {
  const raw = String(item.severity || item.priority || item.level || '').toLowerCase();
  if (/(critical|high|urgent|danger)/.test(raw)) return 'critical';
  if (/(warning|medium|attention)/.test(raw)) return 'warning';
  return 'info';
}
function Severity({ value }) {
  const palette = { critical: ['#b42318', '#fff1f0', 'CRITICAL'], warning: ['#b54708', '#fff7ed', 'WATCH'], info: ['#175cd3', '#eff8ff', 'INFO'] };
  const [ink, surface, label] = palette[value] || palette.info;
  return <span style={{ color: ink, background: surface, border: `1px solid ${ink}22`, fontSize: 10, fontWeight: 800, letterSpacing: '.08em', padding: '3px 7px' }}>{label}</span>;
}
function SourceTag({ platform }) {
  const p = PLATFORM[platform];
  if (!p) return <Tag>ALL PLATFORMS</Tag>;
  return <Tag style={{ margin: 0, color: p.color, borderColor: `${p.color}55`, background: `${p.color}0d`, fontWeight: 700 }}>{p.label}</Tag>;
}
function MetricBlock({ label, value, sub, accent, href }) {
  const body = <div style={{ minWidth: 140, padding: '13px 15px 12px', borderLeft: `3px solid ${accent}`, background: '#fff', boxShadow: '0 8px 22px rgba(18, 32, 51, .045)' }}>
    <div style={{ color: '#667085', fontSize: 10, fontWeight: 800, letterSpacing: '.1em', textTransform: 'uppercase' }}>{label}</div>
    <div style={{ color: '#101828', fontSize: 24, fontWeight: 800, lineHeight: 1.25, marginTop: 4 }}>{value == null ? '—' : format.format(value)}</div>
    <div style={{ color: '#667085', fontSize: 11, marginTop: 2 }}>{sub}</div>
  </div>;
  return href ? <Link to={href} style={{ textDecoration: 'none' }}>{body}</Link> : body;
}

function deriveActions(alerts, snapshots) {
  const actions = (alerts || []).map((alert, index) => {
    const platform = platformKey(alert.platform || alert.source || alert.marketplace);
    return {
      id: alert.id || `${platform || 'all'}-alert-${index}`,
      platform,
      severity: severityOf(alert),
      title: alert.title || alert.name || 'Marketplace attention needed',
      detail: alert.message || alert.description || alert.detail || 'Review this marketplace signal.',
      metric: alert.metric || alert.value || null,
    };
  });
  const flipkart = snapshots.flipkart?.account_metrics || {};
  const fh = flipkart.business_health || {};
  const fi = flipkart.inventory || {};
  const dbd = safeNumber(fh.dbd_breach_pct);
  const cancellation = safeNumber(fh.pre_dispatch_cancel_pct);
  const fkOos = safeNumber(fi.out_of_stock_skus);
  const fkLow = safeNumber(fi.low_stock_skus);
  if (dbd > 0) actions.push({ id: 'fk-dbd', platform: 'flipkart', severity: 'warning', title: 'Flipkart dispatch-by-date breach needs review', detail: `Latest business-health read reports ${dbd}% DBD breach.`, metric: `${dbd}%` });
  if (cancellation > 0) actions.push({ id: 'fk-cancel', platform: 'flipkart', severity: 'warning', title: 'Flipkart pre-dispatch cancellations need review', detail: `Latest business-health read reports ${cancellation}% pre-dispatch cancellation.`, metric: `${cancellation}%` });
  if (fkOos > 0) actions.push({ id: 'fk-oos', platform: 'flipkart', severity: 'warning', title: 'Flipkart listings are out of stock', detail: `${fkOos} out-of-stock SKUs in the latest inventory read.`, metric: fkOos });
  if (fkLow > 0) actions.push({ id: 'fk-low', platform: 'flipkart', severity: 'info', title: 'Flipkart listings are low on stock', detail: `${fkLow} low-stock SKUs in the latest inventory read.`, metric: fkLow });
  /* Retired combined checks; independent checks above retain source truth. */
  if (firstNumber(fh.dbd_breach_pct, fh.pre_dispatch_cancel_pct) > 0) actions.push({ id: 'fk-dispatch', platform: 'flipkart', severity: 'warning', title: 'Dispatch or cancellation health needs review', detail: `DBD breach ${fh.dbd_breach_pct ?? '—'}% · pre-dispatch cancellation ${fh.pre_dispatch_cancel_pct ?? '—'}%.`, metric: `${fh.dbd_breach_pct ?? '—'}%` });
  if (firstNumber(fi.out_of_stock_skus, fi.low_stock_skus) > 0) actions.push({ id: 'fk-stock', platform: 'flipkart', severity: 'warning', title: 'Inventory risk detected', detail: `${fi.out_of_stock_skus ?? 0} out of stock · ${fi.low_stock_skus ?? 0} low-stock SKUs.`, metric: fi.out_of_stock_skus ?? fi.low_stock_skus });
  /* End retired combined checks. */
  const amazon = snapshots.amazon;
  const am = amazon?.metrics?.listing_status || {};
  const amazonOos = safeNumber(am.out_of_stock?.value);
  if (amazonOos > 0) actions.push({ id: 'am-stock', platform: 'amazon', severity: 'warning', title: 'Amazon listings are out of stock', detail: `${amazonOos} listings reported out of stock in the Seller Central capture.`, metric: amazonOos });
  if (safeNumber(am.search_suppressed?.value) > 0) actions.push({ id: 'am-suppressed', platform: 'amazon', severity: 'critical', title: 'Amazon search-suppressed listings', detail: 'These listings can lose discoverability until their listing issues are resolved.', metric: am.search_suppressed.value });
  const snap = snapshots.snapdeal || {};
  if (safeNumber(snap.oos) > 0) actions.push({ id: 'sd-stock', platform: 'snapdeal', severity: 'warning', title: 'Snapdeal stock needs replenishment', detail: `${snap.oos} catalog listings are shown as out of stock.`, metric: snap.oos });
  const mee = snapshots.meesho || {};
  const meeshPending = firstNumber(mee.pending_orders, mee.account_metrics?.home?.pending_orders);
  const meeshPendingPrimary = safeNumber(mee.pending_orders);
  const meeshPendingHome = safeNumber(mee.account_metrics?.home?.pending_orders);
  if (meeshPendingPrimary > 0) actions.push({ id: 'ms-pending', platform: 'meesho', severity: 'warning', title: 'Meesho pending orders need processing', detail: `${meeshPendingPrimary} pending orders in the latest seller-panel read.`, metric: meeshPendingPrimary });
  if (meeshPendingPrimary == null && meeshPendingHome > 0) actions.push({ id: 'ms-home-pending', platform: 'meesho', severity: 'warning', title: 'Meesho pending orders need processing', detail: `${meeshPendingHome} pending orders in the latest dashboard read.`, metric: meeshPendingHome });
  if (meeshPending > 0) actions.push({ id: 'ms-orders', platform: 'meesho', severity: 'warning', title: 'Meesho pending orders need processing', detail: `${meeshPending} pending orders are waiting in the latest seller-panel read.`, metric: meeshPending });
  const ads = flipkart.ads || {};
  const adRoi = safeNumber(ads.roi);
  if (adRoi != null) actions.push({ id: 'fk-ads', platform: 'flipkart', severity: adRoi < 1 ? 'warning' : 'info', title: 'Flipkart ads efficiency signal', detail: `Latest ads read reports ROI ${adRoi}x${safeNumber(ads.spend) != null ? ` on ₹${format.format(safeNumber(ads.spend))} spend` : ''}.`, metric: `${adRoi}x` });
  const outstanding = safeNumber(flipkart.payments?.outstanding_amount);
  if (outstanding != null) actions.push({ id: 'fk-payout', platform: 'flipkart', severity: outstanding < 0 ? 'warning' : 'info', title: 'Flipkart payout / outstanding signal', detail: `Latest payments read reports ₹${format.format(outstanding)} outstanding amount.`, metric: `₹${format.format(outstanding)}` });
  const rank = { critical: 0, warning: 1, info: 2 };
  return actions.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

function MarketplaceActionCenter() {
  const queryClient = useQueryClient();
  const query = (key, path) => useQuery({ queryKey: ['action-center', key], queryFn: () => api.get(path).then((response) => response.data), retry: 1, staleTime: 60_000 });
  const unifiedQ = query('unified', '/marketflow/v1/dashboard/unified');
  const alertsQ = query('alerts', '/marketflow/v1/alerts');
  const amazonQ = query('amazon', '/marketflow/amazon/seller-mirror');
  const flipkartQ = query('flipkart', '/marketflow/flipkart/overview');
  const meeshoQ = query('meesho', '/marketflow/meesho/overview');
  const snapdealQ = query('snapdeal', '/marketflow/snapdeal/overview');
  const loading = [unifiedQ, alertsQ, amazonQ, flipkartQ, meeshoQ, snapdealQ].some((q) => q.isLoading);
  const failed = [unifiedQ, alertsQ, amazonQ, flipkartQ, meeshoQ, snapdealQ].filter((q) => q.isError).length;
  const snapshots = { amazon: amazonQ.data, flipkart: flipkartQ.data, meesho: meeshoQ.data, snapdeal: snapdealQ.data };
  const alerts = alertsQ.data?.alerts || alertsQ.data?.data || [];
  const actions = useMemo(() => deriveActions(alerts, snapshots), [alerts, amazonQ.data, flipkartQ.data, meeshoQ.data, snapdealQ.data]);
  const sourceQueries = { amazon: amazonQ, flipkart: flipkartQ, meesho: meeshoQ, snapdeal: snapdealQ };
  const risk = useMemo(() => ({
    dispatch: firstKnown([
      { value: snapshots.flipkart?.account_metrics?.orders?.to_dispatch, source: 'Flipkart · to dispatch' },
      { value: snapshots.meesho?.pending_orders, source: 'Meesho · pending orders' },
    ]),
    stock: { value: sumKnown([snapshots.amazon?.metrics?.listing_status?.out_of_stock?.value, snapshots.flipkart?.account_metrics?.inventory?.out_of_stock_skus, snapshots.snapdeal?.oos]), source: 'Partial total · Amazon / Flipkart / Snapdeal' },
    listing: { value: sumKnown([snapshots.amazon?.metrics?.listing_status?.search_suppressed?.value, snapshots.flipkart?.account_metrics?.business_health?.low_quality_listings]), source: 'Partial total · Amazon / Flipkart' },
    returns: firstKnown([
      { value: snapshots.flipkart?.account_metrics?.business_health?.rto_pct, source: 'Flipkart · RTO rate (%)' },
      { value: snapshots.meesho?.account_metrics?.returns?.return_rate_pct, source: 'Meesho · customer return rate (%)' },
    ]),
    ads: firstKnown([{ value: snapshots.flipkart?.account_metrics?.ads?.roi, source: 'Flipkart · ad ROI (x)' }]),
    payout: firstKnown([{ value: snapshots.flipkart?.account_metrics?.payments?.outstanding_amount, source: 'Flipkart · outstanding amount (₹)' }]),
  }), [snapshots.amazon, snapshots.flipkart, snapshots.meesho, snapshots.snapdeal]);
  const refresh = useCallback(() => queryClient.invalidateQueries({ queryKey: ['action-center'] }), [queryClient]);
  const coverage = [
    ['amazon', 'Listing status, visible SKU / stock / price', 'Orders, returns, ads, settlements'],
    ['flipkart', 'Orders, stock, returns, traffic, ads, payouts', 'Per-order detail depends on Seller API coverage'],
    ['meesho', 'Pending orders, payments, quality, returns/RTO, ads', 'SKU-level return reasons and complete order rows'],
    ['snapdeal', 'Sales, catalog, inventory, pending orders, returns, payouts', 'Detailed order and return reasons'],
  ];

  return <main className="mp-action-center" style={{ maxWidth: 1520, margin: '0 auto', paddingBottom: 32, color: '#101828' }}>
    <style>{`
      .mp-action-center .mp-main-grid { display:grid; grid-template-columns:minmax(0,1.65fr) minmax(280px,.85fr); gap:20px; align-items:start; }
      .mp-action-center .mp-action-row { display:grid; grid-template-columns:32px minmax(0,1fr) auto; gap:12px; }
      @media (max-width: 900px) { .mp-action-center .mp-main-grid { grid-template-columns: 1fr; } }
      @media (max-width: 600px) {
        .mp-action-center { padding: 0 2px 24px; }
        .mp-action-center .mp-action-row { grid-template-columns: 24px minmax(0,1fr); padding: 14px 13px !important; }
        .mp-action-center .mp-action-value { grid-column: 2; justify-self: start; margin-top: 5px; font-size: 13px !important; }
      }
    `}</style>
    <section style={{ borderTop: '4px solid #155eef', padding: '18px 0 14px', display: 'flex', gap: 20, alignItems: 'flex-start', justifyContent: 'space-between', flexWrap: 'wrap' }}>
      <div>
        <Text style={{ color: '#155eef', fontSize: 11, fontWeight: 800, letterSpacing: '.13em' }}>MARKETPLACE / OPERATIONS CONTROL</Text>
        <Title level={2} style={{ margin: '5px 0 4px', letterSpacing: '-.035em' }}>Action Center</Title>
        <Text type="secondary">One queue for the signals that need a marketplace team decision today.</Text>
      </div>
      <Space wrap align="center">
        <Badge color={loading ? '#98a2b3' : failed ? '#d92d20' : '#12b76a'} text={<Text style={{ fontSize: 12 }}>{loading ? 'Collecting source states…' : failed ? `${failed} source${failed > 1 ? 's' : ''} unavailable` : 'Live sources connected'}</Text>} />
        <Button icon={<ReloadOutlined />} onClick={refresh} loading={loading}>Refresh signals</Button>
      </Space>
    </section>
    {failed > 0 && <Alert showIcon type="warning" style={{ marginBottom: 18 }} message="Partial marketplace coverage" description="Some platform reports could not be refreshed. Other connected platform signals remain visible; no missing value is shown as zero." />}
    <section aria-label="Risk ribbon" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(175px, 1fr))', gap: 1, background: '#d0d5dd', marginBottom: 20 }}>
      <MetricBlock label="Dispatch attention" value={risk.dispatch.value} sub={risk.dispatch.source} accent="#f79009" />
      <MetricBlock label="Stock risk" value={risk.stock.value} sub={risk.stock.source} accent="#d92d20" />
      <MetricBlock label="Listing health" value={risk.listing.value} sub={risk.listing.source} accent="#7f56d9" />
      <MetricBlock label="Returns signal" value={risk.returns.value} sub={risk.returns.source} accent="#155eef" />
      <MetricBlock label="Ads efficiency" value={risk.ads.value} sub={risk.ads.source} accent="#12b76a" />
      <MetricBlock label="Payout signal" value={risk.payout.value} sub={risk.payout.source} accent="#7f56d9" />
    </section>
    <section className="mp-main-grid">
      <article style={{ background: '#fff', border: '1px solid #e4e7ec', boxShadow: '0 12px 28px rgba(16,24,40,.055)' }}>
        <header style={{ padding: '17px 18px 13px', borderBottom: '1px solid #eaecf0', display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center' }}>
          <div><Text style={{ color: '#475467', fontSize: 11, fontWeight: 800, letterSpacing: '.1em' }}>PRIORITY QUEUE</Text><div style={{ fontWeight: 750, fontSize: 17, marginTop: 2 }}>Act before the next sync</div></div>
          <Tag color="blue">{actions.length} signals</Tag>
        </header>
        {loading && !actions.length ? <div style={{ padding: 18 }}><Skeleton active paragraph={{ rows: 7 }} /></div> : actions.length ? <div>{actions.map((action, index) => <Link className="mp-action-row" key={action.id} to={PLATFORM[action.platform]?.route || '/departments/marketplace'} style={{ padding: '14px 18px', textDecoration: 'none', color: 'inherit', borderBottom: index === actions.length - 1 ? 'none' : '1px solid #f2f4f7', background: index % 2 ? '#fcfcfd' : '#fff' }}>
          <div style={{ color: '#98a2b3', fontSize: 12, fontWeight: 800, paddingTop: 3 }}>{String(index + 1).padStart(2, '0')}</div>
          <div><Space size={7} wrap><Severity value={action.severity} /><SourceTag platform={action.platform} /></Space><div style={{ marginTop: 7, fontWeight: 750, fontSize: 14 }}>{action.title}</div><div style={{ color: '#667085', fontSize: 12, lineHeight: 1.5, marginTop: 3 }}>{action.detail}</div></div>
          <div className="mp-action-value" style={{ alignSelf: 'center', color: '#344054', fontWeight: 800, fontSize: 16 }}>{action.metric != null ? String(action.metric) : '›'}</div>
        </Link>)}</div> : <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="No actionable signals in the currently connected marketplace reports." style={{ padding: '52px 16px' }} />}
      </article>
      <aside style={{ display: 'grid', gap: 14 }}>
        <section style={{ background: '#101828', color: '#fff', padding: 18, borderTop: '3px solid #155eef' }}><Space><ThunderboltOutlined style={{ color: '#84adff' }} /><Text style={{ color: '#fff', fontWeight: 800 }}>Control-room rule</Text></Space><p style={{ color: '#d0d5dd', fontSize: 12, lineHeight: 1.65, margin: '10px 0 0' }}>A platform is only counted when its latest collector returned a real value. Unavailable coverage stays explicit instead of becoming a false green status.</p></section>
        <section style={{ background: '#fff', border: '1px solid #e4e7ec', padding: 18 }}><Space><SafetyCertificateOutlined style={{ color: '#155eef' }} /><Text strong>Latest source freshness</Text></Space><div style={{ display: 'grid', gap: 10, marginTop: 14 }}>{Object.entries(PLATFORM).map(([key]) => { const data = snapshots[key]; const state = sourceQueries[key]; const stamp = data?.lastScrapedAt || data?.syncedAt || data?.updatedAt; const label = state?.isLoading ? 'Collecting…' : state?.isError ? 'Unavailable' : stamp ? captured(stamp) : 'No capture timestamp'; return <div key={key} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 12 }}><SourceTag platform={key} /><Text type="secondary" style={{ textAlign: 'right', fontSize: 11 }}>{label}</Text></div>; })}</div></section>
      </aside>
    </section>
    <section style={{ marginTop: 20, background: '#fff', border: '1px solid #e4e7ec', overflowX: 'auto' }}><header style={{ padding: '16px 18px 10px' }}><Text style={{ color: '#475467', fontSize: 11, fontWeight: 800, letterSpacing: '.1em' }}>COVERAGE MANIFEST</Text><div style={{ fontSize: 16, fontWeight: 750, marginTop: 2 }}>What this queue can safely act on</div></header><table style={{ width: '100%', minWidth: 720, borderCollapse: 'collapse', fontSize: 12 }}><thead><tr style={{ textAlign: 'left', color: '#667085', background: '#f9fafb' }}><th style={{ padding: '10px 18px' }}>Platform</th><th style={{ padding: '10px 18px' }}>Current automated coverage</th><th style={{ padding: '10px 18px' }}>Still explicitly unavailable</th></tr></thead><tbody>{coverage.map(([key, active, unavailable]) => <tr key={key} style={{ borderTop: '1px solid #eaecf0' }}><td style={{ padding: '12px 18px' }}><SourceTag platform={key} /></td><td style={{ padding: '12px 18px', color: '#027a48' }}>{active}</td><td style={{ padding: '12px 18px', color: '#667085' }}>{unavailable}</td></tr>)}</tbody></table></section>
  </main>;
}

export default MarketplaceActionCenter;
