// Shared add/edit Employee form — used by both Attendance -> Employees and
// Management -> Employee Details, so the employee_code/department/designation/
// category/photo/user-linking logic lives in exactly one place.
import React, { useEffect, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useForm, Controller } from 'react-hook-form';
import { User as UserIcon } from 'lucide-react';
import api from '../../api/axios';
import toast from 'react-hot-toast';
import { Avatar, Button, Checkbox, Col, Drawer, Input, Row, Select, Space, Typography } from 'antd';

const { Text } = Typography;

function KioskBadgeSection({ employeeId }) {
  const [qrImage, setQrImage] = useState(null);
  const [pin, setPin] = useState('');

  const generateMutation = useMutation({
    mutationFn: () => api.post(`/employees/${employeeId}/kiosk/badge`),
    onSuccess: (res) => { setQrImage(res.data.qr_image); toast.success('Badge generated'); },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to generate badge'),
  });

  const pinMutation = useMutation({
    mutationFn: () => api.put(`/employees/${employeeId}/kiosk/pin`, { pin }),
    onSuccess: () => toast.success('PIN set'),
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to set PIN'),
  });

  return (
    <div>
      <Text strong style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>Kiosk Badge (shared-phone punching)</Text>
      <Text type="secondary" style={{ fontSize: 11, display: 'block', marginBottom: 8 }}>
        Print this QR code onto the employee's ID badge — scanning it on the kiosk phone punches them in/out.
        A PIN is an optional backup if the badge is lost or damaged.
      </Text>
      <Space orientation="vertical" style={{ width: '100%' }} size={10}>
        {qrImage && (
          <img src={qrImage} alt="Kiosk QR badge" style={{ width: 160, height: 160, border: '1px solid #f0f0f0', borderRadius: 8 }} />
        )}
        <Button size="small" loading={generateMutation.isPending} onClick={() => generateMutation.mutate()}>
          {qrImage ? 'Regenerate Badge' : 'Generate Badge'}
        </Button>
        <Space.Compact style={{ width: '100%' }}>
          <Input
            placeholder="4–6 digit PIN (optional)" value={pin} maxLength={6}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
          />
          <Button loading={pinMutation.isPending} disabled={!/^\d{4,6}$/.test(pin)} onClick={() => pinMutation.mutate()}>
            Set PIN
          </Button>
        </Space.Compact>
      </Space>
    </div>
  );
}

const CATEGORIES = [
  { value: 'OFFICE', label: 'Office' },
  { value: 'FIELD', label: 'Field' },
];

const EMPLOYMENT_TYPES = [
  { value: 'FULL_TIME', label: 'Full-time' },
  { value: 'PART_TIME', label: 'Part-time' },
];

const PAY_TYPES = [
  { value: 'ATTENDANCE_BASED', label: 'Attendance-based (deducts for absent/half days)' },
  { value: 'FIXED', label: 'Fixed (always full salary — freelancers/retainers)' },
];

const DEFAULT_FORM_VALUES = {
  employee_code: '', full_name: '', phone: '', department_id: '', designation_id: '', category: 'OFFICE', date_of_joining: '', user_id: '',
  employment_type: 'FULL_TIME', shift_start_time: '', shift_end_time: '', half_day_min_hours: '',
  bank_name: '', bank_ifsc: '', bank_account_number: '', bank_branch: '', bank_account_type: '',
  pay_type: 'ATTENDANCE_BASED', pan: '', location: '', biometric_device_id: '',
  pf_applicable: false, esi_applicable: false,
};

// Best-effort match of a User's free-text department against the relational
// Department list — used to pre-fill (not auto-create) in the manual form.
function matchDepartmentId(departmentName, departments) {
  const name = (departmentName || '').trim().toLowerCase();
  if (!name) return '';
  const match = departments.find((d) => d.name.trim().toLowerCase() === name);
  return match?._id || '';
}

