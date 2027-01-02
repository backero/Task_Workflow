import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { CalendarCheck, CalendarDays, Search, TriangleAlert, Settings as SettingsIcon, X, Clock, ShieldCheck, FileDown } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Button, Card, Col, DatePicker, Drawer, Empty, Input, Modal, Row, Select, Space, Statistic, Table, Tabs, Tag, Typography } from 'antd';
import dayjs from 'dayjs';
import { usePermissions } from '../../store/usePermissions';
import { useSocketStore } from '../../store/useSocketStore';
import HolidaysCard from '../../components/attendance/HolidaysCard';

const { Title, Text, Paragraph } = Typography;
const { TextArea } = Input;

const STATUS_COLOR = {
  PRESENT: 'green', ABSENT: 'red', LATE: 'gold', HALF_DAY: 'orange', EARLY_LEAVE: 'cyan',
  ON_LEAVE: 'blue', HOLIDAY: 'purple', WEEK_OFF: 'default', MISSING_PUNCH: 'red', INCOMPLETE: 'volcano',
};

function fmtTime(v) {
  return v ? dayjs(v).format('HH:mm:ss') : '—';
}
function fmtDateTime(v) {
  return v ? dayjs(v).format('DD MMM, HH:mm:ss') : '—';
}

// ── Employee history + correction drawer ────────────────────────────────────
function EmployeeAttendanceDrawer({ employeeId, employeeLabel, open, onClose, hasPermission }) {
  const qc = useQueryClient();
  const [reason, setReason] = useState('');
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [pendingCorrection, setPendingCorrection] = useState(null); // { attendanceId, correctionId } — session-local only

  const { data, isLoading } = useQuery({
    queryKey: ['attendance-history', employeeId],
    queryFn: () => api.get(`/attendance/${employeeId}`).then((r) => r.data),
    enabled: open && !!employeeId,
  });
  const rows = data?.attendance || [];

  const correctMutation = useMutation({
    mutationFn: ({ attendanceId, body }) => api.post(`/attendance/${attendanceId}/correct`, body),
    onSuccess: (res, { attendanceId }) => {
      qc.invalidateQueries({ queryKey: ['attendance-history', employeeId] });
      qc.invalidateQueries({ queryKey: ['attendance-today'] });
      if (res.data.correction) {
        setPendingCorrection({ attendanceId, correctionId: res.data.correction._id });
        toast.success('Correction submitted for approval (period is finalized)');
      } else {
        toast.success('Correction applied');
      }
      setReason(''); setCheckIn(''); setCheckOut('');
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to request correction'),
  });

  const approveMutation = useMutation({
    mutationFn: ({ attendanceId, correctionId }) => api.post(`/attendance/${attendanceId}/correct/${correctionId}/approve`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance-history', employeeId] });
      qc.invalidateQueries({ queryKey: ['attendance-today'] });
      setPendingCorrection(null);
      toast.success('Correction approved');
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to approve — a different approver than the requester is required'),
  });

  const rejectMutation = useMutation({
    mutationFn: ({ attendanceId, correctionId }) => api.post(`/attendance/${attendanceId}/correct/${correctionId}/reject`),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['attendance-history', employeeId] });
      qc.invalidateQueries({ queryKey: ['attendance-today'] });
      setPendingCorrection(null);
      toast.success('Correction rejected');
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to reject — a different approver than the requester is required'),
  });

  const latest = rows[0];

  return (
    <Drawer open={open} onClose={onClose} size={480} closeIcon={<X size={18} />} title={employeeLabel || 'Attendance History'}>
      {isLoading ? (
        <div style={{ textAlign: 'center', padding: 40 }}><Text type="secondary">Loading…</Text></div>
      ) : (
        <Space orientation="vertical" style={{ width: '100%' }} size={20}>
          {hasPermission('attendance:correct') && latest && (
            <Card size="small" title="Request Correction (most recent day)">
              <Space orientation="vertical" style={{ width: '100%' }} size={10}>
                <Text type="secondary" style={{ fontSize: 12 }}>{dayjs(latest.attendanceDate).format('DD MMM YYYY')} — current: {fmtTime(latest.checkIn)} → {fmtTime(latest.checkOut)}</Text>
                <Row gutter={8}>
                  <Col span={12}>
                    <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>New Check-in</Text>
                    <Input type="datetime-local" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
                  </Col>
                  <Col span={12}>
                    <Text style={{ fontSize: 12, display: 'block', marginBottom: 4 }}>New Check-out</Text>
                    <Input type="datetime-local" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
                  </Col>
                </Row>
                <TextArea rows={2} placeholder="Reason (min 5 characters)" value={reason} onChange={(e) => setReason(e.target.value)} />
                <Button
                  type="primary" size="small" loading={correctMutation.isPending}
                  disabled={reason.trim().length < 5 || (!checkIn && !checkOut)}
                  onClick={() => correctMutation.mutate({
                    attendanceId: latest._id,
                    body: { reason, check_in: checkIn || undefined, check_out: checkOut || undefined },
                  })}
                >
                  Submit Correction
                </Button>

                {pendingCorrection?.attendanceId === latest._id && hasPermission('period:finalize') && (
                  <Card size="small" style={{ background: '#fffbeb', borderColor: '#fde68a' }}>
                    <Space size={6} style={{ marginBottom: 8 }}><Clock size={13} /><Text style={{ fontSize: 12 }}>Pending approval — you just submitted this.</Text></Space>
                    <Space size={8}>
                      <Button size="small" type="primary" loading={approveMutation.isPending} onClick={() => approveMutation.mutate(pendingCorrection)}>Approve Correction</Button>
                      <Button size="small" danger loading={rejectMutation.isPending} onClick={() => rejectMutation.mutate(pendingCorrection)}>Reject</Button>
                    </Space>
                    <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>A different admin than the requester must approve or reject — self-decision is blocked.</Text>
                  </Card>
                )}
              </Space>
            </Card>
          )}

          <div>
            <Title level={5} style={{ marginBottom: 8 }}>History</Title>
            {!rows.length ? <Empty description="No attendance records yet" /> : (
              <Space orientation="vertical" style={{ width: '100%' }} size={8}>
                {rows.map((r) => (
                  <Card key={r._id} size="small">
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                      <Text strong style={{ fontSize: 13 }}>{dayjs(r.attendanceDate).format('DD MMM YYYY')}</Text>
                      <Tag color={STATUS_COLOR[r.status] || 'default'}>{r.status || 'NO RECORD'}</Tag>
                    </div>
                    {r.sessions?.length > 1 ? (
                      <Space orientation="vertical" size={2}>
                        {r.sessions.map((s, i) => (
                          <Text key={i} type="secondary" style={{ fontSize: 12 }}>{fmtTime(s.checkIn)} → {fmtTime(s.checkOut)}</Text>
                        ))}
                        <Text type="secondary" style={{ fontSize: 11 }}>{r.workedHours?.toFixed(2)}h worked across {r.sessions.length} sessions</Text>
                      </Space>
                    ) : (
                      <Text type="secondary" style={{ fontSize: 12 }}>{fmtTime(r.checkIn)} → {fmtTime(r.checkOut)}</Text>
                    )}
                    {r.isCorrected && <Tag color="blue" style={{ marginLeft: 8, fontSize: 10 }}>Corrected</Tag>}
                  </Card>
                ))}
              </Space>
            )}
          </div>
        </Space>
      )}
    </Drawer>
  );
}

