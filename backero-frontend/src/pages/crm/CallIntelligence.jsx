import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { Alert, Button, Card, Checkbox, DatePicker, Drawer, Empty, Form, Input, Select, Skeleton, Space, Statistic, Tag, Tooltip, Typography } from 'antd';
import { ArrowRight, AudioLines, Bot, Building2, CheckCircle2, Clock3, ExternalLink, FileAudio, LoaderCircle, Mail, PhoneCall, RefreshCw, Search, ShieldCheck, Sparkles, UserRound, XCircle } from 'lucide-react';
import { format, formatDistanceToNow, isToday } from 'date-fns';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { usePermissions } from '../../store/usePermissions';

const { Title, Text, Paragraph } = Typography;
const STATUS = {
  ready: { label: 'Ready', color: '#178a46', bg: '#eaf8ef', icon: CheckCircle2 },
  processing: { label: 'AI processing', color: '#2669d9', bg: '#eaf2ff', icon: LoaderCircle },
  recording_pending: { label: 'Recording pending', color: '#ab7200', bg: '#fff6dc', icon: Clock3 },
  received: { label: 'Received', color: '#526275', bg: '#eef2f6', icon: PhoneCall },
  not_recorded: { label: 'No recording', color: '#617286', bg: '#eef2f6', icon: FileAudio },
  failed: { label: 'Needs attention', color: '#c0392b', bg: '#fff0ee', icon: XCircle },
};
const showPhone = (value = '') => value.length === 10 ? `+91 ${value.slice(0, 5)} ${value.slice(5)}` : value ? `+${value}` : 'Unknown number';
const duration = (seconds = 0) => seconds ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : '—';
const dataOf = (response) => response?.data?.data || response?.data || {};

function StatusPill({ value }) {
  const meta = STATUS[value] || STATUS.received;
  const Icon = meta.icon;
  return <Tag bordered={false} style={{ margin: 0, color: meta.color, background: meta.bg, borderRadius: 6, fontWeight: 650, padding: '3px 8px', display: 'inline-flex', alignItems: 'center', gap: 5 }}><Icon size={13} className={value === 'processing' ? 'call-spin' : ''} />{meta.label}</Tag>;
}

