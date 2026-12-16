import React, { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { PlusOutlined, ThunderboltOutlined, ExclamationCircleFilled, ClockCircleOutlined, CheckCircleFilled } from '@ant-design/icons';
import { Avatar, Button, Card, DatePicker, Grid, Input, Modal, Progress, Select, Spin, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { format, formatDistanceToNow, isPast } from 'date-fns';
import api from '../../api/axios';
import { useAuthStore } from '../../store/useAuthStore';
import TaskForm from './TaskForm';

const { Title, Text } = Typography;

const STATUS_COLOR = {
  Pending: 'default', Assigned: 'blue', 'In Progress': 'gold', 'Approval Pending': 'purple',
  'Changes Requested': 'red', Completed: 'green', Achieved: 'gold', Reopened: 'orange',
  Cancelled: 'default', 'Under Review': 'purple',
};
const PRIORITY_COLOR = { critical: 'red', urgent: 'volcano', high: 'orange', medium: 'gold', low: 'default' };

const DEPTS = ['Marketing', 'Marketplace', 'Sales', 'Production', 'R&D', 'Operations', 'Accounts & Finance'];
const STATUSES = ['Pending', 'Assigned', 'In Progress', 'Approval Pending', 'Changes Requested', 'Completed', 'Cancelled'];
const HEALTH = {
  blocked: { label: 'Blocked', color: 'red' }, overdue: { label: 'Overdue', color: 'volcano' },
  awaiting_review: { label: 'Review needed', color: 'purple' }, unacknowledged: { label: 'Unacknowledged', color: 'gold' },
  stale: { label: 'Update overdue', color: 'orange' }, due_today: { label: 'Due today', color: 'blue' },
  on_track: { label: 'On track', color: 'green' },
};

function HealthMetric({ label, value, color, icon }) {
  return <div style={{ minWidth: 112, padding: '10px 12px', borderInlineStart: `3px solid ${color}`, background: '#fff', borderRadius: 8, boxShadow: '0 1px 2px rgba(15,23,42,.05)' }}>
    <Text type="secondary" style={{ display: 'block', fontSize: 11 }}>{icon} {label}</Text>
    <Text strong style={{ fontSize: 21, lineHeight: 1.15 }}>{value}</Text>
  </div>;
}

export default function TeamTasks() {
  const [showForm, setShowForm] = useState(false);
  const [dept, setDept] = useState();
  const [status, setStatus] = useState();
  const [recoveryTask, setRecoveryTask] = useState(null);
  const [recoveryEta, setRecoveryEta] = useState(null);
  const [recoveryPlan, setRecoveryPlan] = useState('');
  const { isManagerOrAbove } = useAuthStore();
  const qc = useQueryClient();
  const navigate = useNavigate();

  const { data, isLoading } = useQuery({
    queryKey: ['tasks', 'team', dept, status],
    queryFn: () => api.get('/tasks', { params: { limit: 50, department: dept, status } }).then((r) => r.data),
  });

  const tasks = data?.data || [];
  const manager = isManagerOrAbove();
  const screens = Grid.useBreakpoint();
  const { data: attentionData, isLoading: attentionLoading } = useQuery({
    queryKey: ['tasks', 'attention'],
    queryFn: () => api.get('/tasks/attention').then((r) => r.data),
    enabled: manager,
    refetchInterval: 60 * 1000,
  });
  const attention = attentionData?.counters || {};
  const attentionItems = attentionData?.items || [];
  const actionItems = attentionItems.filter((item) => item.health !== 'on_track').slice(0, 8);
  const recoveryMutation = useMutation({
    mutationFn: () => api.post(`/tasks/${recoveryTask._id}/overdue-recovery`, { expectedCompletionAt: recoveryEta?.toISOString(), plan: recoveryPlan }),
    onSuccess: () => { setRecoveryTask(null); setRecoveryEta(null); setRecoveryPlan(''); qc.invalidateQueries({ queryKey: ['tasks', 'attention'] }); },
  });

  const columns = [
    {
      title: 'Task',
      dataIndex: 'title',
      render: (title, task) => (
        <div>
          <div style={{ fontWeight: 500 }}>{title}</div>
          <Text type="secondary" style={{ fontSize: 12 }}>{task.department}{task.platform ? ` • ${task.platform}` : ''}</Text>
        </div>
      ),
    },
    {
      title: 'Assigned To',
      dataIndex: 'assignedTo',
      render: (assignedTo) => assignedTo ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
          <Avatar size={24} src={assignedTo.avatar}>{assignedTo.firstName?.[0]}</Avatar>
          <span>{assignedTo.firstName} {assignedTo.lastName}</span>
        </div>
      ) : <Text type="secondary">Unassigned</Text>,
    },
    {
      title: 'Ownership',
      key: 'ownership',
      align: 'center',
      render: (_, task) => task.assignedTo ? <Tag color={task.acknowledgedAt ? 'green' : 'gold'}>{task.acknowledgedAt ? 'Acknowledged' : 'Awaiting accept'}</Tag> : <Text type="secondary">Unassigned</Text>,
    },
    {
      title: 'Status',
      dataIndex: 'status',
      align: 'center',
      render: (s) => <Tag color={STATUS_COLOR[s] || 'default'}>{s}</Tag>,
    },
    {
      title: 'Priority',
      dataIndex: 'priority',
      align: 'center',
      render: (p) => <Tag color={PRIORITY_COLOR[p]}>{p?.toUpperCase()}</Tag>,
    },
    {
      title: 'Progress',
      dataIndex: 'progress',
      align: 'center',
      width: 140,
      render: (progress) => <Progress percent={progress || 0} size="small" />,
    },
    {
      title: 'Work update',
      dataIndex: 'lastUpdateAt',
      render: (lastUpdateAt, task) => {
        const stale = task.status === 'In Progress' && (!lastUpdateAt || new Date(lastUpdateAt) < new Date(Date.now() - 2 * 60 * 60 * 1000));
        return <Text type={stale ? 'warning' : 'secondary'} style={{ fontSize: 12 }}>{lastUpdateAt ? formatDistanceToNow(new Date(lastUpdateAt), { addSuffix: true }) : 'No work update'}</Text>;
      },
    },
    {
      title: 'Due Date',
      dataIndex: 'dueDate',
      align: 'right',
      render: (dueDate, task) => {
        const due = dueDate ? new Date(dueDate) : null;
        const isOverdue = due && isPast(due) && task.status !== 'Completed';
        return <Text type={isOverdue ? 'danger' : 'secondary'} style={{ fontSize: 12 }}>{due ? format(due, 'dd MMM yyyy') : '—'}</Text>;
      },
    },
    {
      title: '',
      key: 'actions',
      align: 'right',
      render: (_, task) => (
        <Button type="link" size="small" icon={<ThunderboltOutlined />} onClick={() => navigate(`/workflow/${task._id}`)}>
          Workflow
        </Button>
      ),
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <Title level={4} style={{ marginBottom: 0 }}>Team Tasks</Title>
          <Text type="secondary">{tasks.length} tasks</Text>
        </div>
        {isManagerOrAbove() && (
          <Button type="primary" icon={<PlusOutlined />} onClick={() => setShowForm(true)}>New Task</Button>
        )}
      </div>

      {manager && (
        <section style={{ marginBottom: 18 }} aria-label="Manager task control tower">
          <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 12, marginBottom: 8 }}>
            <div>
              <Text strong style={{ fontSize: 13, letterSpacing: .2 }}>MANAGER CONTROL TOWER</Text>
              <Text type="secondary" style={{ display: 'block', fontSize: 12 }}>Only work requiring intervention is shown below. Work updates become stale after 2 hours.</Text>
            </div>
            <Text type="secondary" style={{ fontSize: 11 }}>{attentionLoading ? 'Refreshing…' : 'Live team accountability'}</Text>
          </div>
          <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
            <HealthMetric label="Active" value={attention.active || 0} color="#669c2c" icon={<CheckCircleFilled />} />
            <HealthMetric label="Blocked" value={attention.blocked || 0} color="#dc2626" icon={<ExclamationCircleFilled />} />
            <HealthMetric label="Overdue" value={attention.overdue || 0} color="#ea580c" icon={<ExclamationCircleFilled />} />
            <HealthMetric label="Updates stale" value={attention.stale || 0} color="#d97706" icon={<ClockCircleOutlined />} />
            <HealthMetric label="Need acceptance" value={attention.unacknowledged || 0} color="#b7791f" icon={<ClockCircleOutlined />} />
            <HealthMetric label="Awaiting review" value={attention.awaitingReview || 0} color="#6d28d9" icon={<ClockCircleOutlined />} />
          </div>
          <Card size="small" bodyStyle={{ padding: 0 }} style={{ borderColor: 'rgba(15,23,42,.1)' }}>
            {attentionLoading ? <div style={{ textAlign: 'center', padding: 22 }}><Spin /></div> : actionItems.length === 0 ? (
              <div style={{ padding: 20, color: '#4d7c0f' }}><CheckCircleFilled style={{ marginRight: 8 }} />All active tasks are on track. No manager intervention needed.</div>
            ) : actionItems.map((item) => {
              const health = HEALTH[item.health] || HEALTH.on_track;
              const owner = item.assignedTo ? `${item.assignedTo.firstName || ''} ${item.assignedTo.lastName || ''}`.trim() : 'Unassigned';
              return <div key={item._id} style={{ display: 'grid', gridTemplateColumns: screens.md ? 'minmax(220px,1.8fr) minmax(130px,.8fr) minmax(160px,1fr) auto' : '1fr', alignItems: 'center', gap: screens.md ? 12 : 8, padding: '11px 14px', borderBottom: '1px solid rgba(15,23,42,.06)' }}>
                <div style={{ minWidth: 0 }}><Text strong ellipsis style={{ display: 'block' }}>{item.title}</Text><Text type="secondary" style={{ fontSize: 12 }}>{item.department} · {owner}</Text></div>
                <Tag color={health.color} style={{ width: 'fit-content' }}>{health.label}</Tag>
                <div><Text strong style={{ display: 'block', fontSize: 12 }}>{item.nextAction}</Text><Text type="secondary" style={{ fontSize: 11 }}>{item.lastUpdateAt ? `Last update ${formatDistanceToNow(new Date(item.lastUpdateAt), { addSuffix: true })}` : 'No work update recorded'}</Text></div>
                {item.overdue && !item.overdueRecovery?.respondedAt ? <Button size="small" danger onClick={() => setRecoveryTask(item)}>Set ETA</Button> : <Button size="small" type="link" icon={<ThunderboltOutlined />} onClick={() => navigate(`/workflow/${item._id}`)}>Open</Button>}
              </div>;
            })}
          </Card>
        </section>
      )}

      <div style={{ display: 'flex', gap: 12, marginBottom: 16 }}>
        <Select
          allowClear
          placeholder="All Departments"
          style={{ width: 200 }}
          value={dept}
          onChange={setDept}
          options={DEPTS.map((d) => ({ label: d, value: d }))}
        />
        <Select
          allowClear
          placeholder="All Statuses"
          style={{ width: 200 }}
          value={status}
          onChange={setStatus}
          options={STATUSES.map((s) => ({ label: s, value: s }))}
        />
      </div>

      {isLoading ? (
        <div style={{ textAlign: 'center', padding: 60 }}><Spin size="large" /></div>
      ) : (
        <Table rowKey="_id" columns={columns} dataSource={tasks} pagination={false} />
      )}

      {showForm && (
        <TaskForm
          onClose={() => setShowForm(false)}
          onSuccess={() => { setShowForm(false); qc.invalidateQueries({ queryKey: ['tasks'] }); }}
        />
      )}
      <Modal open={!!recoveryTask} title="Overdue task recovery response" okText="Record ETA" confirmLoading={recoveryMutation.isPending} okButtonProps={{ disabled: !recoveryEta || !recoveryPlan.trim() }} onCancel={() => setRecoveryTask(null)} onOk={() => recoveryMutation.mutate()}>
        <Text type="secondary" style={{ display: 'block', marginBottom: 12 }}>Record when this task will be completed and what will be done to recover it. This is visible to the employee and admins.</Text>
        <DatePicker showTime value={recoveryEta} onChange={setRecoveryEta} disabledDate={(d) => d && d < dayjs().startOf('day')} style={{ width: '100%', marginBottom: 10 }} placeholder="Expected completion" />
        <Input.TextArea value={recoveryPlan} onChange={(e) => setRecoveryPlan(e.target.value)} rows={3} placeholder="Recovery plan: owner action, support needed, and next checkpoint" />
      </Modal>
    </div>
  );
}