// ── Manage Periods drawer ────────────────────────────────────────────────────
function ManagePeriodsDrawer({ open, onClose, hasPermission }) {
  const qc = useQueryClient();
  const [configForm, setConfigForm] = useState({ period_start_day: 21, period_end_day: 20, effective_from: '' });
  const [reprocessForm, setReprocessForm] = useState({ employee_id: '', date_from: '', date_to: '' });

  const { data: currentData } = useQuery({
    queryKey: ['period-current'],
    queryFn: () => api.get('/attendance/periods/current').then((r) => r.data),
    enabled: open,
  });
  const { data: configsData } = useQuery({
    queryKey: ['period-configs'],
    queryFn: () => api.get('/attendance/periods/config').then((r) => r.data),
    enabled: open,
  });
  const period = currentData?.period;
  const configs = configsData?.configs || [];

  const addConfig = useMutation({
    mutationFn: (body) => api.post('/attendance/periods/config', body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['period-configs'] }); toast.success('Period config added'); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to add config'),
  });

  const finalize = useMutation({
    mutationFn: (periodId) => api.post(`/attendance/periods/${periodId}/finalize`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['period-current'] }); toast.success('Period finalized'); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to finalize'),
  });

  const reprocess = useMutation({
    mutationFn: (body) => api.post('/attendance/admin/reprocess', body),
    onSuccess: (res) => {
      const { processedCount, flaggedForReviewCount } = res.data;
      toast.success(`Reprocessed ${processedCount}, flagged ${flaggedForReviewCount} for review`);
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Reprocess failed'),
  });

  return (
    <Drawer open={open} onClose={onClose} size={440} closeIcon={<X size={18} />} title="Manage Attendance Periods">
      <Space orientation="vertical" style={{ width: '100%' }} size={20}>
        <Card size="small" title="Current Period">
          {period ? (
            <Space orientation="vertical" size={4}>
              <Text style={{ fontSize: 13 }}>{dayjs(period.periodStart).format('DD MMM')} — {dayjs(period.periodEnd).format('DD MMM YYYY')}</Text>
              <Tag color={period.status === 'FINALIZED' ? 'green' : 'blue'}>{period.status}</Tag>
              {hasPermission('period:finalize') && period.status !== 'FINALIZED' && (
                <Button size="small" danger onClick={() => finalize.mutate(period._id)} loading={finalize.isPending} style={{ marginTop: 8 }}>
                  Finalize Period
                </Button>
              )}
            </Space>
          ) : <Text type="secondary">No current period.</Text>}
        </Card>

        {hasPermission('period:configure') && (
          <Card size="small" title="Period Configs">
            <Space orientation="vertical" style={{ width: '100%' }} size={8}>
              {configs.map((c) => (
                <Text key={c._id} style={{ fontSize: 12, display: 'block' }}>
                  Day {c.periodStartDay} → Day {c.periodEndDay}, effective {dayjs(c.effectiveFrom).format('DD MMM YYYY')}
                </Text>
              ))}
              <Row gutter={8}>
                <Col span={8}><Input type="number" size="small" placeholder="Start day" value={configForm.period_start_day} onChange={(e) => setConfigForm((f) => ({ ...f, period_start_day: Number(e.target.value) }))} /></Col>
                <Col span={8}><Input type="number" size="small" placeholder="End day" value={configForm.period_end_day} onChange={(e) => setConfigForm((f) => ({ ...f, period_end_day: Number(e.target.value) }))} /></Col>
                <Col span={8}><Input type="date" size="small" value={configForm.effective_from} onChange={(e) => setConfigForm((f) => ({ ...f, effective_from: e.target.value }))} /></Col>
              </Row>
              <Button size="small" type="primary" loading={addConfig.isPending} onClick={() => addConfig.mutate(configForm)}>Add Config</Button>
            </Space>
          </Card>
        )}

        {hasPermission('attendance:reprocess') && (
          <Card size="small" title="Advanced: Reprocess">
            <Paragraph type="secondary" style={{ fontSize: 11 }}>Re-derive attendance from raw device events for one employee. Open-period dates recompute directly; finalized dates only get flagged for review.</Paragraph>
            <Space orientation="vertical" style={{ width: '100%' }} size={8}>
              <Input size="small" placeholder="Employee ID" value={reprocessForm.employee_id} onChange={(e) => setReprocessForm((f) => ({ ...f, employee_id: e.target.value }))} />
              <Row gutter={8}>
                <Col span={12}><Input type="date" size="small" value={reprocessForm.date_from} onChange={(e) => setReprocessForm((f) => ({ ...f, date_from: e.target.value }))} /></Col>
                <Col span={12}><Input type="date" size="small" value={reprocessForm.date_to} onChange={(e) => setReprocessForm((f) => ({ ...f, date_to: e.target.value }))} /></Col>
              </Row>
              <Button size="small" loading={reprocess.isPending} disabled={!reprocessForm.employee_id} onClick={() => reprocess.mutate(reprocessForm)}>Reprocess</Button>
            </Space>
          </Card>
        )}
      </Space>
    </Drawer>
  );
}