function Metric({ label, value, tone = '#25384d', icon: Icon }) {
  return <Card className="call-metric" bordered={false} bodyStyle={{ padding: '15px 17px' }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start' }}>
      <div><Text type="secondary" style={{ fontSize: 12, fontWeight: 600, letterSpacing: '.02em' }}>{label}</Text><div style={{ fontSize: 26, lineHeight: 1.15, color: tone, fontWeight: 750, marginTop: 5 }}>{value}</div></div>
      <span style={{ color: tone, background: `${tone}14`, width: 32, height: 32, borderRadius: 9, display: 'grid', placeItems: 'center' }}><Icon size={17} /></span>
    </div>
  </Card>;
}

function SignalStep({ label, detail, state, icon: Icon }) {
  const complete = state === 'done'; const active = state === 'active';
  return <div className="signal-step"><span className="signal-line" /><span className="signal-dot" style={{ color: complete ? '#18864a' : active ? '#276bd8' : '#8b98a8', background: complete ? '#e8f8ee' : active ? '#eaf2ff' : '#f1f4f6' }}><Icon size={14} /></span><div><div style={{ fontWeight: 700, color: '#304052', fontSize: 13 }}>{label}</div><div style={{ fontSize: 12, color: '#788595', marginTop: 1 }}>{detail}</div></div></div>;
}

export default function CallIntelligence() {
  const navigate = useNavigate();
  const permissions = usePermissions();
  const queryClient = useQueryClient();
  const [status, setStatus] = useState('');
  const [provider, setProvider] = useState('');
  const [search, setSearch] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [captureFile, setCaptureFile] = useState(null);
  const [captureForm] = Form.useForm();
  const captureFileRef = useRef(null);
  const resetCapture = () => {
    setCaptureOpen(false);
    setCaptureFile(null);
    if (captureFileRef.current) captureFileRef.current.value = '';
    captureForm.resetFields();
  };
  const closeCapture = () => {
    if (capture.isPending) return;
    resetCapture();
  };
  const allowed = permissions.isManager || permissions.isAdmin;
  const emailStatusQuery = useQuery({
    queryKey: ['email-leads-status'],
    queryFn: () => api.get('/email-leads/status').then(dataOf),
    enabled: allowed,
    staleTime: 30_000,
  });
  const emailStatus = emailStatusQuery.data?.data || emailStatusQuery.data || {};
  const emailConnect = useMutation({
    mutationFn: () => api.get('/email-leads/connect-url').then(dataOf),
    onSuccess: (payload) => {
      const url = payload?.url || payload?.data?.url;
      if (!url) { toast.error('Gmail connection link could not be created.'); return; }
      window.location.assign(url);
    },
    onError: (error) => toast.error(error.response?.data?.message || 'Could not start Gmail connection'),
  });
  const emailSync = useMutation({
    mutationFn: () => api.post('/email-leads/sync').then(dataOf),
    onSuccess: (payload) => {
      const result = payload?.data || payload || {};
      const created = result.created || 0;
      const updated = result.updated || 0;
      toast.success(`Inbox synced: ${created} new lead${created === 1 ? '' : 's'}, ${updated} updated`);
      queryClient.invalidateQueries({ queryKey: ['email-leads-status'] });
    },
    onError: (error) => toast.error(error.response?.data?.message || 'Could not sync the lead inbox'),
  });
  const callsQuery = useQuery({ queryKey: ['call-intelligence', status, provider], queryFn: () => api.get('/call-intelligence/calls', { params: { limit: 100, status: status || undefined, provider: provider || undefined } }).then(dataOf), enabled: allowed, refetchInterval: 30000 });
  const calls = callsQuery.data?.data || callsQuery.data?.calls || [];
  const visible = useMemo(() => calls.filter((call) => !search || [call.from, call.to, call.lead?.name, call.lead?.company, call.employee?.firstName, call.provider].filter(Boolean).join(' ').toLowerCase().includes(search.toLowerCase())), [calls, search]);
  useEffect(() => { if (!selectedId && visible[0]?._id) setSelectedId(visible[0]._id); }, [visible, selectedId]);
  const selected = visible.find((call) => call._id === selectedId) || calls.find((call) => call._id === selectedId);
  const detailQuery = useQuery({ queryKey: ['call-intelligence-detail', selectedId], queryFn: () => api.get(`/call-intelligence/calls/${selectedId}`).then(dataOf), enabled: allowed && Boolean(selectedId), staleTime: 15000 });
  const call = detailQuery.data?.call || selected;
  const retry = useMutation({ mutationFn: (id) => api.post(`/call-intelligence/calls/${id}/reprocess`), onSuccess: () => { toast.success('Recording reprocessing queued'); queryClient.invalidateQueries({ queryKey: ['call-intelligence'] }); }, onError: (error) => toast.error(error.response?.data?.message || 'Could not queue recording retry') });
  const capture = useMutation({
    mutationFn: (values) => {
      if (!captureFile) return Promise.reject(new Error('Choose the native call recording audio file.'));
      const payload = new FormData();
      payload.append('recording', captureFile);
      payload.append('customerPhone', values.customerPhone);
      payload.append('direction', values.direction);
      if (values.callerName) payload.append('callerName', values.callerName);
      if (values.happenedAt) payload.append('happenedAt', values.happenedAt.toISOString());
      payload.append('consentConfirmed', String(values.consentConfirmed));
      return api.post('/call-intelligence/calls/upload', payload);
    },
    onSuccess: () => {
      toast.success('Recording captured. Backero has updated the CRM lead.');
      resetCapture();
      queryClient.invalidateQueries({ queryKey: ['call-intelligence'] });
    },
    onError: (error) => toast.error(error.response?.data?.message || error.message || 'Could not capture the recording'),
  });
  // The backend returns a paginated queue rather than global aggregates, so
  // these labels intentionally describe only the current filtered result.
  const totals = useMemo(() => ({ total: visible.filter((item) => isToday(new Date(item.startedAt || item.createdAt))).length, ready: visible.filter((item) => item.status === 'ready').length, processing: visible.filter((item) => ['processing', 'recording_pending'].includes(item.status)).length, attention: visible.filter((item) => item.status === 'failed').length }), [visible]);

  if (!allowed) return <Alert type="warning" showIcon message="Manager access required" description="Call Intelligence is available to managers and administrators only." />;

  return <main className="call-intelligence-page">
    <style>{`
      .call-intelligence-page{padding:2px 4px 28px;max-width:1560px;margin:auto;color:#25384d}.call-ribbon{display:flex;align-items:center;gap:9px;color:#4c8459;font-size:12px;font-weight:700;letter-spacing:.055em;text-transform:uppercase;margin-bottom:8px}.call-ribbon i{height:8px;width:8px;border-radius:50%;background:#54a745;box-shadow:0 0 0 4px #eaf6e8}.call-header{display:flex;justify-content:space-between;gap:16px;align-items:flex-end;margin-bottom:19px}.email-lead-inbox{border:1px solid #e3e9ec;box-shadow:0 3px 16px rgba(28,48,68,.045);margin-bottom:15px}.email-lead-inbox .ant-card-body{padding:15px 17px}.email-inbox-grid{display:grid;grid-template-columns:minmax(220px,1fr) auto;align-items:center;gap:16px}.email-inbox-ident{display:flex;align-items:center;gap:12px;min-width:0;flex-wrap:wrap}.email-inbox-copy{min-width:0;flex:1 1 175px}.email-inbox-state{flex:0 0 auto}.email-inbox-icon{width:37px;height:37px;border-radius:10px;background:#fff0f0;color:#c43131;display:grid;place-items:center;flex:0 0 auto}.email-inbox-name{font-size:13px;font-weight:750;color:#2c3e50}.email-inbox-address{font-size:12px;color:#718093;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.email-inbox-secondary{margin:10px 0 0 49px;display:flex;gap:10px;align-items:center;flex-wrap:wrap}.email-inbox-flow{display:flex;align-items:center;gap:0;color:#617286;font-size:11px;min-width:0}.email-flow-node{display:inline-flex;align-items:center;gap:5px;color:#4a5c6f;font-weight:700;white-space:nowrap}.email-flow-node i{width:17px;height:17px;border-radius:50%;background:#edf5ef;border:1px solid #cde4d1;color:#2f8050;font-style:normal;font-size:10px;display:grid;place-items:center}.email-flow-rule{width:20px;height:1px;background:#b9c6cd;position:relative;margin:0 5px}.email-flow-rule:after{content:'';position:absolute;right:-1px;top:-2px;width:5px;height:5px;border-top:1px solid #98a8b1;border-right:1px solid #98a8b1;transform:rotate(45deg)}.email-privacy{font-size:11px;color:#6e7d8d;background:#f7f9fa;border:1px solid #edf0f2;padding:5px 8px;border-radius:6px;display:inline-flex;align-items:center;gap:5px}.call-metric{box-shadow:0 3px 14px rgba(31,55,77,.06);border:1px solid #edf0f2}.call-grid{display:grid;grid-template-columns:minmax(0,1.36fr) minmax(340px,.94fr);gap:16px;margin-top:16px}.call-panel{border:1px solid #e8edef;box-shadow:0 4px 18px rgba(29,48,68,.055)}.call-queue{max-height:650px;overflow:auto}.call-row{display:grid;grid-template-columns:36px minmax(145px,1.1fr) minmax(120px,1fr) 110px 88px;gap:12px;align-items:center;padding:13px 15px;border-bottom:1px solid #eff2f3;cursor:pointer;transition:background .16s,border-color .16s}.call-row:hover{background:#f8fbf9}.call-row.selected{background:#f0f8f1;box-shadow:inset 3px 0 #5a9f45}.signal-step{position:relative;display:grid;grid-template-columns:31px 1fr;gap:9px;padding:0 0 16px}.signal-step:last-child{padding-bottom:0}.signal-line{position:absolute;left:15px;top:29px;width:1px;height:calc(100% - 14px);background:#dce4e6}.signal-step:last-child .signal-line{display:none}.signal-dot{position:relative;z-index:1;width:30px;height:30px;border-radius:50%;display:grid;place-items:center}.call-spin{animation:call-spin 1.25s linear infinite}@keyframes call-spin{to{transform:rotate(360deg)}}.call-inspector{min-height:520px}.inspector-scroll{max-height:590px;overflow:auto;padding-right:2px}.inspector-section{padding:16px 0;border-top:1px solid #edf0f2}.inspector-section:first-child{padding-top:0;border-top:0}@media(max-width:1100px){.call-grid{grid-template-columns:1fr}.call-inspector{min-height:auto}.inspector-scroll{max-height:none}}@media(max-width:700px){.call-intelligence-page{padding:0}.call-header{align-items:flex-start;flex-direction:column}.call-row{grid-template-columns:34px minmax(0,1fr) auto;gap:8px}.call-row .row-optional{display:block}.call-row .row-optional:nth-child(4){grid-column:2;grid-row:2;font-size:11px!important}.call-row>div:last-child{grid-column:3;grid-row:2}.call-metrics{grid-template-columns:repeat(2,1fr)!important}.call-queue{max-height:none}.call-header .ant-btn{width:100%}.email-inbox-grid{grid-template-columns:1fr}.email-inbox-secondary{margin-left:0;align-items:flex-start}.email-inbox-flow{flex-wrap:wrap;row-gap:6px}.email-flow-rule{width:14px;margin:0 4px}.email-lead-inbox .ant-space{width:100%}.email-lead-inbox .ant-space-item{flex:1}.email-lead-inbox .ant-btn{width:100%;min-height:44px}}
    `}</style>
    <div className="call-ribbon"><i /> Live call intelligence <span style={{ color: '#96a2ad', fontWeight: 500, textTransform: 'none', letterSpacing: 0 }}>Provider webhooks are securely processed into CRM</span></div>
    <header className="call-header"><div><Title level={2} style={{ margin: 0, fontSize: 27, letterSpacing: '-.035em' }}>Call Intelligence</Title><Paragraph type="secondary" style={{ margin: '3px 0 0' }}>Every business call, from recording to CRM-ready next step.</Paragraph></div><Space wrap><Button icon={<FileAudio size={15} />} onClick={() => setCaptureOpen(true)}>Upload recording</Button><Button icon={<RefreshCw size={15} />} onClick={() => callsQuery.refetch()} loading={callsQuery.isFetching}>Refresh queue</Button></Space></header>
    <Card className="email-lead-inbox" bordered={false} loading={emailStatusQuery.isLoading}>
      <div className="email-inbox-grid">
        <div>
          <div className="email-inbox-ident">
            <span className="email-inbox-icon"><Mail size={18} /></span>
            <div className="email-inbox-copy"><div className="email-inbox-name">Lead inbox</div><div className="email-inbox-address">{emailStatus.connected ? (emailStatus.email || 'Connected Gmail inbox') : 'Connect backeroindia@gmail.com to capture enquiries'}</div></div>
            <Tag className="email-inbox-state" bordered={false} style={{ margin: 0, color: emailStatus.connected ? '#178a46' : '#607185', background: emailStatus.connected ? '#eaf8ef' : '#eef2f5', borderRadius: 6, fontWeight: 700 }}>{emailStatus.connected ? 'Connected' : 'Not connected'}</Tag>
          </div>
          <div className="email-inbox-secondary">
            <span className="email-inbox-flow" aria-label="Inbox to lead match to CRO notified"><span className="email-flow-node"><i>1</i>Inbox</span><span className="email-flow-rule" /><span className="email-flow-node"><i>2</i>Lead match</span><span className="email-flow-rule" /><span className="email-flow-node"><i>3</i>CRO notified</span></span>
            <span className="email-privacy"><ShieldCheck size={12} /> Read-only access · no email is sent, deleted, or changed</span>
            {emailStatus.connected && emailStatus.lastSyncedAt && <Text type="secondary" style={{ fontSize: 11 }}>Last synced {formatDistanceToNow(new Date(emailStatus.lastSyncedAt), { addSuffix: true })}</Text>}
          </div>
          {emailStatus.error && <Alert className="email-inbox-secondary" type="warning" showIcon message={emailStatus.error} />}
        </div>
        <Space wrap>
          {emailStatus.connected ? <Button icon={<RefreshCw size={15} />} loading={emailSync.isPending} onClick={() => emailSync.mutate()}>Sync now</Button> : <Button type="primary" icon={<Mail size={15} />} loading={emailConnect.isPending} onClick={() => emailConnect.mutate()}>Connect Gmail</Button>}
          <Button type="link" icon={<ArrowRight size={15} />} iconPosition="end" onClick={() => navigate('/crm/leads')}>View CRM leads</Button>
        </Space>
      </div>
    </Card>
    <section className="call-metrics" style={{ display: 'grid', gridTemplateColumns: 'repeat(4,1fr)', gap: 12 }}><Metric label="LOADED CALLS TODAY" value={totals.total} tone="#3d566e" icon={PhoneCall} /><Metric label="READY IN VIEW" value={totals.ready} tone="#178a46" icon={Sparkles} /><Metric label="PROCESSING IN VIEW" value={totals.processing} tone="#2669d9" icon={Bot} /><Metric label="ATTENTION IN VIEW" value={totals.attention} tone={totals.attention ? '#c0392b' : '#596b7d'} icon={ShieldCheck} /></section>
    <section className="call-grid">
      <Card className="call-panel" bodyStyle={{ padding: 0 }} title={<Space><AudioLines size={18} color="#4f9141" /><span>Call queue</span><Text type="secondary" style={{ fontWeight: 400, fontSize: 12 }}>{visible.length} records</Text></Space>} extra={<span style={{ fontSize: 12, color: '#788595' }}>Auto-refreshes every 30 sec</span>}>
        <div style={{ padding: 12, display: 'flex', gap: 8, flexWrap: 'wrap', borderBottom: '1px solid #edf0f2' }}><Input prefix={<Search size={15} />} allowClear value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search caller, lead, company" style={{ flex: '1 1 200px' }} /><Select value={provider} onChange={setProvider} style={{ width: 130 }} options={[{ value: '', label: 'All providers' }, { value: 'exotel', label: 'Exotel' }, { value: 'myoperator', label: 'MyOperator' }]} /><Select value={status} onChange={setStatus} style={{ width: 156 }} options={[{ value: '', label: 'All statuses' }, ...Object.entries(STATUS).map(([value, item]) => ({ value, label: item.label }))]} /></div>
        {callsQuery.isLoading ? <div style={{ padding: 16 }}><Skeleton active paragraph={{ rows: 9 }} /></div> : callsQuery.isError ? <div style={{ padding: 22 }}><Alert type="error" showIcon message="Could not load calls" description="Refresh the queue. If this continues, check the Backero call integration service." /></div> : visible.length === 0 ? <div style={{ padding: '44px 18px' }}><Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={<span>{calls.length ? 'No calls match these filters.' : 'No recorded calls yet. Verified provider webhooks will appear here when they arrive.'}</span>} /></div> : <div className="call-queue">{visible.map((item) => <div role="button" tabIndex={0} key={item._id} onClick={() => setSelectedId(item._id)} onKeyDown={(event) => event.key === 'Enter' && setSelectedId(item._id)} className={`call-row ${item._id === selectedId ? 'selected' : ''}`}><span style={{ width: 34, height: 34, display: 'grid', placeItems: 'center', borderRadius: 9, background: item.direction === 'inbound' ? '#eaf6ef' : '#edf4ff', color: item.direction === 'inbound' ? '#258451' : '#3269b6' }}><PhoneCall size={16} /></span><div><div style={{ fontWeight: 700 }}>{item.lead?.name || showPhone(item.direction === 'inbound' ? item.from : item.to)}</div><Text type="secondary" style={{ display: 'block', fontSize: 12 }}>{item.lead?.company || showPhone(item.direction === 'inbound' ? item.from : item.to)} · {item.direction}</Text></div><div className="row-optional"><StatusPill value={item.status} /></div><div className="row-optional" style={{ fontSize: 12, color: '#657488' }}>{duration(item.durationSeconds)}<br /><span>{item.startedAt ? formatDistanceToNow(new Date(item.startedAt), { addSuffix: true }) : 'just now'}</span></div><div style={{ textAlign: 'right', fontSize: 11, color: '#748294', textTransform: 'capitalize' }}>{item.provider}</div></div>)}</div>}
      </Card>
      <Card className="call-panel call-inspector" title={<Space><Sparkles size={18} color="#2c7a4b" /><span>Call inspector</span></Space>} bodyStyle={{ padding: 18 }}>
        {detailQuery.isError ? <Alert type="error" showIcon message="Could not load this call" description="Select another call or refresh the queue." /> : !call ? <Empty style={{ paddingTop: 120 }} image={Empty.PRESENTED_IMAGE_SIMPLE} description="Select a call to inspect its signal trail." /> : detailQuery.isLoading ? <Skeleton active paragraph={{ rows: 12 }} /> : <div className="inspector-scroll"><section className="inspector-section"><div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}><div><Text type="secondary" style={{ fontSize: 12, textTransform: 'uppercase', letterSpacing: '.06em' }}>{call.direction} call · {call.provider}</Text><Title level={4} style={{ margin: '3px 0 2px' }}>{call.lead?.name || showPhone(call.direction === 'inbound' ? call.from : call.to)}</Title><Text type="secondary">{showPhone(call.direction === 'inbound' ? call.from : call.to)} · {duration(call.durationSeconds)}{call.startedAt ? ` · ${format(new Date(call.startedAt), 'd MMM, h:mm a')}` : ''}</Text></div><StatusPill value={call.status} /></div><Space style={{ marginTop: 13 }} wrap><Tag icon={<UserRound size={12} />} color="default">{call.employee ? `${call.employee.firstName} ${call.employee.lastName || ''}` : 'Unassigned owner'}</Tag>{call.lead && <Button size="small" icon={<ExternalLink size={13} />} onClick={() => navigate(`/crm/leads/${call.lead._id}`)}>Open lead</Button>}</Space></section>
          <section className="inspector-section"><Text strong style={{ display: 'block', marginBottom: 12 }}>Signal trail</Text><SignalStep icon={FileAudio} label="Recording" detail={call.recording?.storageUrl ? 'Stored securely' : call.status === 'failed' ? 'Provider recording needs attention' : call.status === 'recording_pending' ? 'Waiting for provider URL' : 'No recording supplied'} state={call.recording?.storageUrl ? 'done' : call.status === 'recording_pending' || call.status === 'processing' ? 'active' : 'idle'} /><SignalStep icon={AudioLines} label="Transcript" detail={call.transcript ? `${call.transcript.length.toLocaleString()} characters captured` : call.status === 'failed' ? 'Not started because recording processing failed' : call.status === 'processing' ? 'Speech-to-text in progress' : 'Waiting for a stored recording'} state={call.transcript ? 'done' : call.status === 'processing' ? 'active' : 'idle'} /><SignalStep icon={Bot} label="AI summary" detail={call.summary ? 'Summary prepared for CRM' : call.status === 'failed' ? 'Unavailable until the recording is reprocessed' : 'Created after transcription'} state={call.summary ? 'done' : call.status === 'processing' ? 'active' : 'idle'} /><SignalStep icon={Building2} label="CRM update" detail={call.lead ? `Linked to ${call.lead.name}` : 'Not linked to a CRM lead yet'} state={call.lead ? 'done' : 'idle'} /></section>
          {call.recording?.storageUrl && <section className="inspector-section"><Text strong style={{ display: 'block', marginBottom: 9 }}>Authorized recording</Text><audio controls preload="metadata" src={call.recording.storageUrl} style={{ width: '100%' }}><track kind="captions" /></audio></section>}
          {call.summary && <section className="inspector-section"><Text strong style={{ display: 'block', marginBottom: 7 }}>AI summary</Text><div style={{ background: '#f5faf5', borderLeft: '3px solid #60a348', padding: '10px 12px', whiteSpace: 'pre-wrap', lineHeight: 1.55, color: '#405064', fontSize: 13 }}>{call.summary}</div></section>}
          {call.transcript && <section className="inspector-section"><Text strong style={{ display: 'block', marginBottom: 7 }}>Transcript</Text><Paragraph style={{ whiteSpace: 'pre-wrap', lineHeight: 1.6, color: '#526173', maxHeight: 180, overflow: 'auto', paddingRight: 6, marginBottom: 0 }}>{call.transcript}</Paragraph></section>}
          {call.status === 'failed' && <section className="inspector-section"><Alert type="error" showIcon message="Recording processing failed" description={call.processingError || 'Review provider recording access and retry.'} action={permissions.isAdmin ? <Button size="small" loading={retry.isPending} onClick={() => retry.mutate(call._id)}>Retry</Button> : null} /></section>}
        </div>}
      </Card>
    </section>
    <Drawer title="Capture native call recording" open={captureOpen} onClose={closeCapture} width={440} destroyOnClose>
      <Alert type="info" showIcon style={{ marginBottom: 18 }} message="No subscription needed" description="Use this when the native phone recorder saved the call. Backero will match/update an existing lead or create a Phone Call lead." />
      <Form form={captureForm} layout="vertical" initialValues={{ direction: 'outbound', consentConfirmed: false }} onFinish={(values) => capture.mutate(values)}>
        <Form.Item label="Call recording" required>
          <input ref={captureFileRef} type="file" accept="audio/*" aria-label="Native call recording audio" onChange={(event) => {
            const file = event.target.files?.[0] || null;
            if (file && !file.type.startsWith('audio/')) { toast.error('Choose an audio recording file only.'); event.target.value = ''; setCaptureFile(null); return; }
            setCaptureFile(file);
          }} />
          <Text type="secondary" style={{ display: 'block', fontSize: 12, marginTop: 6 }}>{captureFile ? `${captureFile.name} · ${(captureFile.size / 1024 / 1024).toFixed(1)} MB` : 'Choose the audio file saved by the phone dialler.'}</Text>
        </Form.Item>
        <Form.Item name="customerPhone" label="Customer phone" rules={[{ required: true, message: 'Customer phone is required.' }, { pattern: /^\+?[0-9\s-]{10,16}$/, message: 'Enter a valid phone number.' }]}><Input inputMode="tel" placeholder="e.g. 9488952933" /></Form.Item>
        <Form.Item name="direction" label="Call direction" rules={[{ required: true }]}><Select options={[{ value: 'outbound', label: 'Outbound — employee called customer' }, { value: 'inbound', label: 'Inbound — customer called employee' }]} /></Form.Item>
        <Form.Item name="callerName" label="Customer name (optional)"><Input placeholder="Used only when this is a new lead" /></Form.Item>
        <Form.Item name="happenedAt" label="Call time (optional)"><DatePicker showTime style={{ width: '100%' }} /></Form.Item>
        <Form.Item name="consentConfirmed" valuePropName="checked" rules={[{ validator: (_, value) => value ? Promise.resolve() : Promise.reject(new Error('Confirm the recording notice/consent requirement.')) }]}>
          <Checkbox>I confirm the recording notice/consent requirement was met.</Checkbox>
        </Form.Item>
        <Button type="primary" htmlType="submit" block loading={capture.isPending} disabled={!captureFile}>Capture, summarize &amp; update CRM</Button>
      </Form>
    </Drawer>
  </main>;
}
