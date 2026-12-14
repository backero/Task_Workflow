import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import dayjs from 'dayjs';
import toast from 'react-hot-toast';
import { Bot, Check, ChevronRight, Clock3, Database, LockKeyhole, MessageCircleMore, RefreshCw, Send, ShieldCheck, Smartphone, UserRound, UsersRound, WifiOff } from 'lucide-react';
import api from '../../api/axios';
import { useAuthStore } from '../../store/useAuthStore';
import { parseOperationsCommand } from '../../utils/operationsAgentParser';

const founder = { id: 'founder-local', label: 'Surya · Founder', role: 'Admin', initials: 'SU' };
const employee = { id: 'employee-local', label: 'Priya · Employee', role: 'Employee', initials: 'PR' };
const starters = ['Tomorrow auditor meeting at 10 AM, remind me', 'Today Surya Priya present?', 'Who is late today?', 'Amazon orders today?', 'Assign Meesho report to Anu by Friday, high priority'];

const unwrap = (response) => response?.data?.data || response?.data || {};
const listFromResponse = (response) => {
  const value = response?.data ?? response;
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['users', 'tasks', 'items', 'data']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return value.data && value.data !== value ? listFromResponse(value.data) : [];
};
const nameOf = (u) => [u?.firstName, u?.lastName].filter(Boolean).join(' ') || u?.fullName || 'Unassigned';
const fmtDate = (date) => date ? dayjs(date).format('DD MMM, h:mm A') : 'Not set';

function detectIntent(text) {
  const lower = text.toLowerCase();
  if (/\b(present|attendance|late|punch)\b/.test(lower)) return 'attendance';
  if (/\b(amazon|flipkart|meesho|snapdeal|orders|impressions|ctr|cvr)\b/.test(lower)) return 'marketplace';
  if (/\b(remind|reminder|meeting|assign|create|follow up|task)\b/.test(lower)) return 'workflow';
  return 'general';
}

function bubbleKind(role) { return role === 'agent' ? 'wa-agent' : 'wa-human'; }

