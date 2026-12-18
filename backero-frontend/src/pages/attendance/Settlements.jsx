import React, { useEffect, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, X, Trash2, FileCheck2, BadgeIndianRupee } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Alert, Button, Card, Col, Drawer, Empty, Input, Modal, Row, Select, Space, Table, Tag, Typography } from 'antd';
import dayjs from 'dayjs';

const { Title, Text } = Typography;
const { TextArea } = Input;

const INR = (n) => `₹${Number(n || 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const REASONS = [
  { value: 'RESIGNATION', label: 'Resignation' },
  { value: 'TERMINATION', label: 'Termination' },
  { value: 'RETIREMENT', label: 'Retirement' },
];

const STATUS_COLOR = { DRAFT: 'default', FINALIZED: 'blue', PAID: 'green' };

function ArrearsEditor({ lines, onChange }) {
  const addLine = () => onChange([...lines, { description: '', amount: 0 }]);
  const updateLine = (idx, patch) => onChange(lines.map((line, i) => (i === idx ? { ...line, ...patch } : line)));
  const removeLine = (idx) => onChange(lines.filter((_, i) => i !== idx));
  const total = lines.reduce((sum, l) => sum + (Number(l.amount) || 0), 0);

  return (
    <Space orientation="vertical" style={{ width: '100%' }} size={8}>
      {lines.map((line, idx) => (
        <Row gutter={8} key={idx} align="middle">
          <Col flex="auto">
            <Input
              placeholder="e.g. Unpaid bonus, salary shortfall, loan recovery"
              value={line.description}
              onChange={(e) => updateLine(idx, { description: e.target.value })}
            />
          </Col>
          <Col flex="140px">
            <Input
              type="number" placeholder="Amount" value={line.amount}
              onChange={(e) => updateLine(idx, { amount: e.target.value })}
            />
          </Col>
          <Col flex="32px">
            <Button size="small" danger type="text" icon={<Trash2 size={14} />} onClick={() => removeLine(idx)} />
          </Col>
        </Row>
      ))}
      <Space style={{ width: '100%', justifyContent: 'space-between' }}>
        <Button size="small" icon={<Plus size={13} />} onClick={addLine}>Add Line</Button>
        <Text strong>Arrears Total: {INR(total)}</Text>
      </Space>
      <Text type="secondary" style={{ fontSize: 11 }}>
        Positive amounts are dues owed to the employee (unpaid bonus, reimbursements). Negative amounts are
        recoveries (e.g. an outstanding loan balance) — enter them with a minus sign.
      </Text>
    </Space>
  );
}

function NewSettlementDrawer({ open, onClose, employees }) {
  const qc = useQueryClient();
  const [employeeId, setEmployeeId] = useState('');
  const [reason, setReason] = useState('RESIGNATION');
  const [lastWorkingDay, setLastWorkingDay] = useState('');
  const [arrearsLines, setArrearsLines] = useState([]);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (open) {
      setEmployeeId(''); setReason('RESIGNATION'); setLastWorkingDay('');
      setArrearsLines([]); setNotes('');
    }
  }, [open]);

  const mutation = useMutation({
    mutationFn: () => api.post('/settlements', {
      employee_id: employeeId, reason, last_working_day: lastWorkingDay,
      arrears_lines: arrearsLines.filter((l) => l.description.trim()).map((l) => ({ description: l.description, amount: Number(l.amount) || 0 })),
      notes,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settlements'] });
      toast.success('Settlement created');
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to create settlement'),
  });

  return (
    <Drawer
      open={open} onClose={onClose} size={480} closeIcon={<X size={18} />} title="New Settlement"
      footer={
        <Space style={{ width: '100%' }}>
          <Button style={{ flex: 1 }} onClick={onClose}>Cancel</Button>
          <Button
            type="primary" style={{ flex: 1 }} loading={mutation.isPending}
            disabled={!employeeId || !lastWorkingDay} onClick={() => mutation.mutate()}
          >
            Create
          </Button>
        </Space>
      }
    >
      <Space orientation="vertical" style={{ width: '100%' }} size={16}>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Employee *</Text>
          <Select
            value={employeeId || undefined} onChange={setEmployeeId} style={{ width: '100%' }} placeholder="Select…"
            showSearch optionFilterProp="label" options={employees.map((e) => ({ label: `${e.fullName} (${e.employeeCode})`, value: e._id }))}
          />
        </div>
        <Row gutter={12}>
          <Col span={12}>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Reason *</Text>
            <Select value={reason} onChange={setReason} style={{ width: '100%' }} options={REASONS} />
          </Col>
          <Col span={12}>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Last Working Day *</Text>
            <Input type="date" value={lastWorkingDay} onChange={(e) => setLastWorkingDay(e.target.value)} />
          </Col>
        </Row>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Arrears (optional)</Text>
          <ArrearsEditor lines={arrearsLines} onChange={setArrearsLines} />
        </div>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Notes</Text>
          <TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
        <Text type="secondary" style={{ fontSize: 11 }}>
          Gratuity is calculated automatically on save — (Basic+DA) × 15/26 × completed years of service,
          payable only after 5+ completed years (Payment of Gratuity Act, 1972).
        </Text>
      </Space>
    </Drawer>
  );
}

function EditSettlementDrawer({ settlement, onClose }) {
  const qc = useQueryClient();
  const [lastWorkingDay, setLastWorkingDay] = useState('');
  const [arrearsLines, setArrearsLines] = useState([]);
  const [notes, setNotes] = useState('');

  useEffect(() => {
    if (settlement) {
      setLastWorkingDay(settlement.lastWorkingDay ? settlement.lastWorkingDay.slice(0, 10) : '');
      setArrearsLines(settlement.arrearsLines?.length ? settlement.arrearsLines : []);
      setNotes(settlement.notes || '');
    }
  }, [settlement]);

  const mutation = useMutation({
    mutationFn: () => api.put(`/settlements/${settlement._id}`, {
      last_working_day: lastWorkingDay,
      arrears_lines: arrearsLines.filter((l) => l.description.trim()).map((l) => ({ description: l.description, amount: Number(l.amount) || 0 })),
      notes,
    }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['settlements'] });
      toast.success('Settlement updated');
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to update settlement'),
  });

  if (!settlement) return null;

  return (
    <Drawer
      open={!!settlement} onClose={onClose} size={480} closeIcon={<X size={18} />}
      title={`Edit — ${settlement.employeeId?.fullName || ''}`}
      footer={
        <Space style={{ width: '100%' }}>
          <Button style={{ flex: 1 }} onClick={onClose}>Cancel</Button>
          <Button type="primary" style={{ flex: 1 }} loading={mutation.isPending} onClick={() => mutation.mutate()}>Save</Button>
        </Space>
      }
    >
      <Space orientation="vertical" style={{ width: '100%' }} size={16}>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Last Working Day</Text>
          <Input type="date" value={lastWorkingDay} onChange={(e) => setLastWorkingDay(e.target.value)} />
          <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
            Changing this recalculates gratuity (completed years of service).
          </Text>
        </div>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Arrears</Text>
          <ArrearsEditor lines={arrearsLines} onChange={setArrearsLines} />
        </div>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Notes</Text>
          <TextArea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>
      </Space>
    </Drawer>
  );
}

export default function Settlements() {
  const qc = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [editingSettlement, setEditingSettlement] = useState(null);

  const { data, isLoading } = useQuery({
    queryKey: ['settlements'],
    queryFn: () => api.get('/settlements').then((r) => r.data),
  });
  const settlements = data?.settlements || [];

  const { data: empData } = useQuery({
    queryKey: ['employees-all'],
    queryFn: () => api.get('/employees', { params: { limit: 200 } }).then((r) => r.data),
  });
  const employees = empData?.data || [];

  const finalizeMutation = useMutation({
    mutationFn: (id) => api.post(`/settlements/${id}/finalize`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['settlements'] }); toast.success('Settlement finalized'); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to finalize'),
  });

  const markPaidMutation = useMutation({
    mutationFn: (id) => api.post(`/settlements/${id}/mark-paid`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['settlements'] }); toast.success('Settlement marked as paid'); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to mark as paid'),
  });

  const deleteMutation = useMutation({
    mutationFn: (id) => api.delete(`/settlements/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['settlements'] }); toast.success('Settlement deleted'); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to delete'),
  });

  const columns = [
    { title: 'Employee', key: 'employee', render: (_, s) => `${s.employeeId?.fullName || ''} (${s.employeeId?.employeeCode || ''})` },
    { title: 'Reason', dataIndex: 'reason', key: 'reason' },
    { title: 'Last Working Day', key: 'lastWorkingDay', render: (_, s) => dayjs(s.lastWorkingDay).format('DD MMM YYYY') },
    {
      title: 'Gratuity', key: 'gratuity', align: 'right',
      render: (_, s) => (s.gratuityEligible
        ? <span>{INR(s.gratuityAmount)} <Text type="secondary" style={{ fontSize: 11 }}>({s.gratuityCompletedYears} yrs)</Text></span>
        : <Text type="secondary">Not eligible ({s.gratuityCompletedYears} yrs)</Text>),
    },
    { title: 'Arrears', dataIndex: 'arrearsTotal', key: 'arrearsTotal', align: 'right', render: INR },
    { title: 'Net Payable', dataIndex: 'netPayable', key: 'netPayable', align: 'right', render: (v) => <Text strong>{INR(v)}</Text> },
    { title: 'Status', dataIndex: 'status', key: 'status', align: 'center', render: (v) => <Tag color={STATUS_COLOR[v]}>{v}</Tag> },
    {
      title: 'Actions', key: 'actions', align: 'right',
      render: (_, s) => (
        <Space size={8}>
          {s.status === 'DRAFT' && <Button size="small" onClick={() => setEditingSettlement(s)}>Edit</Button>}
          {s.status === 'DRAFT' && (
            <Button size="small" type="primary" icon={<FileCheck2 size={13} />} loading={finalizeMutation.isPending} onClick={() => finalizeMutation.mutate(s._id)}>
              Finalize
            </Button>
          )}
          {s.status === 'FINALIZED' && (
            <Button size="small" type="primary" icon={<BadgeIndianRupee size={13} />} loading={markPaidMutation.isPending} onClick={() => markPaidMutation.mutate(s._id)}>
              Mark Paid
            </Button>
          )}
          {s.status === 'DRAFT' && (
            <Button
              size="small" danger icon={<Trash2 size={13} />}
              onClick={() => Modal.confirm({
                title: 'Delete this settlement?', okText: 'Delete', okButtonProps: { danger: true },
                onOk: () => deleteMutation.mutate(s._id),
              })}
            />
          )}
        </Space>
      ),
    },
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <Title level={4} style={{ marginBottom: 0 }}>Settlements</Title>
          <Text type="secondary">Full & final settlements — gratuity and arrears on employee exit</Text>
        </div>
        <Button type="primary" icon={<Plus size={14} />} onClick={() => setCreating(true)}>New Settlement</Button>
      </div>

      <Alert
        type="info" showIcon style={{ marginBottom: 16 }}
        title="Settlement workflow"
        description="Create a settlement with the employee's last working day — gratuity is calculated automatically. Add any arrears (dues or recoveries), then Finalize once reviewed, and Mark Paid once the amount is actually paid out."
      />

      <Card styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="_id" columns={columns} dataSource={settlements} loading={isLoading} pagination={false}
          scroll={{ x: 'max-content' }}
          locale={{ emptyText: <Empty description="No settlements yet" /> }}
        />
      </Card>

      <NewSettlementDrawer open={creating} onClose={() => setCreating(false)} employees={employees} />
      <EditSettlementDrawer settlement={editingSettlement} onClose={() => setEditingSettlement(null)} />
    </div>
  );
}
