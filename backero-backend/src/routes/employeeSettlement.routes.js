const router = require('express').Router();
const ctrl = require('../controllers/employeeSettlement.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { requireAttendancePermission } = require('../middleware/role.middleware');
const { ATTENDANCE_PERMISSIONS: P } = require('../utils/attendanceConstants');

router.use(authenticate);

router.get('/', requireAttendancePermission(P.PAYROLL_READ), ctrl.list);
router.post('/', requireAttendancePermission(P.PAYROLL_MANAGE_CONFIG), ctrl.create);
router.get('/:settlementId', requireAttendancePermission(P.PAYROLL_READ), ctrl.getById);
router.put('/:settlementId', requireAttendancePermission(P.PAYROLL_MANAGE_CONFIG), ctrl.update);
router.post('/:settlementId/finalize', requireAttendancePermission(P.PAYROLL_FINALIZE), ctrl.finalize);
router.post('/:settlementId/mark-paid', requireAttendancePermission(P.PAYROLL_FINALIZE), ctrl.markPaid);
router.delete('/:settlementId', requireAttendancePermission(P.PAYROLL_MANAGE_CONFIG), ctrl.remove);

module.exports = router;
