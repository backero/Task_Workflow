import React from 'react';
import { useQuery } from '@tanstack/react-query';
import { Alert, Button, Card, Empty, Space, Tag, Typography } from 'antd';
import { Activity, CheckCircle2, CircleAlert, Clock3, RefreshCw, ShieldAlert, WifiOff } from 'lucide-react';
import api from '../../api/axios';

const { Title, Text } = Typography;

const labelFor = {
  google: 'Google connection', gmail: 'Gmail lead sync', sheets: 'Marketplace Sheets export',
  whatsapp: 'Notification WhatsApp', croWhatsApp: 'CRO WhatsApp backup', tasks: 'Task SLA',
};
const toneFor = (status) => ({
  healthy: { color: '#16803d', bg: '#eaf8ef', label: 'Healthy', Icon: CheckCircle2 },
  attention: { color: '#b45309', bg: '#fff7e7', label: 'Needs attention', Icon: CircleAlert },
  delayed: { color: '#b45309', bg: '#fff7e7', label: 'Delayed', Icon: Clock3 },
  failed: { color: '#c0392b', bg: '#fff0ef', label: 'Failed', Icon: ShieldAlert },
  missing: { color: '#c0392b', bg: '#fff0ef', label: 'No capture', Icon: ShieldAlert },
  needs_login: { color: '#b45309', bg: '#fff7e7', label: 'Login required', Icon: WifiOff },
  needs_reconnect: { color: '#b45309', bg: '#fff7e7', label: 'Reconnect required', Icon: WifiOff },
  waiting: { color: '#50657a', bg: '#f0f4f7', label: 'Waiting', Icon: Clock3 },
  not_configured: { color: '#50657a', bg: '#f0f4f7', label: 'Not configured', Icon: Clock3 },
}[status] || { color: '#50657a', bg: '#f0f4f7', label: status || 'Unknown', Icon: CircleAlert });

function HealthCard({ title, item, platform }) {
  const tone = toneFor(item.status);
  const Icon = tone.Icon;
  const happenedAt = item.capturedAt || item.lastSyncedAt;
  return <Card size="small" style={{ borderColor: tone.bg, minHeight: 142 }} bodyStyle={{ padding: 15 }}>
    <Space align="start" style={{ width: '100%', justifyContent: 'space-between' }}>
      <Space align="start"><span style={{ width: 34, height: 34, borderRadius: 9, display: 'grid', placeItems: 'center', color: tone.color, background: tone.bg }}><Icon size={17} /></span><div><Text strong>{title}</Text>{platform && <Text type="secondary" style={{ display: 'block', fontSize: 11, textTransform: 'uppercase', marginTop: 1 }}>{platform}</Text>}</div></Space>
      <Tag bordered={false} style={{ color: tone.color, background: tone.bg, margin: 0, fontWeight: 700 }}>{tone.label}</Tag>
    </Space>
    <Text type="secondary" style={{ display: 'block', marginTop: 12, lineHeight: 1.5 }}>{item.detail}</Text>
    {happenedAt && <Text type="secondary" style={{ display: 'block', marginTop: 8, fontSize: 11 }}>Last activity: {new Date(happenedAt).toLocaleString('en-IN')}</Text>}
  </Card>;
}

export default function AutomationHealth() {
  const healthQuery = useQuery({
    queryKey: ['automation-health'],
    queryFn: () => api.get('/automation/health').then((response) => response.data?.data || response.data),
    refetchInterval: 60_000,
    staleTime: 20_000,
  });
  const health = healthQuery.data;
  const items = health?.items || {};
  const marketplace = health?.marketplace || [];

  return <main style={{ maxWidth: 1280, margin: '0 auto', padding: '4px 4px 32px' }}>
    <header style={{ display: 'flex', gap: 14, justifyContent: 'space-between', alignItems: 'flex-end', flexWrap: 'wrap', marginBottom: 18 }}>
      <div><Space><Activity size={19} color="#4d923f" /><Text style={{ color: '#4d923f', fontWeight: 700, letterSpacing: '.05em', fontSize: 12 }}>AUTOMATION CONTROL CENTRE</Text></Space><Title level={2} style={{ margin: '5px 0 2px' }}>Automation Health</Title><Text type="secondary">One live view of the automations that protect leads, work, reports, and notifications.</Text></div>
      <Button icon={<RefreshCw size={15} />} loading={healthQuery.isFetching} onClick={() => healthQuery.refetch()}>Refresh status</Button>
    </header>
    {healthQuery.isError && <Alert type="error" showIcon title="Could not load automation health" description="Try refreshing. If it continues, check the API connection." style={{ marginBottom: 16 }} />}
    {health && <Alert type={health.overall === 'healthy' ? 'success' : 'warning'} showIcon title={health.overall === 'healthy' ? 'All configured automations are healthy' : `${health.needsAttention} automation item${health.needsAttention === 1 ? '' : 's'} needs attention`} description={`Checked ${new Date(health.checkedAt).toLocaleString('en-IN')}. Failed or missing sources are shown honestly instead of being treated as zero.`} style={{ marginBottom: 16 }} />}
    {healthQuery.isLoading ? <Card loading style={{ minHeight: 240 }} /> : !health ? <Empty description="No health data available" /> : <>
      <Title level={5} style={{ margin: '20px 0 10px' }}>Core automations</Title>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(255px, 1fr))', gap: 12 }}>
        {Object.entries(items).map(([key, item]) => <HealthCard key={key} title={labelFor[key] || key} item={item} />)}
      </section>
      <Title level={5} style={{ margin: '24px 0 10px' }}>Marketplace daily capture</Title>
      <section style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(255px, 1fr))', gap: 12 }}>
        {marketplace.map((item) => <HealthCard key={item.platform} title={item.platform[0].toUpperCase() + item.platform.slice(1)} platform="Seller account" item={item} />)}
      </section>
    </>}
  </main>;
}