// ── Work Hours / Holidays / Week-off drawer ──────────────────────────────────
const WEEKDAY_OPTIONS = [
  { label: 'Sunday', value: 0 }, { label: 'Monday', value: 1 }, { label: 'Tuesday', value: 2 },
  { label: 'Wednesday', value: 3 }, { label: 'Thursday', value: 4 }, { label: 'Friday', value: 5 }, { label: 'Saturday', value: 6 },
];

function WorkHoursDrawer({ open, onClose }) {
  const qc = useQueryClient();
  const [ruleForm, setRuleForm] = useState({ rule_key: 'SHIFT_START_TIME', value: '', effective_from: '' });
  const [holidayForm, setHolidayForm] = useState({ name: '', date: '', is_recurring_annually: false });
  const [scheduleForm, setScheduleForm] = useState({ week_off_days: [0], effective_from: '' });

  const { data: rulesData } = useQuery({ queryKey: ['attendance-rules'], queryFn: () => api.get('/attendance/rules').then((r) => r.data), enabled: open });
  const { data: holidaysData } = useQuery({ queryKey: ['attendance-holidays'], queryFn: () => api.get('/attendance/holidays').then((r) => r.data), enabled: open });
  const { data: schedulesData } = useQuery({ queryKey: ['work-schedules'], queryFn: () => api.get('/attendance/work-schedule').then((r) => r.data), enabled: open });
  const rules = rulesData?.rules || [];
  const holidays = holidaysData?.holidays || [];
  const schedules = schedulesData?.schedules || [];

  const addRule = useMutation({
    mutationFn: (body) => api.post('/attendance/rules', body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance-rules'] }); toast.success('Rule added'); setRuleForm((f) => ({ ...f, value: '', effective_from: '' })); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to add rule'),
  });
  const addHoliday = useMutation({
    mutationFn: (body) => api.post('/attendance/holidays', body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance-holidays'] }); toast.success('Holiday added'); setHolidayForm({ name: '', date: '', is_recurring_annually: false }); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to add holiday'),
  });
  const deleteHoliday = useMutation({
    mutationFn: (id) => api.delete(`/attendance/holidays/${id}`),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['attendance-holidays'] }); toast.success('Holiday removed'); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to remove holiday'),
  });
  const addSchedule = useMutation({
    mutationFn: (body) => api.post('/attendance/work-schedule', body),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['work-schedules'] }); toast.success('Week-off schedule saved'); setScheduleForm((f) => ({ ...f, effective_from: '' })); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to save schedule'),
  });

  return (
    <Drawer open={open} onClose={onClose} size={460} closeIcon={<X size={18} />} title="Work Hours & Holidays">
      <Space orientation="vertical" style={{ width: '100%' }} size={20}>
        <Card size="small" title="Work Hours">
          <Space orientation="vertical" style={{ width: '100%' }} size={8}>
            {rules.map((r) => (
              <Text key={r._id} style={{ fontSize: 12, display: 'block' }}>
                {r.ruleKey} = {String(r.value)}, effective {dayjs(r.effectiveFrom).format('DD MMM YYYY')}
              </Text>
            ))}
            <Row gutter={8}>
              <Col span={10}>
                <Select
                  size="small" style={{ width: '100%' }} value={ruleForm.rule_key}
                  onChange={(v) => setRuleForm((f) => ({ ...f, rule_key: v }))}
                  options={['SHIFT_START_TIME', 'SHIFT_END_TIME', 'LATE_THRESHOLD_MINUTES', 'HALF_DAY_MIN_HOURS', 'EARLY_LEAVE_THRESHOLD_MINUTES'].map((k) => ({ label: k, value: k }))}
                />
              </Col>
              <Col span={7}><Input size="small" placeholder="Value" value={ruleForm.value} onChange={(e) => setRuleForm((f) => ({ ...f, value: e.target.value }))} /></Col>
              <Col span={7}><Input type="date" size="small" value={ruleForm.effective_from} onChange={(e) => setRuleForm((f) => ({ ...f, effective_from: e.target.value }))} /></Col>
            </Row>
            <Text type="secondary" style={{ fontSize: 11 }}>Times as HH:MM (24h). Minutes/hours as plain numbers.</Text>
            <Button
              size="small" type="primary" loading={addRule.isPending}
              disabled={!ruleForm.value || !ruleForm.effective_from}
              onClick={() => addRule.mutate(ruleForm)}
            >
              Add Rule
            </Button>
          </Space>
        </Card>

        <Card size="small" title="Weekly Off">
          <Space orientation="vertical" style={{ width: '100%' }} size={8}>
            {schedules.map((s) => (
              <Text key={s._id} style={{ fontSize: 12, display: 'block' }}>
                {s.weekOffDays.map((d) => WEEKDAY_OPTIONS[d].label).join(', ')} — effective {dayjs(s.effectiveFrom).format('DD MMM YYYY')}
              </Text>
            ))}
            <Select
              mode="multiple" size="small" style={{ width: '100%' }} value={scheduleForm.week_off_days} options={WEEKDAY_OPTIONS}
              onChange={(v) => setScheduleForm((f) => ({ ...f, week_off_days: v }))}
            />
            <Input type="date" size="small" value={scheduleForm.effective_from} onChange={(e) => setScheduleForm((f) => ({ ...f, effective_from: e.target.value }))} />
            <Button
              size="small" type="primary" loading={addSchedule.isPending}
              disabled={!scheduleForm.week_off_days.length || !scheduleForm.effective_from}
              onClick={() => addSchedule.mutate(scheduleForm)}
            >
              Save Week-off Schedule
            </Button>
          </Space>
        </Card>

        <Card size="small" title="Holiday Calendar">
          <Space orientation="vertical" style={{ width: '100%' }} size={8}>
            {holidays.map((h) => (
              <div key={h._id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 12 }}>
                  {h.name} — {dayjs(h.date).format('DD MMM YYYY')}{h.isRecurringAnnually ? ' (yearly)' : ''}
                </Text>
                <Button size="small" type="text" danger onClick={() => deleteHoliday.mutate(h._id)}>Remove</Button>
              </div>
            ))}
            <Input size="small" placeholder="Holiday name" value={holidayForm.name} onChange={(e) => setHolidayForm((f) => ({ ...f, name: e.target.value }))} />
            <Row gutter={8}>
              <Col span={14}><Input type="date" size="small" value={holidayForm.date} onChange={(e) => setHolidayForm((f) => ({ ...f, date: e.target.value }))} /></Col>
              <Col span={10}>
                <Select
                  size="small" style={{ width: '100%' }} value={holidayForm.is_recurring_annually}
                  onChange={(v) => setHolidayForm((f) => ({ ...f, is_recurring_annually: v }))}
                  options={[{ label: 'One-off', value: false }, { label: 'Repeats yearly', value: true }]}
                />
              </Col>
            </Row>
            <Button
              size="small" type="primary" loading={addHoliday.isPending}
              disabled={!holidayForm.name || !holidayForm.date}
              onClick={() => addHoliday.mutate(holidayForm)}
            >
              Add Holiday
            </Button>
          </Space>
        </Card>
      </Space>
    </Drawer>
  );
}

