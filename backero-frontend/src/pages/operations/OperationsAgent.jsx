import React, { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import {
  ArrowUpRight, BellRing, Bot, CalendarClock, Check, ChevronRight,
  CircleAlert, Clock3, MessageCircleMore, RefreshCw, Send, ShieldCheck,
  Sparkles, UserRoundCheck, UsersRound,
} from 'lucide-react';
import dayjs from 'dayjs';
import toast from 'react-hot-toast';
import api from '../../api/axios';
import { useAuthStore } from '../../store/useAuthStore';
import { parseOperationsCommand } from '../../utils/operationsAgentParser';

const priorityTone = { critical: '#be3b30', urgent: '#be3b30', high: '#b15f13', medium: '#716a20', low: '#587366' };

function unwrap(response) {
  return response?.data?.data || response?.data || {};
}

function listFromResponse(response) {
  const value = response?.data ?? response;
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object') return [];
  for (const key of ['users', 'tasks', 'items', 'data']) {
    if (Array.isArray(value[key])) return value[key];
  }
  return value.data && value.data !== value ? listFromResponse(value.data) : [];
}

function firstName(user) {
  return [user?.firstName, user?.lastName].filter(Boolean).join(' ') || 'Unassigned';
}

function statusLabel(task) {
  if (task.isOverdue || (task.dueDate && dayjs(task.dueDate).isBefore(dayjs(), 'day') && !['Completed', 'Achieved'].includes(task.status))) return 'Overdue';
  if (task.status === 'Approval Pending' || task.status === 'Under Review') return 'Awaiting approval';
  const updated = task.updatedAt || task.createdAt;
  if (updated && dayjs().diff(dayjs(updated), 'day') >= 2) return 'Needs update';
  if (task.dueDate && dayjs(task.dueDate).isSame(dayjs(), 'day')) return 'Due today';
  return 'On track';
}

export default function OperationsAgent() {
  const { user } = useAuthStore();
  const queryClient = useQueryClient();
  const [command, setCommand] = useState('');
  const [preview, setPreview] = useState(null);
  const [activity, setActivity] = useState([
    { type: 'monitor', title: 'Local monitor ready', detail: 'This page reads workflow tasks and prepares follow-ups. Scheduled messaging is not enabled yet.', when: 'Now' },
  ]);
  const [filter, setFilter] = useState('All work');

  const tasksQuery = useQuery({
    queryKey: ['operations-agent-tasks'],
    queryFn: async () => {
      const payload = unwrap(await api.get('/tasks?limit=100'));
      return Array.isArray(payload) ? payload : payload.tasks || payload.items || [];
    },
    refetchInterval: 60_000,
  });
  const usersQuery = useQuery({
    queryKey: ['operations-agent-users'],
    queryFn: async () => {
      return listFromResponse(await api.get('/users?limit=100'));
    },
  });
  const tasks = tasksQuery.data || [];
  const users = usersQuery.data || [];

  if (!['founder', 'chairman', 'super_admin', 'admin'].includes(user?.role)) return <Navigate to="/" replace />;

  const monitor = useMemo(() => tasks.map((task) => ({ ...task, agentState: statusLabel(task) })), [tasks]);
  const metrics = useMemo(() => ({
    overdue: monitor.filter((task) => task.agentState === 'Overdue').length,
    needsUpdate: monitor.filter((task) => task.agentState === 'Needs update').length,
    dueToday: monitor.filter((task) => task.agentState === 'Due today').length,
    approvals: monitor.filter((task) => task.agentState === 'Awaiting approval').length,
  }), [monitor]);
  const visible = monitor.filter((task) => filter === 'All work' || task.agentState === filter);
  const attention = monitor.filter((task) => ['Overdue', 'Needs update', 'Awaiting approval'].includes(task.agentState)).slice(0, 4);

  const createTask = useMutation({
    mutationFn: (payload) => api.post('/tasks', payload),
    onSuccess: (response) => {
      const created = unwrap(response).task || {};
      queryClient.invalidateQueries({ queryKey: ['operations-agent-tasks'] });
      setActivity((items) => [{ type: 'created', title: 'Workflow task created', detail: `“${created.title || preview.title}” is now in the live workflow.`, when: 'Just now' }, ...items]);
      toast.success('Task created in workflow');
      setCommand(''); setPreview(null);
    },
    onError: (error) => toast.error(error.response?.data?.message || 'Could not create task'),
  });

  const makePreview = () => {
    if (!command.trim()) return toast.error('Describe the work first');
    setPreview(parseOperationsCommand(command, users));
  };
  const confirm = () => createTask.mutate({
    title: preview.title, description: preview.description, department: preview.department,
    assignedTo: preview.assignedTo || undefined,
    watchers: (preview.watchers || []).filter((id) => id !== preview.assignedTo),
    priority: preview.priority, dueDate: preview.dueDate,
    platform: preview.platform || undefined, taskType: 'Follow-up', tags: ['ai-agent'],
  });

  return (
    <main className="ops-agent" aria-label="AI Operations Agent">
      <style>{`
        .ops-agent{--ink:#202b25;--muted:#69736d;--paper:#fbfaf6;--line:#e8e5dc;--leaf:#5d982d;--leaf-dark:#365f17;--amber:#b46a18;--rose:#b94337;--mist:#edf3e8;background:radial-gradient(circle at 88% -10%,#dceccd 0,transparent 30%),#f6f5f0;min-height:100%;padding:26px 30px 50px;color:var(--ink);font-family:inherit}.ops-agent *{box-sizing:border-box}.oa-header{display:flex;align-items:flex-start;justify-content:space-between;gap:20px;margin-bottom:22px}.oa-kicker{display:flex;gap:8px;align-items:center;color:#527e2b;font-size:12px;font-weight:800;letter-spacing:.09em;text-transform:uppercase}.oa-title{font-size:30px;letter-spacing:-.045em;margin:6px 0 4px;font-weight:780}.oa-sub{margin:0;color:var(--muted);max-width:640px}.oa-live{display:flex;align-items:center;gap:8px;border:1px solid #cfe3bf;background:#f8fff4;padding:8px 12px;border-radius:10px;color:#466f24;font-size:12px;font-weight:700}.oa-dot{width:7px;height:7px;border-radius:50%;background:#67a434;box-shadow:0 0 0 4px #dff0d2}.oa-grid{display:grid;grid-template-columns:minmax(0,1.45fr) minmax(280px,.8fr);gap:18px}.oa-command{position:relative;overflow:hidden;border:1px solid #d8e6cf;background:#fff;padding:24px;min-height:260px;box-shadow:0 12px 34px rgba(62,88,39,.07)}.oa-command:before{content:'';position:absolute;inset:0 auto 0 0;width:5px;background:var(--leaf)}.oa-panel{background:rgba(255,255,255,.8);border:1px solid var(--line);padding:20px}.oa-panel h2,.oa-command h2{font-size:15px;margin:0 0 7px;letter-spacing:-.015em}.oa-small{font-size:12px;color:var(--muted);line-height:1.5}.oa-command textarea{width:100%;min-height:92px;border:1px solid #d8dcd4;background:#fbfcf9;padding:13px;margin:16px 0 10px;resize:vertical;font:inherit;font-size:14px;outline:none}.oa-command textarea:focus{border-color:var(--leaf);box-shadow:0 0 0 3px #eaf4e3}.oa-command-foot{display:flex;justify-content:space-between;align-items:center;gap:12px}.oa-chips{display:flex;gap:6px;flex-wrap:wrap}.oa-chip{border:0;background:#eef2eb;color:#506050;padding:5px 8px;font-size:11px;cursor:pointer}.oa-btn{border:0;background:var(--leaf);color:white;font-weight:700;padding:10px 14px;display:inline-flex;gap:7px;align-items:center;cursor:pointer}.oa-btn:hover{background:var(--leaf-dark)}.oa-btn:disabled{opacity:.55;cursor:not-allowed}.oa-pulse{background:#1f2f24;color:#f6f7f0;position:relative;overflow:hidden}.oa-pulse:after{content:'';position:absolute;width:180px;height:180px;border:1px solid rgba(184,220,146,.22);border-radius:50%;right:-70px;top:-80px}.oa-pulse-row{display:flex;align-items:center;justify-content:space-between;padding:13px 0;border-bottom:1px solid rgba(255,255,255,.1)}.oa-pulse-row:last-child{border:0}.oa-pulse-label{color:#bdd4b6;font-size:12px}.oa-pulse-value{font-weight:760;font-size:14px}.oa-metrics{display:grid;grid-template-columns:repeat(4,1fr);gap:12px;margin:18px 0}.oa-metric{background:#fff;border-top:3px solid var(--tone,#879c7a);padding:15px 16px;border-inline:1px solid var(--line);border-bottom:1px solid var(--line)}.oa-metric strong{display:block;font-size:25px;letter-spacing:-.05em}.oa-metric span{display:block;margin-top:3px;font-size:12px;color:var(--muted)}.oa-lower{display:grid;grid-template-columns:minmax(0,1.15fr) minmax(320px,.85fr);gap:18px;margin-top:18px}.oa-section{background:#fff;border:1px solid var(--line);padding:19px}.oa-section-head{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:12px}.oa-section-head h2{font-size:16px;margin:0}.oa-link{font-size:12px;color:#4c7f26;text-decoration:none;font-weight:700}.oa-alert{display:grid;grid-template-columns:6px 1fr auto;gap:11px;align-items:center;padding:11px 0;border-bottom:1px solid #eeece6}.oa-alert:last-child{border-bottom:0}.oa-alertbar{height:32px;background:var(--bar,#b46a18)}.oa-alert-title{font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.oa-alert-meta{font-size:11px;color:var(--muted);margin-top:3px}.oa-badge{font-size:10px;font-weight:800;text-transform:uppercase;letter-spacing:.06em;color:var(--badge,#b46a18);background:#fff5e9;padding:5px 6px}.oa-brief{background:#f3f7ef;border:1px solid #dce9d2;position:relative}.oa-brief p{font-size:14px;line-height:1.55;margin:9px 0 14px}.oa-brief ul{list-style:none;padding:0;margin:0}.oa-brief li{font-size:12px;padding:8px 0;border-top:1px solid #dce7d6;display:flex;gap:8px}.oa-monitor{margin-top:18px;background:#fff;border:1px solid var(--line);padding:19px}.oa-filters{display:flex;gap:6px;flex-wrap:wrap}.oa-filter{background:#f3f3ef;border:0;padding:6px 9px;font-size:11px;color:#56615a;cursor:pointer}.oa-filter.active{background:#e0efd5;color:#416d1e;font-weight:800}.oa-table{width:100%;border-collapse:collapse;margin-top:12px}.oa-table th{text-align:left;font-size:10px;letter-spacing:.08em;text-transform:uppercase;color:#8a908a;padding:9px 8px;border-bottom:1px solid var(--line)}.oa-table td{padding:11px 8px;border-bottom:1px solid #f0efe9;font-size:12px}.oa-table tr:last-child td{border-bottom:0}.oa-task{font-weight:700;max-width:300px}.oa-owner{display:flex;align-items:center;gap:6px}.oa-avatar{width:22px;height:22px;border-radius:50%;display:grid;place-items:center;background:#e6eee0;color:#537e2e;font-size:10px;font-weight:800}.oa-state{font-size:10px;font-weight:800}.oa-timeline{margin:0;padding:0;list-style:none}.oa-event{display:grid;grid-template-columns:27px 1fr;gap:10px;padding:10px 0;border-bottom:1px solid #f0eee8}.oa-event:last-child{border:0}.oa-event-icon{height:26px;width:26px;display:grid;place-items:center;background:#eef5e9;color:#568a2d}.oa-event h3{font-size:12px;margin:0 0 2px}.oa-event p{font-size:11px;color:var(--muted);margin:0;line-height:1.35}.oa-event time{font-size:10px;color:#99a199}.oa-preview{margin-top:14px;background:#f8fbf5;border:1px solid #d5e5c8;padding:14px}.oa-preview-head{display:flex;align-items:center;justify-content:space-between;gap:8px;color:#477624;font-size:12px;font-weight:800}.oa-preview-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:9px;margin:12px 0}.oa-field{background:#fff;border:1px solid #e3eadc;padding:8px}.oa-field span{font-size:10px;color:#84907d;text-transform:uppercase;letter-spacing:.06em;display:block}.oa-field strong{font-size:12px;margin-top:2px;display:block}.oa-select{border:1px solid #d8dcd4;background:white;padding:7px;width:100%;font:inherit;font-size:12px}.oa-empty{padding:26px;text-align:center;color:var(--muted);font-size:13px}.oa-loading{padding:18px;color:var(--muted);font-size:13px}@media(max-width:900px){.ops-agent{padding:20px 16px}.oa-grid,.oa-lower{grid-template-columns:1fr}.oa-metrics{grid-template-columns:repeat(2,1fr)}.oa-header{flex-direction:column}.oa-table th:nth-child(3),.oa-table td:nth-child(3){display:none}}@media(max-width:540px){.oa-command-foot{align-items:flex-start;flex-direction:column}.oa-metrics{gap:8px}.oa-preview-grid{grid-template-columns:1fr}.oa-table th:nth-child(4),.oa-table td:nth-child(4){display:none}}
      `}</style>

      <header className="oa-header">
        <div>
          <div className="oa-kicker"><Sparkles size={14} /> Founder control room</div>
          <h1 className="oa-title">AI Operations Agent</h1>
          <p className="oa-sub">Tell the agent what needs to happen. It prepares the workflow action, follows progress, and surfaces work that needs your attention.</p>
        </div>
        <div className="oa-live"><span className="oa-dot" /> Local agent · workflow connected</div>
      </header>

      <section className="oa-grid">
        <section className="oa-command" aria-label="Task command">
          <div className="oa-kicker"><MessageCircleMore size={14} /> Command dock</div>
          <h2>What should the team do?</h2>
          <div className="oa-small">The local agent extracts a task preview first. Nothing is created until you confirm.</div>
          <textarea value={command} onChange={(e) => setCommand(e.target.value)} placeholder="Example: Assign Meesho sales report to Anu by Friday, high priority." aria-label="Describe work to create" />
          <div className="oa-command-foot">
            <div className="oa-chips">
              {['Follow up on pending approvals today', 'Create Amazon listing audit for Friday', 'Remind marketing team for daily update'].map((sample) => <button key={sample} className="oa-chip" onClick={() => setCommand(sample)}>{sample}</button>)}
            </div>
            <button className="oa-btn" onClick={makePreview}><Sparkles size={15} /> Prepare action</button>
          </div>
          {preview && <div className="oa-preview">
            <div className="oa-preview-head"><span><ShieldCheck size={14} style={{ verticalAlign: 'middle' }} /> Local agent preview</span><span>Not created yet</span></div>
            <div className="oa-preview-grid">
              <div className="oa-field"><span>Task</span><strong>{preview.title}</strong></div>
              <div className="oa-field"><span>Due</span><strong>{dayjs(preview.dueDate).format('DD MMM, ddd')}</strong></div>
              <div className="oa-field"><span>Priority</span><strong style={{ color: priorityTone[preview.priority] }}>{preview.priority}</strong></div>
              <div className="oa-field"><span>Department</span><strong>{preview.department}</strong></div>
              <div className="oa-field"><span>Owner</span><select className="oa-select" value={preview.assignedTo} onChange={(e) => setPreview({ ...preview, assignedTo: e.target.value })}><option value="">Assign later</option>{users.map((user) => <option key={user._id} value={user._id}>{firstName(user)}{user.department ? ` · ${user.department}` : ''}</option>)}</select></div>
              {preview.watchers?.length > 0 && <div className="oa-field"><span>Also watching</span><strong>{preview.assigneeNames?.slice(1).join(', ') || 'Additional team members'}</strong></div>}
              <div className="oa-field"><span>Automation</span><strong>{preview.reminder}</strong></div>
            </div>
            <button className="oa-btn" disabled={createTask.isPending} onClick={confirm}>{createTask.isPending ? 'Creating…' : <><Check size={15} /> Confirm & create task</>}</button>
          </div>}
        </section>

        <aside className="oa-panel oa-pulse" aria-label="Agent pulse">
          <div className="oa-kicker" style={{ color: '#bddaac' }}><Bot size={15} /> Agent pulse</div>
          <h2 style={{ marginTop: 8 }}>Next operational sweep</h2>
          <div className="oa-small" style={{ color: '#bdd0bd' }}>The monitor checks active workflow work and keeps human approval in the loop.</div>
          <div className="oa-pulse-row"><span className="oa-pulse-label">Reminder automation</span><span className="oa-pulse-value">Not configured</span></div>
          <div className="oa-pulse-row"><span className="oa-pulse-label">Escalations ready</span><span className="oa-pulse-value">{metrics.overdue}</span></div>
          <div className="oa-pulse-row"><span className="oa-pulse-label">Employee updates expected</span><span className="oa-pulse-value">{metrics.needsUpdate}</span></div>
          <div className="oa-pulse-row"><span className="oa-pulse-label">Daily briefing</span><span className="oa-pulse-value">On demand</span></div>
        </aside>
      </section>

      <section className="oa-metrics" aria-label="Operations health">
        {[
          ['Overdue', metrics.overdue, '#b94337', 'Needs escalation'], ['Needs update', metrics.needsUpdate, '#b46a18', 'No recent owner update'], ['Due today', metrics.dueToday, '#6f7623', 'Watch before close'], ['Awaiting approval', metrics.approvals, '#52777b', 'Founder or manager action'],
        ].map(([label, value, color, note]) => <div className="oa-metric" key={label} style={{ '--tone': color }}><strong>{value}</strong><span>{label}</span><div style={{ color, fontSize: 10, marginTop: 7, fontWeight: 700 }}>{note}</div></div>)}
      </section>

      <section className="oa-lower">
        <section className="oa-section">
          <div className="oa-section-head"><div><h2>Needs your attention</h2><div className="oa-small">The agent has not messaged anyone yet — review the queue first.</div></div><Link className="oa-link" to="/tasks/team">Open task board <ArrowUpRight size={13} /></Link></div>
          {tasksQuery.isLoading ? <div className="oa-loading">Reading workflow tasks…</div> : tasksQuery.isError ? <div className="oa-empty">Could not read workflow tasks. Use refresh to try again.</div> : attention.length ? attention.map((task) => {
            const state = task.agentState; const color = state === 'Overdue' ? '#b94337' : state === 'Awaiting approval' ? '#52777b' : '#b46a18';
            return <div className="oa-alert" key={task._id}><span className="oa-alertbar" style={{ '--bar': color }} /><div><div className="oa-alert-title">{task.title}</div><div className="oa-alert-meta">{firstName(task.assignedTo)} · {task.department || 'No department'} · {task.dueDate ? `Due ${dayjs(task.dueDate).format('DD MMM')}` : 'No due date'}</div></div><span className="oa-badge" style={{ '--badge': color }}>{state}</span></div>;
          }) : <div className="oa-empty"><UserRoundCheck size={22} /><br />No urgent workflow attention right now.</div>}
        </section>
        <aside className="oa-section oa-brief">
          <div className="oa-section-head"><h2>Today’s briefing</h2><CalendarClock size={17} color="#5f8e31" /></div>
          <p>{metrics.overdue ? `${metrics.overdue} task${metrics.overdue > 1 ? 's are' : ' is'} overdue and should be reviewed before assigning more work.` : 'No overdue work. The team is ready for the next operating cycle.'}</p>
          <ul><li><BellRing size={14} color="#b46a18" /> Review {metrics.needsUpdate} task{metrics.needsUpdate !== 1 ? 's' : ''} without a recent update.</li><li><UsersRound size={14} color="#52777b" /> {metrics.approvals} item{metrics.approvals !== 1 ? 's' : ''} waiting for a decision.</li><li><Clock3 size={14} color="#5d982d" /> Daily summary is available here whenever you open the agent.</li></ul>
        </aside>
      </section>

      <section className="oa-monitor">
        <div className="oa-section-head"><div><h2>Workflow monitor</h2><div className="oa-small">Real tasks from the current workflow. The suggested next action is local until messaging automation is configured.</div></div><button className="oa-filter" onClick={() => tasksQuery.refetch()}><RefreshCw size={12} /> Refresh</button></div>
        <div className="oa-filters">{['All work', 'Overdue', 'Needs update', 'Due today', 'Awaiting approval'].map((item) => <button key={item} className={`oa-filter ${filter === item ? 'active' : ''}`} onClick={() => setFilter(item)}>{item}</button>)}</div>
        {tasksQuery.isLoading ? <div className="oa-loading">Loading monitor…</div> : tasksQuery.isError ? <div className="oa-empty">Workflow monitor is unavailable right now. Refresh to retry.</div> : <table className="oa-table"><thead><tr><th>Work item</th><th>Owner</th><th>Due</th><th>Agent signal</th><th>Next action</th></tr></thead><tbody>{visible.slice(0, 12).map((task) => {
          const color = task.agentState === 'Overdue' ? '#b94337' : task.agentState === 'On track' ? '#5d982d' : '#b46a18';
          return <tr key={task._id}><td className="oa-task">{task.title}<div className="oa-small">{task.status || 'Pending'} · {task.priority || 'medium'} priority</div></td><td><div className="oa-owner"><span className="oa-avatar">{firstName(task.assignedTo).slice(0, 1)}</span>{firstName(task.assignedTo)}</div></td><td>{task.dueDate ? dayjs(task.dueDate).format('DD MMM') : '—'}</td><td><span className="oa-state" style={{ color }}>{task.agentState}</span></td><td>{task.agentState === 'Overdue' ? 'Escalate for review' : task.agentState === 'Needs update' ? 'Prepare reminder' : task.agentState === 'Awaiting approval' ? 'Request decision' : 'Keep watching'} <ChevronRight size={13} style={{ verticalAlign: 'middle' }} /></td></tr>;
        })}</tbody></table>}
        {!tasksQuery.isLoading && !tasksQuery.isError && !visible.length && <div className="oa-empty">No matching tasks in the workflow monitor.</div>}
      </section>

      <section className="oa-lower" style={{ gridTemplateColumns: 'minmax(0,1fr) minmax(300px,.7fr)' }}>
        <section className="oa-section"><div className="oa-section-head"><h2>Agent activity</h2><span className="oa-small">Local audit trail</span></div><ol className="oa-timeline">{activity.map((event, index) => <li className="oa-event" key={`${event.title}-${index}`}><span className="oa-event-icon">{event.type === 'created' ? <Check size={14} /> : event.type === 'monitor' ? <Bot size={14} /> : <CircleAlert size={14} />}</span><div><h3>{event.title} <time>{event.when}</time></h3><p>{event.detail}</p></div></li>)}</ol></section>
        <aside className="oa-section"><div className="oa-section-head"><h2>Safety boundary</h2><ShieldCheck size={17} color="#5d982d" /></div><p className="oa-small">The agent can prepare and create workflow tasks after your confirmation. WhatsApp reminders, approval decisions and escalations remain human-approved until you enable those policies.</p><div className="oa-kicker" style={{ color: '#5d982d', marginTop: 14 }}><Check size={13} /> Confirmation required</div></aside>
      </section>
    </main>
  );
}