export default function WhatsAppOperationsCopilot() {
  const { user } = useAuthStore();
  const client = useQueryClient();
  const [sender, setSender] = useState(founder);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(null);
  const [trace, setTrace] = useState({ intent: 'Waiting for a message', sources: [], policy: 'No action will be sent outside Backero.' });
  const [messages, setMessages] = useState([
    { id: 'welcome', role: 'agent', time: 'Now', text: 'Local WhatsApp simulator ready. Ask about attendance, marketplace data, meetings, or workflow. I will show the data source and ask confirmation before creating work.' },
  ]);

  const taskQuery = useQuery({ queryKey: ['wa-copilot-tasks'], queryFn: async () => {
    const payload = unwrap(await api.get('/tasks?limit=100')); return Array.isArray(payload) ? payload : payload.tasks || payload.items || [];
  } });
  const userQuery = useQuery({ queryKey: ['wa-copilot-users'], queryFn: async () => {
    return listFromResponse(await api.get('/users?limit=100'));
  } });
  const attendanceQuery = useQuery({ queryKey: ['wa-copilot-attendance'], queryFn: () => api.get('/attendance/today', { params: { attendance_date: dayjs().format('YYYY-MM-DD'), limit: 200 } }).then((r) => r.data), retry: false });
  const marketplaceQuery = useQuery({ queryKey: ['wa-copilot-marketplace'], queryFn: () => api.get('/marketflow/v1/dashboard/unified').then((r) => r.data), retry: false });

  const attendanceRows = attendanceQuery.data?.data || [];
  const users = userQuery.data || [];
  const dataHealth = useMemo(() => [
    { label: 'Attendance', state: attendanceQuery.isSuccess ? `${attendanceRows.length} records loaded` : 'Source unavailable', live: attendanceQuery.isSuccess },
    { label: 'Workflow', state: taskQuery.isSuccess ? `${taskQuery.data?.length || 0} active records` : 'Source unavailable', live: taskQuery.isSuccess },
    { label: 'Marketplace', state: marketplaceQuery.isSuccess ? 'Unified snapshot loaded' : 'Source unavailable', live: marketplaceQuery.isSuccess },
  ], [attendanceQuery.isSuccess, attendanceRows.length, taskQuery.isSuccess, taskQuery.data, marketplaceQuery.isSuccess]);
  const metaChecks = [
    { label: 'Business phone number', next: 'Add a verified WhatsApp Business number in Meta.', Icon: Smartphone },
    { label: 'Server-side access token', next: 'Store and rotate the token only on the backend.', Icon: LockKeyhole },
    { label: 'Webhook verification & signature', next: 'Configure HTTPS callback, verify token and signature validation.', Icon: ShieldCheck },
    { label: 'Approved reminder template', next: 'Create and get the reminder template approved in Meta.', Icon: Clock3 },
    { label: 'Allowed sender mapping', next: 'Map permitted business senders to Backero employees.', Icon: UsersRound },
  ];

  const createTask = useMutation({
    mutationFn: (payload) => api.post('/tasks', payload),
    onSuccess: (response) => {
      const created = unwrap(response).task || {};
      client.invalidateQueries({ queryKey: ['wa-copilot-tasks'] });
      setMessages((old) => [...old, { id: `ok-${Date.now()}`, role: 'agent', time: 'Just now', text: `Confirmed. “${created.title || pending?.title || 'Task'}” is now created in Backero workflow. No WhatsApp message was sent.` }]);
      setPending(null);
      toast.success('Workflow task created locally');
    },
    onError: (error) => toast.error(error.response?.data?.message || 'Could not create workflow task'),
  });

  const say = (text, nextTrace = {}) => {
    setMessages((old) => [...old, { id: `a-${Date.now()}`, role: 'agent', time: 'Just now', text }]);
    setTrace((current) => ({ ...current, ...nextTrace }));
  };

  const attendanceReply = (text) => {
    if (!attendanceQuery.isSuccess) return say('Attendance source is not available right now, so I will not guess.', { intent: 'Attendance lookup', sources: ['Attendance API unavailable'], policy: 'Read-only request; no action created.' });
    const lower = text.toLowerCase();
    if (lower.includes('late')) {
      const late = attendanceRows.filter((row) => String(row.status || '').toLowerCase().includes('late') || row.isLate);
      return say(late.length ? `Today late: ${late.map((row) => row.fullName || row.employeeCode).join(', ')}.` : 'No late employees are marked in today’s available attendance data.', { intent: 'Late attendance lookup', sources: ['Attendance · today'], policy: 'Read-only attendance result.' });
    }
    const matched = attendanceRows.filter((row) => ['surya', 'priya'].some((name) => lower.includes(name) && String(row.fullName || '').toLowerCase().includes(name)));
    if (matched.length) return say(matched.map((row) => `${row.fullName}: ${row.status || 'No record'}${row.checkIn ? ` · in ${dayjs(row.checkIn).format('h:mm A')}` : ''}`).join('\n'), { intent: 'Employee attendance lookup', sources: ['Attendance · today'], policy: 'Read-only attendance result.' });
    return say(`Today’s attendance source has ${attendanceRows.length} available records. Mention an employee name or ask “who is late today?” for a scoped answer.`, { intent: 'Attendance lookup', sources: ['Attendance · today'], policy: 'Read-only attendance result.' });
  };

  const marketplaceReply = (text) => {
    if (!marketplaceQuery.isSuccess) return say('Marketplace snapshot is unavailable right now, so I cannot provide a trustworthy order figure.', { intent: 'Marketplace lookup', sources: ['Unified marketplace API unavailable'], policy: 'Read-only request; no action created.' });
    const data = marketplaceQuery.data || {}; const amazon = data.platforms?.amazon_in || data.platforms?.amazon;
    if (/amazon|orders/.test(text.toLowerCase()) && amazon) {
      const orders = amazon.daily?.orders_today ?? amazon.orders;
      const note = orders == null ? 'Amazon snapshot is connected, but no order field is available in the latest capture.' : `Amazon orders in the latest available snapshot: ${Number(orders).toLocaleString('en-IN')}.`;
      return say(`${note}\nLast snapshot: ${data.timestamp ? fmtDate(data.timestamp) : 'time not supplied'}.`, { intent: 'Amazon marketplace lookup', sources: ['Marketplace unified snapshot'], policy: 'Read-only result; last-snapshot time shown.' });
    }
    return say(`Marketplace snapshot loaded for ${Object.keys(data.platforms || {}).length} platform(s). Ask “Amazon orders today?” for the latest available Amazon value.`, { intent: 'Marketplace lookup', sources: ['Marketplace unified snapshot'], policy: 'Read-only result.' });
  };

  const workflowReply = (text) => {
    if (sender.role !== 'Admin') return say('This sender is role-scoped as Employee. I can prepare a request, but assignment/reminder creation requires an Admin confirmation.', { intent: 'Restricted workflow action', sources: ['Sender policy'], policy: 'Admin confirmation required.' });
    const task = parseOperationsCommand(text, users);
    if (/meeting|remind/.test(text.toLowerCase())) task.title = task.title === 'New workflow task' ? 'Auditor meeting reminder' : task.title;
    setPending(task);
    say(`I prepared a ${/meeting|remind/.test(text.toLowerCase()) ? 'meeting reminder task' : 'workflow task'}: “${task.title}”, due ${dayjs(task.dueDate).format('DD MMM, h:mm A')}. Review and confirm in the action card.`, { intent: 'Workflow action preview', sources: ['Workflow task API'], policy: 'Confirmation required. No WhatsApp message scheduled.' });
  };

  const submit = () => {
    const text = draft.trim(); if (!text) return;
    setMessages((old) => [...old, { id: `u-${Date.now()}`, role: 'human', time: 'Just now', text }]);
    setDraft(''); const intent = detectIntent(text);
    if (intent === 'attendance') attendanceReply(text);
    else if (intent === 'marketplace') marketplaceReply(text);
    else if (intent === 'workflow') workflowReply(text);
    else say('I can help with workflow tasks, meeting reminders, today’s attendance/late list, and marketplace questions. I will always show the data source or ask confirmation before an action.', { intent: 'Clarification', sources: [], policy: 'No action created.' });
  };

  if (!['founder', 'chairman', 'super_admin', 'admin'].includes(user?.role)) return <div style={{ padding: 28 }}>This local control room is available to admins only.</div>;

  return <main className="wa-copilot">
    <style>{`
      .wa-copilot{--ink:#1d2d24;--leaf:#5e9632;--mist:#edf4e8;--line:#e3e6df;--paper:#fbfaf6;--agent:#e8f0eb;--warm:#fff6df;min-height:100%;background:radial-gradient(circle at 83% 2%,#dcebcf 0,transparent 28%),#f7f6f1;padding:26px;color:var(--ink)}.wa-copilot *{box-sizing:border-box}.wa-head{display:flex;justify-content:space-between;align-items:flex-start;gap:18px;margin-bottom:18px}.wa-kicker{font-size:11px;letter-spacing:.1em;text-transform:uppercase;font-weight:800;color:#57822f;display:flex;gap:6px;align-items:center}.wa-head h1{font-size:30px;letter-spacing:-.05em;margin:5px 0}.wa-head p{margin:0;color:#6c766f;max-width:680px;font-size:13px}.wa-local{background:#fff;border:1px solid #d7e8ca;padding:9px 11px;font-size:11px;color:#527c2d;display:flex;align-items:center;gap:6px;font-weight:800}.wa-dot{height:7px;width:7px;background:#66a835;border-radius:50%;box-shadow:0 0 0 4px #e3f2d8}.wa-layout{display:grid;grid-template-columns:230px minmax(360px,1fr) 315px;gap:14px;align-items:stretch}.wa-rail,.wa-chat,.wa-side{border:1px solid var(--line);background:#fff}.wa-rail{padding:15px}.wa-rail h2,.wa-side h2{font-size:13px;margin:0 0 10px}.wa-contact{width:100%;display:flex;gap:9px;text-align:left;border:1px solid transparent;background:transparent;padding:10px 7px;cursor:pointer;align-items:center}.wa-contact.active{background:var(--mist);border-color:#d8e8ca}.wa-avatar{height:31px;width:31px;border-radius:10px;display:grid;place-items:center;background:#dcebd1;color:#406e1f;font-size:11px;font-weight:800}.wa-contact b{display:block;font-size:12px}.wa-contact span{display:block;font-size:10px;color:#758078;margin-top:2px}.wa-note{font-size:11px;line-height:1.5;color:#758078;margin:14px 0;padding:11px 0;border-top:1px solid var(--line)}.wa-mini{font-size:11px;color:#68736b;line-height:1.45}.wa-audit{margin-top:14px;padding-top:12px;border-top:1px solid var(--line)}.wa-audit h3{margin:0 0 7px;font-size:11px}.wa-auditrow{display:flex;gap:7px;padding:7px 0;border-bottom:1px solid #f0f0eb}.wa-auditicon{height:21px;width:21px;display:grid;place-items:center;background:#eff5ea;color:#56852f;flex:0 0 auto}.wa-auditrow b{display:block;font-size:10px}.wa-auditrow span{display:block;font-size:9px;color:#758078;line-height:1.3}.wa-chat{min-height:620px;display:flex;flex-direction:column;background:linear-gradient(135deg,rgba(245,248,241,.92),rgba(252,251,247,.98));overflow:hidden}.wa-chatbar{padding:13px 16px;background:#fff;border-bottom:1px solid var(--line);display:flex;align-items:center;justify-content:space-between}.wa-chatbar strong{font-size:13px}.wa-chatbar small{font-size:10px;color:#6e786f}.wa-thread{padding:18px;display:flex;flex:1;flex-direction:column;gap:10px;overflow:auto;max-height:480px}.wa-bubble{max-width:82%;padding:10px 12px;font-size:13px;line-height:1.45;white-space:pre-line;box-shadow:0 3px 10px rgba(34,48,38,.04)}.wa-human{align-self:flex-end;background:#dcefd0;border-radius:12px 2px 12px 12px}.wa-agent{align-self:flex-start;background:#fff;border:1px solid #e5e6e0;border-radius:2px 12px 12px 12px}.wa-time{display:block;font-size:9px;color:#879087;text-align:right;margin-top:4px}.wa-starters{padding:0 18px 10px;display:flex;gap:6px;flex-wrap:wrap}.wa-starters button{font:inherit;font-size:10px;color:#4e7830;background:#f1f7ec;border:1px solid #d9e9ce;padding:6px 7px;cursor:pointer}.wa-compose{border-top:1px solid var(--line);padding:12px;display:flex;gap:8px;background:#fff}.wa-compose textarea{flex:1;min-height:45px;max-height:90px;border:1px solid #d9dfd6;padding:9px;font:inherit;font-size:12px;resize:vertical}.wa-compose textarea:focus{outline:2px solid #d9ebcc;border-color:#69a03b}.wa-send{align-self:flex-end;background:var(--leaf);color:white;border:0;height:37px;width:38px;display:grid;place-items:center;cursor:pointer}.wa-side{padding:15px;background:rgba(255,255,255,.82)}.wa-trace{border-left:4px solid #739f4e;background:#f5f9f2;padding:12px;margin-bottom:13px}.wa-trace strong{font-size:12px;display:block}.wa-trace p{font-size:11px;color:#667268;line-height:1.45;margin:5px 0}.wa-source{display:inline-block;background:#e5eee0;color:#52762e;padding:4px 6px;font-size:10px;margin:2px 3px 0 0}.wa-pending{background:var(--warm);border:1px solid #f0d69c;padding:12px;margin:13px 0}.wa-pending h3{font-size:12px;margin:0 0 7px}.wa-pending div{font-size:11px;color:#725c2d;line-height:1.5}.wa-confirm{margin-top:10px;border:0;background:#936317;color:#fff;padding:8px 10px;font-size:11px;font-weight:800;cursor:pointer}.wa-health{margin-top:14px;border-top:1px solid var(--line);padding-top:13px}.wa-healthrow{display:flex;gap:8px;padding:9px 0;border-bottom:1px solid #f0f0eb;align-items:flex-start}.wa-healthrow b{font-size:11px;display:block}.wa-healthrow span{font-size:10px;color:#788178;line-height:1.35}.wa-liveicon{color:#5a9330}.wa-officon{color:#bc8133}@media(max-width:1080px){.wa-layout{grid-template-columns:190px minmax(0,1fr)}.wa-side{grid-column:1/-1;display:grid;grid-template-columns:1fr 1fr;gap:14px}.wa-side h2{grid-column:1/-1}.wa-health{margin:0;padding:0;border:0}}@media(max-width:700px){.wa-copilot{padding:16px}.wa-head{flex-direction:column}.wa-layout{grid-template-columns:1fr}.wa-rail{display:block;overflow:visible}.wa-rail h2,.wa-rail .wa-note{display:block}.wa-contact{min-width:0}.wa-side{display:block;grid-column:auto}.wa-chat{min-height:550px}.wa-thread{max-height:390px}.wa-bubble{max-width:92%}}
    `}</style>
    <header className="wa-head"><div><div className="wa-kicker"><MessageCircleMore size={14} /> Local conversation simulator</div><h1>WhatsApp Operations Copilot</h1><p>Chat-like operating control for attendance, workflow and marketplace questions. It runs only inside Backero until Meta Cloud API is configured.</p></div><div className="wa-local"><span className="wa-dot" /> No external messages enabled</div></header>
    <section className="wa-layout">
      <aside className="wa-rail"><h2>Simulated sender</h2>{[founder, employee].map((person) => <button key={person.id} className={`wa-contact ${sender.id === person.id ? 'active' : ''}`} onClick={() => setSender(person)}><span className="wa-avatar">{person.initials}</span><span><b>{person.label}</b><span>{person.role}-scoped policy</span></span></button>)}<div className="wa-note"><ShieldCheck size={14} style={{ verticalAlign: 'middle' }} /> Sender identities are local test identities. Phone numbers and contact details are never stored here.</div><section className="wa-audit" aria-label="Recent local conversations"><h3>Recent local conversations</h3>{messages.slice(-3).reverse().map((message) => <div className="wa-auditrow" key={`audit-${message.id}`}><span className="wa-auditicon">{message.role === 'agent' ? <Bot size={12} /> : <UserRound size={12} />}</span><div><b>{message.role === 'agent' ? 'Agent response' : `${sender.label} message`} · {message.time}</b><span>{message.text.length > 62 ? `${message.text.slice(0, 62)}…` : message.text}</span></div></div>)}</section><div className="wa-mini" style={{ marginTop: 12 }}><b>Try asking</b><br />• Who is late today?<br />• Amazon orders today?<br />• Tomorrow auditor meeting at 10 AM, remind me</div></aside>
      <section className="wa-chat" aria-label="WhatsApp simulator conversation"><div className="wa-chatbar"><div><strong>{sender.label}</strong><br /><small>{sender.role} · Local test conversation</small></div><Smartphone size={18} color="#5f9636" /></div><div className="wa-thread">{messages.map((message) => <article key={message.id} className={`wa-bubble ${bubbleKind(message.role)}`}>{message.text}<time className="wa-time">{message.time}</time></article>)}</div><div className="wa-starters">{starters.map((starter) => <button key={starter} onClick={() => setDraft(starter)}>{starter}</button>)}</div><div className="wa-compose"><textarea value={draft} onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); } }} placeholder="Type a local test message…" aria-label="WhatsApp simulator message" /><button className="wa-send" onClick={submit} title="Send local test message"><Send size={16} /></button></div></section>
      <aside className="wa-side"><h2>Agent trace</h2><div className="wa-trace"><strong>{trace.intent}</strong><p>{trace.policy}</p>{trace.sources?.map((source) => <span className="wa-source" key={source}>{source}</span>)}</div>{pending && <div className="wa-pending"><h3>Action awaits founder confirmation</h3><div><b>{pending.title}</b><br />Due {fmtDate(pending.dueDate)} · {pending.priority} priority · {pending.department}<br />{pending.assigneeNames?.length ? <>Primary owner: {pending.assigneeNames[0]}{pending.assigneeNames.length > 1 ? <> · Watchers: {pending.assigneeNames.slice(1).join(', ')}</> : null}</> : 'No owner selected yet'}</div><button className="wa-confirm" disabled={createTask.isPending} onClick={() => createTask.mutate({ title: pending.title, description: pending.description, department: pending.department, assignedTo: pending.assignedTo || undefined, watchers: (pending.watchers || []).filter((id) => id !== pending.assignedTo), priority: pending.priority, dueDate: pending.dueDate, platform: pending.platform || undefined, taskType: 'Follow-up', tags: ['whatsapp-local-simulator'] })}>{createTask.isPending ? 'Creating…' : <><Check size={13} /> Confirm in Backero</>}</button></div>}<section className="wa-health"><h2>Data sources</h2>{dataHealth.map((item) => <div className="wa-healthrow" key={item.label}>{item.live ? <Database className="wa-liveicon" size={15} /> : <WifiOff className="wa-officon" size={15} />}<div><b>{item.label}</b><span>{item.state}</span></div></div>)}</section><section className="wa-health"><h2>Meta connection checklist</h2>{metaChecks.map(({ label, next, Icon }) => <div className="wa-healthrow" key={label}><Icon className="wa-officon" size={15} /><div><b>{label} · Not configured</b><span>Next: {next}</span></div></div>)}</section><button className="wa-contact" style={{ marginTop: 8, width: '100%', border: '1px solid #dce8d1' }} onClick={() => { attendanceQuery.refetch(); marketplaceQuery.refetch(); taskQuery.refetch(); }}><RefreshCw size={14} /> Refresh data sources <ChevronRight size={14} /></button></aside>
    </section>
  </main>;
}