// ── Today's Board ─────────────────────────────────────────────────────────────
function TodayBoard({ hasPermission }) {
  const [date, setDate] = useState(dayjs());
  const [search, setSearch] = useState('');
  const [filterDept, setFilterDept] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [selected, setSelected] = useState(null);
  const [selectedRowKeys, setSelectedRowKeys] = useState([]);
  const [bulkAdjustRows, setBulkAdjustRows] = useState(null);
  const canCorrect = hasPermission('attendance:correct');

  const { data: deptsData } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments').then((r) => r.data) });
  const departments = deptsData?.departments || [];

  const { data, isLoading } = useQuery({
    queryKey: ['attendance-today', date.format('YYYY-MM-DD'), search, filterDept, filterStatus],
    queryFn: () => api.get('/attendance/today', {
      params: { attendance_date: date.format('YYYY-MM-DD'), limit: 200, search: search || undefined, department_id: filterDept || undefined, status: filterStatus || undefined },
    }).then((r) => r.data),
  });
  const rows = data?.data || [];

  // Live updates — the backend emits attendance:updated on every punch/leave-
  // driven reprocess (attendanceProcessor.service.js), but this board only
  // refetches on an explicit action otherwise, so a real device punch or a
  // leave approval wouldn't show up without a manual reload. Only refetch
  // when the event is for the date currently on screen.
  const qc = useQueryClient();
  const { socket } = useSocketStore();
  const onAttendanceUpdated = useCallback((payload) => {
    if (payload?.attendanceDate === date.format('YYYY-MM-DD')) {
      qc.invalidateQueries({ queryKey: ['attendance-today'] });
    }
  }, [qc, date]);
  useEffect(() => {
    if (!socket) return;
    socket.on('attendance:updated', onAttendanceUpdated);
    return () => socket.off('attendance:updated', onAttendanceUpdated);
  }, [socket, onAttendanceUpdated]);

  const columns = [
    { title: 'Code', dataIndex: 'employeeCode', key: 'employeeCode', render: (v) => <Text style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</Text> },
    { title: 'Name', dataIndex: 'fullName', key: 'fullName' },
    { title: 'Department', dataIndex: 'departmentName', key: 'departmentName', render: (v) => v || '—' },
    { title: 'Status', dataIndex: 'status', key: 'status', align: 'center', render: (v) => v ? <Tag color={STATUS_COLOR[v] || 'default'}>{v}</Tag> : <Tag>NO RECORD</Tag> },
    { title: 'Check-in', dataIndex: 'checkIn', key: 'checkIn', render: fmtTime },
    { title: 'Check-out', dataIndex: 'checkOut', key: 'checkOut', render: fmtTime },
    { title: 'Hours Worked', dataIndex: 'workedHours', key: 'workedHours', align: 'center', render: (v) => v ? `${v.toFixed(2)}h` : '—' },
    { title: '', dataIndex: 'isCorrected', key: 'isCorrected', width: 40, render: (v) => v ? <Tag color="blue" style={{ fontSize: 10 }}>Corr.</Tag> : null },
  ];

  const selectedRows = rows.filter((r) => selectedRowKeys.includes(r.employeeId));

  return (
    <div style={{ maxWidth: 1500, margin: '0 auto' }}>
      <Space style={{ marginBottom: 16, width: '100%' }} wrap>
        <DatePicker value={date} onChange={(d) => setDate(d || dayjs())} allowClear={false} />
        <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or code..." prefix={<Search size={14} color="#9ca3af" />} style={{ width: 240 }} />
        <Select value={filterDept || undefined} onChange={(v) => setFilterDept(v || '')} allowClear style={{ width: 200 }} placeholder="All Departments" options={departments.map((d) => ({ label: d.name, value: d._id }))} />
        <Select value={filterStatus || undefined} onChange={(v) => setFilterStatus(v || '')} allowClear style={{ width: 160 }} placeholder="All Status" options={Object.keys(STATUS_COLOR).map((s) => ({ label: s, value: s }))} />
        {canCorrect && selectedRowKeys.length > 0 && (
          <Button type="primary" onClick={() => setBulkAdjustRows(selectedRows)}>Bulk Adjust ({selectedRowKeys.length})</Button>
        )}
      </Space>

      <Card styles={{ body: { padding: 0 } }}>
        <Table
          rowKey="employeeId" columns={columns} dataSource={rows} loading={isLoading} pagination={false} scroll={{ x: 760 }}
          onRow={(r) => ({ onClick: () => setSelected(r), style: { cursor: 'pointer' } })}
          rowSelection={canCorrect ? { selectedRowKeys, onChange: setSelectedRowKeys } : undefined}
          locale={{ emptyText: <Empty description="No employees found" /> }}
        />
      </Card>

      {selected && (
        <EmployeeAttendanceDrawer
          employeeId={selected.employeeId} employeeLabel={`${selected.fullName} (${selected.employeeCode})`}
          open={!!selected} onClose={() => setSelected(null)} hasPermission={hasPermission}
        />
      )}
      {bulkAdjustRows && (
        <BulkAdjustDrawer
          employees={bulkAdjustRows} date={date}
          onClose={() => { setBulkAdjustRows(null); setSelectedRowKeys([]); }}
        />
      )}
    </div>
  );
}