export default function EmployeeFormDrawer({ open, onClose, editEmployee, departments, users }) {
  const qc = useQueryClient();
  const isEdit = !!editEmployee;
  const { handleSubmit, reset, control, watch, setValue, formState: { errors } } = useForm({
    defaultValues: DEFAULT_FORM_VALUES,
  });
  const departmentId = watch('department_id');
  const isPartTime = watch('employment_type') === 'PART_TIME';

  // Pick an existing User -> auto-fill their known details instead of
  // re-typing them; everything stays editable before submit.
  const handleLinkedUserChange = (userId) => {
    const user = users.find((u) => u._id === userId);
    if (!user) return;
    setValue('full_name', `${user.firstName} ${user.lastName}`.trim());
    if (user.phone) setValue('phone', user.phone);
    const matchedDept = matchDepartmentId(user.department, departments);
    if (matchedDept) setValue('department_id', matchedDept);
  };

  const { data: designationsData } = useQuery({
    queryKey: ['designations', departmentId],
    queryFn: () => api.get('/employees/designations', { params: { department_id: departmentId } }).then((r) => r.data),
    enabled: !!departmentId,
  });
  const designations = designationsData?.designations || [];

  const fileInputRef = useRef(null);
  // Set only right after a successful create — a brand-new employee has no _id yet for the
  // create form to target a photo upload at, so the uploader appears here once one exists,
  // instead of forcing "save, then reopen in Edit" just to attach a photo.
  const [createdEmployee, setCreatedEmployee] = useState(null);
  const photoTarget = editEmployee || createdEmployee;
  const photoMutation = useMutation({
    mutationFn: (file) => {
      const fd = new FormData();
      fd.append('photo', file);
      // Do not set Content-Type manually: the browser adds the required
      // multipart boundary for FormData. A bare multipart/form-data header
      // is rejected intermittently by production upload middleware.
      return api.post(`/employees/${photoTarget._id}/photo`, fd);
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['employees'] });
      if (createdEmployee) setCreatedEmployee(res.data.employee);
      toast.success('Photo updated');
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to upload photo'),
  });
  const onPhotoSelected = (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!file.type?.startsWith('image/')) {
      toast.error('Choose an image file (JPG, PNG, or WebP).');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      toast.error('Photo must be 10 MB or smaller.');
      return;
    }
    photoMutation.mutate(file);
  };

  useEffect(() => {
    if (open) {
      setCreatedEmployee(null);
      reset(editEmployee
        ? {
            employee_code: editEmployee.employeeCode, full_name: editEmployee.fullName, phone: editEmployee.phone || '',
            department_id: editEmployee.departmentId?._id || editEmployee.departmentId || '',
            designation_id: editEmployee.designationId?._id || editEmployee.designationId || '',
            category: editEmployee.category, date_of_joining: editEmployee.dateOfJoining ? editEmployee.dateOfJoining.slice(0, 10) : '',
            user_id: editEmployee.userId?._id || editEmployee.userId || '',
            employment_type: editEmployee.employmentType || 'FULL_TIME',
            shift_start_time: editEmployee.shiftStartTime || '', shift_end_time: editEmployee.shiftEndTime || '',
            half_day_min_hours: editEmployee.halfDayMinHours != null ? String(editEmployee.halfDayMinHours) : '',
            bank_name: editEmployee.bankName || '', bank_ifsc: editEmployee.bankIfsc || '',
            bank_account_number: editEmployee.bankAccountNumber || '', bank_branch: editEmployee.bankBranch || '',
            bank_account_type: editEmployee.bankAccountType || '',
            pay_type: editEmployee.payType || 'ATTENDANCE_BASED', pan: editEmployee.pan || '', location: editEmployee.location || '',
            biometric_device_id: editEmployee.biometricDeviceId || '',
            pf_applicable: !!editEmployee.pfApplicable, esi_applicable: !!editEmployee.esiApplicable,
          }
        : DEFAULT_FORM_VALUES
      );
    }
  }, [open, editEmployee]);

  const mutation = useMutation({
    mutationFn: (data) => {
      const payload = {
        full_name: data.full_name, phone: data.phone || undefined,
        department_id: data.department_id, designation_id: data.designation_id,
        category: data.category, user_id: data.user_id || undefined,
        employment_type: data.employment_type,
        // Sent as-is (even when '') rather than falling back to undefined —
        // this form always submits the full record, so an empty string here
        // means "clear the override back to the org default", which the
        // backend only does when the key is present at all (undefined = "don't touch").
        shift_start_time: data.shift_start_time, shift_end_time: data.shift_end_time,
        half_day_min_hours: data.half_day_min_hours,
        bank_name: data.bank_name, bank_ifsc: data.bank_ifsc,
        bank_account_number: data.bank_account_number, bank_branch: data.bank_branch,
        bank_account_type: data.bank_account_type,
        pay_type: data.pay_type, pan: data.pan, location: data.location,
        biometric_device_id: data.biometric_device_id,
        pf_applicable: data.pf_applicable, esi_applicable: data.esi_applicable,
      };
      if (isEdit) return api.patch(`/employees/${editEmployee._id}`, payload);
      return api.post('/employees', { ...payload, employee_code: data.employee_code, date_of_joining: data.date_of_joining });
    },
    onSuccess: (res) => {
      qc.invalidateQueries({ queryKey: ['employees'] });
      if (isEdit) {
        toast.success('Employee updated');
        onClose();
      } else {
        // Stay open instead of closing — a new employee has no _id for a photo
        // upload to target until this save completes, so this is the first
        // point a photo can be attached without a separate "reopen in Edit" step.
        toast.success('Employee added — add a photo now, or click Done');
        setCreatedEmployee(res.data.employee);
      }
    },
    onError: (err) => toast.error(err.response?.data?.message || 'Failed to save employee'),
  });

  return (
    <Drawer
      open={open} onClose={onClose} size={460}
      title={isEdit ? `Edit — ${editEmployee?.fullName}` : createdEmployee ? `Added — ${createdEmployee.fullName}` : 'Add Employee'}
      footer={
        createdEmployee ? (
          <Button type="primary" block onClick={onClose}>Done</Button>
        ) : (
          <Space style={{ width: '100%' }}>
            <Button style={{ flex: 1 }} onClick={onClose}>Cancel</Button>
            <Button type="primary" style={{ flex: 1 }} loading={mutation.isPending} onClick={handleSubmit(mutation.mutate)}>{isEdit ? 'Save Changes' : 'Add Employee'}</Button>
          </Space>
        )
      }
    >
      <form onSubmit={handleSubmit(mutation.mutate)}>
        <Space orientation="vertical" style={{ width: '100%' }} size={16}>
          {photoTarget && (
            <Space align="center" size={14}>
              <Avatar size={56} src={photoTarget.photo || undefined} icon={<UserIcon size={24} />} />
              <div>
                <input ref={fileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={onPhotoSelected} />
                <Button size="small" loading={photoMutation.isPending} onClick={() => fileInputRef.current?.click()}>
                  {photoTarget.photo ? 'Change Photo' : 'Add Photo'}
                </Button>
              </div>
            </Space>
          )}

          {/* Once a new employee is created, the rest of this form is already saved and
              submitting it again would POST a duplicate — show only the photo step. */}
          {!createdEmployee && (
            <>
          <Row gutter={12}>
            <Col span={12}>
              <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Employee Code *</Text>
              <Controller
                name="employee_code" control={control} rules={{ required: 'Required' }}
                render={({ field }) => (
                  <Input
                    {...field} placeholder="EMP-001" disabled={isEdit} style={{ textTransform: 'uppercase' }}
                    status={errors.employee_code ? 'error' : undefined}
                  />
                )}
              />
              {errors.employee_code && <Text type="danger" style={{ fontSize: 11 }}>{errors.employee_code.message}</Text>}
            </Col>
            <Col span={12}>
              <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Date of Joining *</Text>
              <Controller
                name="date_of_joining" control={control} rules={{ required: 'Required' }}
                render={({ field }) => (
                  <Input type="date" {...field} disabled={isEdit} status={errors.date_of_joining ? 'error' : undefined} />
                )}
              />
            </Col>
          </Row>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Full Name *</Text>
            <Controller
              name="full_name" control={control} rules={{ required: 'Required' }}
              render={({ field }) => (
                <Input {...field} placeholder="Priya Sharma" status={errors.full_name ? 'error' : undefined} />
              )}
            />
            {errors.full_name && <Text type="danger" style={{ fontSize: 11 }}>{errors.full_name.message}</Text>}
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Phone</Text>
            <Controller
              name="phone" control={control}
              render={({ field }) => <Input {...field} placeholder="9876543210" />}
            />
          </div>

          <Row gutter={12}>
            <Col span={12}>
              <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Department *</Text>
              <Controller
                name="department_id" control={control} rules={{ required: true }}
                render={({ field }) => (
                  <Select
                    {...field} style={{ width: '100%' }} placeholder="Select…"
                    onChange={(v) => field.onChange(v)}
                    options={departments.map((d) => ({ label: d.name, value: d._id }))}
                  />
                )}
              />
            </Col>
            <Col span={12}>
              <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Designation *</Text>
              <Controller
                name="designation_id" control={control} rules={{ required: true }}
                render={({ field }) => (
                  <Select
                    {...field} style={{ width: '100%' }} placeholder={departmentId ? 'Select…' : 'Pick a department first'}
                    disabled={!departmentId} options={designations.map((d) => ({ label: d.title, value: d._id }))}
                  />
                )}
              />
            </Col>
          </Row>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Category *</Text>
            <Controller
              name="category" control={control} rules={{ required: true }}
              render={({ field }) => <Select {...field} style={{ width: '100%' }} options={CATEGORIES} />}
            />
            <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>Field employees can be GPS-tracked during a work session; Office employees never are.</Text>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Pay Type *</Text>
            <Controller
              name="pay_type" control={control} rules={{ required: true }}
              render={({ field }) => <Select {...field} style={{ width: '100%' }} options={PAY_TYPES} />}
            />
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Employment Type *</Text>
            <Controller
              name="employment_type" control={control} rules={{ required: true }}
              render={({ field }) => (
                <Select
                  {...field} style={{ width: '100%' }} options={EMPLOYMENT_TYPES}
                  onChange={(v) => {
                    field.onChange(v);
                    // Fixed shift/half-day fields don't apply to flexible-hours
                    // part-time staff — clear any stale override so it can't be
                    // silently saved and misapplied later.
                    if (v === 'PART_TIME') {
                      setValue('shift_start_time', ''); setValue('shift_end_time', ''); setValue('half_day_min_hours', '');
                    }
                  }}
                />
              )}
            />
          </div>

          {isPartTime ? (
            <Text type="secondary" style={{ fontSize: 11, display: 'block' }}>
              Part-time employees work flexible hours — no fixed shift or half-day rule applies. Any day with a complete check-in and check-out counts as present.
            </Text>
          ) : (
            <>
              <Row gutter={12}>
                <Col span={12}>
                  <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Half-Day Min Hours</Text>
                  <Controller
                    name="half_day_min_hours" control={control}
                    render={({ field }) => <Input {...field} type="number" step="0.5" placeholder="Org default" />}
                  />
                </Col>
                <Col span={12} />
              </Row>
              <Row gutter={12}>
                <Col span={12}>
                  <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Shift Start</Text>
                  <Controller
                    name="shift_start_time" control={control}
                    render={({ field }) => <Input {...field} type="time" placeholder="Org default" />}
                  />
                </Col>
                <Col span={12}>
                  <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Shift End</Text>
                  <Controller
                    name="shift_end_time" control={control}
                    render={({ field }) => <Input {...field} type="time" placeholder="Org default" />}
                  />
                </Col>
              </Row>
              <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: -8 }}>
                Leave shift times and half-day hours blank to use the org-wide default.
              </Text>
            </>
          )}

          <Row gutter={12}>
            <Col span={12}>
              <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>PAN</Text>
              <Controller name="pan" control={control} render={({ field }) => <Input {...field} placeholder="ABCDE1234F" style={{ textTransform: 'uppercase' }} />} />
            </Col>
            <Col span={12}>
              <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Location</Text>
              <Controller name="location" control={control} render={({ field }) => <Input {...field} placeholder="Chennai" />} />
            </Col>
          </Row>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>Statutory Deductions</Text>
            <Space size={20}>
              <Controller
                name="pf_applicable" control={control}
                render={({ field }) => <Checkbox checked={field.value} onChange={(e) => field.onChange(e.target.checked)}>PF Applicable</Checkbox>}
              />
              <Controller
                name="esi_applicable" control={control}
                render={({ field }) => <Checkbox checked={field.value} onChange={(e) => field.onChange(e.target.checked)}>ESI Applicable</Checkbox>}
              />
            </Space>
            <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
              When checked, PF (12% of basic) and/or ESI (0.75% of gross) are auto-calculated every time payroll is generated for this employee.
            </Text>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Biometric Device ID</Text>
            <Controller name="biometric_device_id" control={control} render={({ field }) => <Input {...field} placeholder="PIN enrolled on the fingerprint device" />} />
            <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>
              Only needed if this employee punches on a biometric device — the ID/PIN they're enrolled under there. Leave blank otherwise.
            </Text>
          </div>

          {isEdit && <KioskBadgeSection employeeId={editEmployee._id} />}

          <div>
            <Text strong style={{ display: 'block', marginBottom: 8, fontSize: 12 }}>Bank Details (for payslips)</Text>
            <Space orientation="vertical" style={{ width: '100%' }} size={10}>
              <Controller name="bank_name" control={control} render={({ field }) => <Input {...field} placeholder="Bank Name" />} />
              <Row gutter={12}>
                <Col span={12}>
                  <Controller name="bank_account_number" control={control} render={({ field }) => <Input {...field} placeholder="Account Number" />} />
                </Col>
                <Col span={12}>
                  <Controller name="bank_ifsc" control={control} render={({ field }) => <Input {...field} placeholder="IFSC Code" style={{ textTransform: 'uppercase' }} />} />
                </Col>
              </Row>
              <Row gutter={12}>
                <Col span={12}>
                  <Controller name="bank_branch" control={control} render={({ field }) => <Input {...field} placeholder="Branch Name" />} />
                </Col>
                <Col span={12}>
                  <Controller name="bank_account_type" control={control} render={({ field }) => <Input {...field} placeholder="Account Type (e.g. Savings)" />} />
                </Col>
              </Row>
            </Space>
          </div>

          <div>
            <Text strong style={{ display: 'block', marginBottom: 6, fontSize: 12 }}>Linked User Account</Text>
            <Controller
              name="user_id" control={control}
              render={({ field }) => (
                <Select
                  {...field} style={{ width: '100%' }} placeholder="— Unlinked —" allowClear
                  showSearch optionFilterProp="label"
                  onChange={(v) => { field.onChange(v); if (v) handleLinkedUserChange(v); }}
                  options={users.map((u) => ({ label: `${u.firstName} ${u.lastName} (${u.email})`, value: u._id }))}
                />
              )}
            />
            <Text type="secondary" style={{ fontSize: 11, display: 'block', marginTop: 4 }}>Lets this person sign in and see their own attendance/payroll.</Text>
          </div>
            </>
          )}
        </Space>
      </form>
    </Drawer>
  );
}
