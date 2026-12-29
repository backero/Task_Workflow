import React, { useMemo, useState } from 'react';
import { Alert, Button, Card, Empty, Segmented, Skeleton, Space, Table, Tag, Tooltip, Typography } from 'antd';
import { CalendarDays, ChevronLeft, ChevronRight, CircleAlert, Database, RefreshCw } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import api from '../api/axios';

const { Title, Text, Paragraph } = Typography;
const PLATFORMS = {
  amazon: { label: 'Amazon', color: '#b85e00' },
  flipkart: { label: 'Flipkart', color: '#2169d6' },
  meesho: { label: 'Meesho', color: '#9a1c82' },
  snapdeal: { label: 'Snapdeal', color: '#d92d20' },
};
const number = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 });
const decimal = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 });
const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

function istDate(value = new Date()) {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Kolkata', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(value));
  const get = (type) => parts.find((part) => part.type === type)?.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
function addDays(date, offset) { const point = new Date(`${date}T00:00:00+05:30`); point.setUTCDate(point.getUTCDate() + offset); return istDate(point); }
// Use noon IST for weekday math. At India midnight, UTC is still the prior
// day and would incorrectly make a Tuesday look like the start of a week.
function mondayOf(date = istDate()) { const point = new Date(`${date}T12:00:00+05:30`); return addDays(date, -((point.getUTCDay() + 6) % 7)); }
// Start with the most recently completed Monday-Sunday period. The current
// Monday is still an in-progress week, so subtract one full week from the
// current Monday instead of treating yesterday's Monday as completed.
function lastCompletedMonday() { return addDays(mondayOf(), -7); }
function dateLabel(value) { return new Date(`${value}T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short' }); }
function fullDate(value) { return new Date(`${value}T00:00:00+05:30`).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', weekday: 'short', day: '2-digit', month: 'short', year: 'numeric' }); }
// formatter is either an Intl.NumberFormat instance (number, inr — has .format())
// or a plain function (pct — callable directly); dispatch on which one it is.
function metric(value, formatter = number) {
  if (value == null) return 'Unavailable';
  return typeof formatter === 'function' ? formatter(value) : formatter.format(value);
}
function pct(value) { return value == null ? 'Unavailable' : `${decimal.format(value)}%`; }

function Coverage({ coverage }) {
  const complete = coverage.capturedDays === coverage.expectedDays;
  return <Tooltip title={complete ? 'Every day in this week has a saved capture.' : `Missing: ${coverage.missingDates.map(dateLabel).join(', ')}`}>
    <Tag color={complete ? 'success' : 'warning'} style={{ margin: 0, fontWeight: 700 }}>{coverage.capturedDays}/{coverage.expectedDays} days captured</Tag>
  </Tooltip>;
}

function Metric({ label, value, accent, formatter, note }) {
  return <Tooltip title={note || label}>
    <div style={{ borderLeft: `3px solid ${accent}`, padding: '9px 11px', minWidth: 118, background: '#fbfcf8' }}>
      <div style={{ color: '#687262', fontWeight: 700, fontSize: 10, letterSpacing: '.08em' }}>{label.toUpperCase()}</div>
      <div style={{ color: value == null ? '#8b9583' : '#20291d', fontWeight: 800, fontSize: value == null ? 13 : 19, marginTop: 4 }}>{metric(value, formatter)}</div>
    </div>
  </Tooltip>;
}

function PlatformReview({ review, selected }) {
  const p = PLATFORMS[review.platform];
  const { metrics, coverage } = review;
  if (!selected && selected !== 'all') return null;
  return <Card style={{ marginBottom: 14, borderTop: `3px solid ${p.color}` }} styles={{ body: { padding: 18 } }}>
    <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center' }}>
      <div>
        <Text style={{ color: p.color, fontWeight: 800, letterSpacing: '.04em' }}>{p.label.toUpperCase()}</Text>
        <div style={{ marginTop: 4 }}><Coverage coverage={coverage} /> <Text type="secondary" style={{ fontSize: 12, marginLeft: 8 }}>Latest capture: {coverage.latestCapturedAt ? new Date(coverage.latestCapturedAt).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) : 'Not available'}</Text></div>
      </div>
      {!coverage.capturedDays && <Tag color="default">No saved weekly capture</Tag>}
    </div>
    <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap', marginTop: 17 }}>
      <Metric label="Orders" value={metrics.orders} accent={p.color} />
      <Metric label="Sales" value={metrics.sales} formatter={inr} accent={p.color} />
      <Metric label="Impressions" value={metrics.impressions} accent={p.color} />
      <Metric label="Clicks" value={metrics.clicks} accent={p.color} />
      <Metric label="CTR" value={metrics.ctr} formatter={pct} accent={p.color} note={review.metricNotes.ctr} />
      <Metric label="CVR" value={metrics.cvr} formatter={pct} accent={p.color} note={review.metricNotes.cvr} />
    </div>
    {coverage.missingDates.length > 0 && <Alert type="warning" showIcon icon={<CircleAlert size={16} />} style={{ marginTop: 15 }} title={`Missing capture dates: ${coverage.missingDates.map(dateLabel).join(', ')}`} description="These dates are not counted as zero. Weekly totals use only saved daily captures." />}
    {review.metricNotes.orders && <Text type="secondary" style={{ display: 'block', marginTop: 12, fontSize: 12 }}>{review.metricNotes.orders}</Text>}
  </Card>;
}

export default function WeeklyMarketplaceReview() {
  const [weekStart, setWeekStart] = useState(() => lastCompletedMonday());
  const [platform, setPlatform] = useState('all');
  const reviewQuery = useQuery({
    queryKey: ['marketplace-weekly-review', weekStart, platform],
    queryFn: () => api.get('/marketflow/weekly-review', { params: { weekStart, platform } }).then((response) => response.data),
    retry: 1,
  });
  const data = reviewQuery.data;
  const displayed = data?.platforms || [];
  // Calendar-first evidence: every date is followed by the same marketplace rows.
  const tableRows = useMemo(() => displayed
    .flatMap((review) => review.daily.map((day) => ({ key: `${day.date}-${review.platform}`, platform: review.platform, ...day })))
    .sort((a, b) => a.date.localeCompare(b.date) || a.platform.localeCompare(b.platform)), [displayed]);
  const moveWeek = (offset) => setWeekStart((value) => addDays(value, offset * 7));
  const columns = [
    { title: 'Date', dataIndex: 'date', width: 156, render: (value) => fullDate(value) },
    { title: 'Platform', dataIndex: 'platform', width: 120, render: (value) => <Tag color={PLATFORMS[value].color}>{PLATFORMS[value].label}</Tag> },
    { title: 'Capture', dataIndex: 'captured', width: 115, render: (value) => value ? <Tag color="success">Saved</Tag> : <Tag>Missing</Tag> },
    { title: 'Orders', key: 'orders', align: 'right', render: (_, row) => metric(row.metrics?.orders) },
    { title: 'Sales', key: 'sales', align: 'right', render: (_, row) => metric(row.metrics?.sales, inr) },
    { title: 'Impressions', key: 'impressions', align: 'right', render: (_, row) => metric(row.metrics?.impressions) },
    { title: 'Clicks', key: 'clicks', align: 'right', render: (_, row) => metric(row.metrics?.clicks) },
    { title: 'CTR', key: 'ctr', align: 'right', render: (_, row) => pct(row.metrics?.ctr) },
    { title: 'CVR', key: 'cvr', align: 'right', render: (_, row) => pct(row.metrics?.cvr) },
    { title: 'Source', dataIndex: 'source', width: 145, render: (value) => value || '—' },
  ];
  return <main style={{ padding: 'clamp(16px, 2.3vw, 32px)', maxWidth: 1500, margin: '0 auto' }}>
    <section style={{ borderLeft: '5px solid #659f2a', padding: '4px 0 4px 16px', marginBottom: 22 }}>
      <Space wrap style={{ width: '100%', justifyContent: 'space-between' }}>
        <div>
          <Title level={2} style={{ margin: 0, color: '#26351e' }}>Weekly Marketplace Review</Title>
          <Text type="secondary">Real seller captures only. Missing dates stay visible; they are never counted as zero.</Text>
        </div>
        <Tag icon={<Database size={13} />} color="green">Verified seller history</Tag>
      </Space>
    </section>
    <Card style={{ marginBottom: 16, background: '#fbfdf8', borderColor: '#dfe8d7' }} styles={{ body: { padding: '14px 16px' } }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 14, flexWrap: 'wrap' }}>
        <Space wrap>
          <Button icon={<ChevronLeft size={16} />} onClick={() => moveWeek(-1)}>Previous</Button>
          <Button icon={<CalendarDays size={16} />} onClick={() => setWeekStart(mondayOf())}>This week</Button>
          <Button onClick={() => setWeekStart(lastCompletedMonday())}>Last completed week</Button>
          <Button icon={<ChevronRight size={16} />} onClick={() => moveWeek(1)}>Next</Button>
          <Text strong>{dateLabel(weekStart)} – {dateLabel(addDays(weekStart, 6))}</Text>
        </Space>
        <Space wrap>
          <Segmented value={platform} onChange={setPlatform} options={[{ label: 'All', value: 'all' }, ...Object.entries(PLATFORMS).map(([value, p]) => ({ label: p.label, value }))]} />
          <Button icon={<RefreshCw size={15} />} loading={reviewQuery.isFetching} onClick={() => reviewQuery.refetch()}>Refresh</Button>
        </Space>
      </div>
    </Card>
    {reviewQuery.isLoading ? <Skeleton active paragraph={{ rows: 12 }} /> : reviewQuery.isError ? <Alert type="error" showIcon title="Weekly review could not be loaded" description="Please refresh. The page does not replace unavailable seller data with zeros." /> : <>
      <Alert type="info" showIcon style={{ marginBottom: 16 }} title="Metric integrity" description={data?.note} />
      {displayed.length ? displayed.map((review) => <PlatformReview key={review.platform} review={review} selected={platform} />) : <Empty description="No marketplace platform is selected." />}
      <Card title="Day-wise capture evidence" style={{ marginTop: 18 }}>
        <Paragraph type="secondary">Seven calendar dates are shown for every selected marketplace. “Unavailable” means the seller panel did not provide that daily metric; it is never replaced with a guessed zero.</Paragraph>
        <Table columns={columns} dataSource={tableRows} pagination={false} scroll={{ x: 1180 }} size="small" locale={{ emptyText: 'No stored captures for this week.' }} />
      </Card>
      <Card title="Next-week discussion" style={{ marginTop: 18, background: '#fffdf5', borderColor: '#f0dfad' }}>
        <Text strong>Plan after reviewing actuals</Text>
        <Paragraph type="secondary" style={{ marginTop: 7, marginBottom: 0 }}>Weekly targets and meeting decisions are intentionally kept separate from seller actuals. This prevents a plan value from being displayed as a real marketplace result. The next step is to add dated targets, ad-budget decisions, inventory risks, owner and due date for this selected week.</Paragraph>
      </Card>
    </>}
  </main>;
}