// ── Bulk Attendance Adjustments ──────────────────────────────────────────────
const ADJUSTABLE_STATUSES = Object.keys(STATUS_COLOR);

function BulkAdjustDrawer({ employees, date, onClose }) {
  const qc = useQueryClient();
  const [status, setStatus] = useState(undefined);
  const [checkIn, setCheckIn] = useState('');
  const [checkOut, setCheckOut] = useState('');
  const [reason, setReason] = useState('');

  const mutation = useMutation({
    mutationFn: () => api.post('/attendance/bulk-adjust', {
      employee_ids: employees.map((e) => e.employeeId),
      date: date.format('YYYY-MM-DD'),
      status: status || undefined,
      check_in: checkIn ? `${date.format('YYYY-MM-DD')}T${checkIn}:00` : undefined,
      check_out: checkOut ? `${date.format('YYYY-MM-DD')}T${checkOut}:00` : undefined,
      reason,
    }),
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['attendance-today'] });
      const { updated, failed } = res.data;
      toast.success(`Adjusted ${updated?.length || 0} employee(s)${failed?.length ? `, ${failed.length} failed` : ''}`);
      if (failed?.length) {
        Modal.warning({
          title: 'Some employees could not be adjusted',
          content: <ul style={{ paddingLeft: 18 }}>{failed.map((f) => <li key={f.employeeId}>{f.employeeCode}: {f.reason}</li>)}</ul>,
        });
      }
      onClose();
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Bulk adjustment failed'),
  });

  const canSubmit = (status || checkIn || checkOut) && reason.trim().length >= 5;

  return (
    <Drawer
      open={!!employees} onClose={onClose} size={420} closeIcon={<X size={18} />}
      title={`Bulk Adjust — ${employees?.length || 0} employee(s), ${date.format('DD MMM YYYY')}`}
      footer={
        <Space style={{ width: '100%' }}>
          <Button style={{ flex: 1 }} onClick={onClose}>Cancel</Button>
          <Button type="primary" style={{ flex: 1 }} loading={mutation.isPending} disabled={!canSubmit} onClick={() => mutation.mutate()}>Apply</Button>
        </Space>
      }
    >
      <Space orientation="vertical" style={{ width: '100%' }} size={16}>
        <div style={{ maxHeight: 140, overflowY: 'auto', border: '1px solid #e5e7eb', borderRadius: 6, padding: 8 }}>
          {employees?.map((e) => (
            <Tag key={e.employeeId} style={{ marginBottom: 4 }}>{e.fullName} ({e.employeeCode})</Tag>
          ))}
        </div>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Set Status (optional)</Text>
          <Select
            value={status} onChange={setStatus} allowClear style={{ width: '100%' }} placeholder="Leave status as-is"
            options={ADJUSTABLE_STATUSES.map((s) => ({ label: s, value: s }))}
          />
          <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
            Applied directly, e.g. marking everyone ON_LEAVE for a day with no real punches.
          </Text>
        </div>
        <Row gutter={12}>
          <Col span={12}>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Check-in (optional)</Text>
            <Input type="time" value={checkIn} onChange={(e) => setCheckIn(e.target.value)} />
          </Col>
          <Col span={12}>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Check-out (optional)</Text>
            <Input type="time" value={checkOut} onChange={(e) => setCheckOut(e.target.value)} />
          </Col>
        </Row>
        <Text type="secondary" style={{ fontSize: 11, marginTop: -8 }}>
          Setting times re-derives status through the normal rule engine instead of asserting it directly.
        </Text>
        <div>
          <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Reason (min 5 characters) *</Text>
          <TextArea rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
      </Space>
    </Drawer>
  );
}

// ── Reports tab ───────────────────────────────────────────────────────────────
function toCsv(rows, columns) {
  const esc = (v) => `"${String(v == null ? '' : v).replace(/"/g, '""')}"`;
  const header = columns.map((c) => esc(c.label)).join(',');
  const lines = rows.map((row) => columns.map((c) => esc(c.render ? c.render(row) : row[c.key])).join(','));
  return [header, ...lines].join('\n');
}

function downloadCsv(filename, csvString) {
  const blob = new Blob([csvString], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
}

const REPORT_TYPES = [
  { value: 'employee-master', label: 'Employee Master Report' },
  { value: 'device-enrollment', label: 'Biometric Enrollment Sheet' },
  { value: 'muster', label: 'Muster Report (month grid)' },
  { value: 'daily-punch', label: 'Daily Punch Report' },
  { value: 'working-hours', label: 'Working Hours Report' },
  { value: 'leave-taken', label: 'Leave Taken Report' },
];

function ReportsTab() {
  const [reportType, setReportType] = useState('muster');
  const [month, setMonth] = useState(dayjs());
  const [range, setRange] = useState([dayjs().startOf('month'), dayjs()]);
  const { data: deptsData } = useQuery({ queryKey: ['departments'], queryFn: () => api.get('/departments').then((r) => r.data) });
  const departments = deptsData?.departments || [];
  const [filterDept, setFilterDept] = useState('');

  const isSetupReport = ['employee-master', 'device-enrollment'].includes(reportType);
  const params = reportType === 'muster'
    ? { month: month.format('YYYY-MM'), department_id: filterDept || undefined }
    : isSetupReport
      ? { department_id: filterDept || undefined }
      : { date_from: range[0].format('YYYY-MM-DD'), date_to: range[1].format('YYYY-MM-DD'), department_id: filterDept || undefined };

  const { data, isLoading } = useQuery({
    queryKey: ['attendance-report', reportType, params],
    queryFn: () => api.get(`/attendance/reports/${reportType}`, { params }).then((r) => r.data),
  });

  const musterReport = reportType === 'muster' ? data : null;
  const flatRows = reportType !== 'muster' ? (data?.rows || []) : [];

  const flatColumnsByType = {
    'employee-master': [
      { key: 'employeeCode', label: 'Employee Code' }, { key: 'fullName', label: 'Employee Name' },
      { key: 'phone', label: 'Phone' }, { key: 'departmentName', label: 'Department' }, { key: 'designationName', label: 'Designation' },
      { key: 'category', label: 'Category' }, { key: 'employmentType', label: 'Employment Type' },
      { key: 'dateOfJoining', label: 'Joining Date', render: (r) => dayjs(r.dateOfJoining).format('DD MMM YYYY') },
      { key: 'biometricDeviceId', label: 'Biometric PIN' }, { key: 'shiftStartTime', label: 'Shift Start' }, { key: 'shiftEndTime', label: 'Shift End' },
    ],
    'device-enrollment': [
      { key: 'employeeCode', label: 'Employee Code' }, { key: 'fullName', label: 'Employee Name' }, { key: 'departmentName', label: 'Department' },
      { key: 'devicePin', label: 'Device PIN' }, { key: 'pinSource', label: 'PIN Source' }, { key: 'setupStatus', label: 'Setup Status' },
      { key: 'cardNumber', label: 'Card Number' }, { key: 'fingerprintEnrolled', label: 'Fingerprint' }, { key: 'faceEnrolled', label: 'Face' },
    ],
    'daily-punch': [
      { key: 'employeeCode', label: 'Code' }, { key: 'fullName', label: 'Name' }, { key: 'departmentName', label: 'Department' },
      { key: 'date', label: 'Date', render: (r) => dayjs(r.date).format('DD MMM YYYY') },
      { key: 'checkIn', label: 'Check-in', render: (r) => fmtTime(r.checkIn) }, { key: 'checkOut', label: 'Check-out', render: (r) => fmtTime(r.checkOut) },
      { key: 'status', label: 'Status' },
    ],
    'working-hours': [
      { key: 'employeeCode', label: 'Code' }, { key: 'fullName', label: 'Name' }, { key: 'departmentName', label: 'Department' },
      { key: 'workedHours', label: 'Worked Hours' }, { key: 'presentDays', label: 'Present Days' },
      { key: 'absentDays', label: 'Absent Days' }, { key: 'halfDays', label: 'Half Days' }, { key: 'lateDays', label: 'Late Days' }, { key: 'lopDays', label: 'LOP Days' },
    ],
    'leave-taken': [
      { key: 'employeeCode', label: 'Code' }, { key: 'fullName', label: 'Name' }, { key: 'departmentName', label: 'Department' },
      { key: 'leaveType', label: 'Leave Type' },
      { key: 'startDate', label: 'Start', render: (r) => dayjs(r.startDate).format('DD MMM YYYY') },
      { key: 'endDate', label: 'End', render: (r) => dayjs(r.endDate).format('DD MMM YYYY') },
      { key: 'workingDays', label: 'Days' },
    ],
  };

  const handleExport = () => {
    if (reportType === 'muster' && musterReport) {
      const columns = [
        { key: 'employeeCode', label: 'Code' }, { key: 'fullName', label: 'Name' }, { key: 'departmentName', label: 'Department' },
        ...musterReport.days.map((d) => ({ key: `d${d}`, label: String(d), render: (r) => r.days[d] })),
      ];
      downloadCsv(`muster-${month.format('YYYY-MM')}.csv`, toCsv(musterReport.employees, columns));
    } else if (flatColumnsByType[reportType]) {
      downloadCsv(`${reportType}-report.csv`, toCsv(flatRows, flatColumnsByType[reportType]));
    }
  };

  const musterColumns = musterReport ? [
    { title: 'Code', dataIndex: 'employeeCode', key: 'employeeCode', fixed: 'left', width: 90 },
    { title: 'Name', dataIndex: 'fullName', key: 'fullName', fixed: 'left', width: 150 },
    ...musterReport.days.map((d) => ({ title: String(d), key: `d${d}`, width: 44, align: 'center', render: (_, r) => r.days[d] })),
  ] : [];

  return (
    <div>
      <Space style={{ marginBottom: 16, width: '100%' }} wrap>
        <Select value={reportType} onChange={setReportType} style={{ width: 240 }} options={REPORT_TYPES} />
        {reportType === 'muster' ? (
          <DatePicker picker="month" value={month} onChange={(d) => setMonth(d || dayjs())} allowClear={false} />
        ) : !isSetupReport && (
          <DatePicker.RangePicker value={range} onChange={(v) => v && setRange(v)} allowClear={false} />
        )}
        <Select value={filterDept || undefined} onChange={(v) => setFilterDept(v || '')} allowClear style={{ width: 200 }} placeholder="All Departments" options={departments.map((d) => ({ label: d.name, value: d._id }))} />
        <Button icon={<FileDown size={14} />} onClick={handleExport} disabled={isLoading || (reportType === 'muster' ? !musterReport?.employees?.length : !flatRows.length)}>
          Export CSV
        </Button>
      </Space>

      <Card styles={{ body: { padding: 0 } }}>
        {reportType === 'muster' ? (
          <Table
            rowKey="employeeId" columns={musterColumns} dataSource={musterReport?.employees || []} loading={isLoading}
            pagination={false} scroll={{ x: 900 }} size="small"
            locale={{ emptyText: <Empty description="No employees found" /> }}
          />
        ) : (
          <Table
            rowKey={(r, i) => `${r.employeeCode}-${i}`}
            columns={(flatColumnsByType[reportType] || []).map((c) => ({ title: c.label, dataIndex: c.key, key: c.key, render: c.render ? (_, r) => c.render(r) : undefined }))}
            dataSource={flatRows} loading={isLoading} pagination={{ pageSize: 50 }} scroll={{ x: 800 }}
            locale={{ emptyText: <Empty description="No records for this range" /> }}
          />
        )}
      </Card>
    </div>
  );
}

// ── Exceptions tab ────────────────────────────────────────────────────────────
function ExceptionsTab() {
  const { data, isLoading } = useQuery({
    queryKey: ['attendance-exceptions'],
    queryFn: () => api.get('/attendance/exceptions', { params: { limit: 100 } }).then((r) => r.data),
  });
  const rows = data?.data || [];

  const columns = [
    { title: 'Device Ref', dataIndex: 'deviceEmployeeRef', key: 'deviceEmployeeRef', render: (v) => <Text style={{ fontFamily: 'monospace', fontSize: 12 }}>{v}</Text> },
    { title: 'Event Type', dataIndex: 'eventType', key: 'eventType', render: (v) => <Tag>{v}</Tag> },
    { title: 'Source', dataIndex: 'source', key: 'source' },
    { title: 'Timestamp', dataIndex: 'eventTimestamp', key: 'eventTimestamp', render: fmtDateTime },
  ];

  return (
    <Card styles={{ body: { padding: 0 } }}>
      <Table
        rowKey="_id" columns={columns} dataSource={rows} loading={isLoading} pagination={false} scroll={{ x: 620 }}
        locale={{ emptyText: <Empty description="No unmatched punches — every device event matched a known employee" /> }}
      />
    </Card>
  );
}

// ── Audit Log tab ─────────────────────────────────────────────────────────────
function AuditLogTab() {
  const { data, isLoading } = useQuery({
    queryKey: ['attendance-audit'],
    queryFn: () => api.get('/attendance/audit-logs', { params: { limit: 100 } }).then((r) => r.data),
  });
  const rows = data?.data || [];

  const columns = [
    { title: 'Action', dataIndex: 'action', key: 'action', render: (v) => <Tag color="geekblue">{v}</Tag> },
    { title: 'Entity', key: 'entity', render: (_, r) => r.reference ? `${r.reference.model} · ${String(r.reference.id).slice(-6)}` : '—' },
    { title: 'Reason', dataIndex: 'reason', key: 'reason', render: (v) => v || '—' },
    { title: 'When', dataIndex: 'createdAt', key: 'createdAt', render: fmtDateTime },
  ];

  return (
    <Card styles={{ body: { padding: 0 } }}>
      <Table
        rowKey="_id" columns={columns} dataSource={rows} loading={isLoading} pagination={false} scroll={{ x: 620 }}
        locale={{ emptyText: <Empty description="No audit events yet" /> }}
      />
    </Card>
  );
}

// ── Main ───────────────────────────────────────────────────────────────────────
function OperationsSnapshot() {
  const today = dayjs().format('YYYY-MM-DD');
  const { data: attendanceData, isLoading } = useQuery({
    queryKey: ['attendance-operations-snapshot', today],
    queryFn: () => api.get('/attendance/today', { params: { attendance_date: today, limit: 200 } }).then((r) => r.data),
  });
  const { data: leaveData } = useQuery({ queryKey: ['attendance-pending-leaves'], queryFn: () => api.get('/leave/requests', { params: { status: 'PENDING' } }).then((r) => r.data) });
  const { data: deviceData } = useQuery({ queryKey: ['attendance-devices-health'], queryFn: () => api.get('/devices').then((r) => r.data) });
  const { data: exceptionData } = useQuery({ queryKey: ['attendance-exceptions-count'], queryFn: () => api.get('/attendance/exceptions', { params: { limit: 100 } }).then((r) => r.data) });
  const rows = attendanceData?.data || [];
  const count = (statuses) => rows.filter((row) => statuses.includes(row.status)).length;
  const devices = deviceData?.data || deviceData?.devices || [];
  const online = devices.filter((device) => device.status === 'ONLINE').length;
  const kpis = [
    { label: 'Present today', value: count(['PRESENT', 'LATE', 'EARLY_LEAVE', 'HALF_DAY']), accent: '#4b7320' },
    { label: 'Late arrivals', value: count(['LATE']), accent: '#c47a13' },
    { label: 'Absent / missing', value: count(['ABSENT', 'MISSING_PUNCH', 'INCOMPLETE']), accent: '#ba3d2f' },
    { label: 'On approved leave', value: count(['ON_LEAVE']), accent: '#356b9d' },
  ];
  const pendingLeaves = leaveData?.requests?.length || 0;
  const exceptions = exceptionData?.data?.length || 0;
  return <section aria-label="Attendance operations snapshot" style={{ marginBottom: 22 }}><Card size="small" loading={isLoading} style={{ background: '#f8faf5', borderColor: '#dfe7d6' }}><div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, alignItems: 'center', flexWrap: 'wrap', marginBottom: 14 }}><div><Text strong style={{ letterSpacing: .2 }}>TODAY'S OPERATIONS</Text><Text type="secondary" style={{ marginLeft: 10, fontSize: 12 }}>{dayjs().format('dddd, DD MMMM')}</Text></div><Space size={[12, 6]} wrap><Tag color={online === devices.length && devices.length ? 'green' : 'gold'}>{online}/{devices.length || 0} devices online</Tag><Tag color={pendingLeaves ? 'gold' : 'green'}>{pendingLeaves} leave approvals</Tag><Tag color={exceptions ? 'volcano' : 'green'}>{exceptions} unmatched punches</Tag></Space></div><Row gutter={[10, 10]}>{kpis.map((kpi) => <Col xs={12} sm={6} key={kpi.label}><div style={{ borderLeft: `3px solid ${kpi.accent}`, background: '#fff', padding: '10px 12px', minHeight: 76 }}><Statistic title={kpi.label} value={kpi.value} valueStyle={{ color: kpi.accent, fontSize: 24, lineHeight: 1.1 }} /></div></Col>)}</Row></Card></section>;
}

export default function AttendanceBoard() {
  const [periodsOpen, setPeriodsOpen] = useState(false);
  const [workHoursOpen, setWorkHoursOpen] = useState(false);
  const { hasPermission } = usePermissions();
  const navigate = useNavigate();

  const tabItems = [
    { key: 'today', label: <Space size={6}><CalendarCheck size={14} />Today's Board</Space>, children: <TodayBoard hasPermission={hasPermission} /> },
    { key: 'holidays', label: <Space size={6}><CalendarDays size={14} />Holidays</Space>, children: <HolidaysCard full /> },
    { key: 'exceptions', label: <Space size={6}><TriangleAlert size={14} />Exceptions</Space>, children: <ExceptionsTab /> },
    ...(hasPermission('attendance:export')
      ? [{ key: 'reports', label: <Space size={6}><FileDown size={14} />Reports</Space>, children: <ReportsTab /> }]
      : []),
    ...(hasPermission('audit:read')
      ? [{ key: 'audit', label: <Space size={6}><ShieldCheck size={14} />Audit Log</Space>, children: <AuditLogTab /> }]
      : []),
  ];

  return (
    <div>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
        <div>
          <Text type="secondary" style={{ fontSize: 11, letterSpacing: 1 }}>PEOPLE OPERATIONS</Text>
          <Title level={3} style={{ margin: '2px 0 0' }}>Attendance Board</Title>
          <Text type="secondary">Live daily attendance, approvals, device health, and payroll-cycle controls</Text>
        </div>
        <Space>
          {hasPermission('rules:configure') && (
            <Button icon={<SettingsIcon size={14} />} onClick={() => navigate('/attendance/policy')}>Policy Settings</Button>
          )}
          {hasPermission('rules:configure') && (
            <Button icon={<Clock size={14} />} onClick={() => setWorkHoursOpen(true)}>Work Hours & Holidays</Button>
          )}
          {(hasPermission('period:configure') || hasPermission('period:finalize') || hasPermission('attendance:reprocess')) && (
            <Button icon={<SettingsIcon size={14} />} onClick={() => setPeriodsOpen(true)}>Manage Periods</Button>
          )}
        </Space>
      </div>

      <OperationsSnapshot />
      <Tabs items={tabItems} />

      <ManagePeriodsDrawer open={periodsOpen} onClose={() => setPeriodsOpen(false)} hasPermission={hasPermission} />
      <WorkHoursDrawer open={workHoursOpen} onClose={() => setWorkHoursOpen(false)} />
    </div>
  );
}
