// Employee + Designation routes — ported from the Attendance Tracker's
// /employees and /designations endpoints. `/me` routes are self-scoped (any
// authenticated user); `/{id}` is ownership-or-permission gated inline in
// the controller (see employee.controller.js#getById); list/create/update
// require the employee:* permission via requireAttendancePermission.
const router = require('express').Router();
const multer = require('multer');
const employeeCtrl = require('../controllers/employee.controller');
const kioskCtrl = require('../controllers/employeeKiosk.controller');
const designationCtrl = require('../controllers/designation.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { requireAttendancePermission } = require('../middleware/role.middleware');
const { ATTENDANCE_PERMISSIONS } = require('../utils/attendanceConstants');

const MAX_PHOTO_BYTES = 10 * 1024 * 1024;
const photoUpload = multer({
  // Be explicit: controllers upload req.file.buffer to Cloudinary, which only
  // exists with memory storage. The multer default currently behaves this way,
  // but making it explicit prevents environment-specific failed photo uploads.
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_PHOTO_BYTES, files: 1 },
  fileFilter: (req, file, cb) => {
    if (!file.mimetype || !file.mimetype.startsWith('image/')) return cb(new Error('Please choose a JPG, PNG, WebP, or other image file.'));
    cb(null, true);
  },
});

const uploadPhoto = (req, res, next) => photoUpload.single('photo')(req, res, (err) => {
  if (!err) return next();
  if (err instanceof multer.MulterError && err.code === 'LIMIT_FILE_SIZE') {
    return res.status(400).json({ success: false, message: 'Photo must be 10 MB or smaller.' });
  }
  return res.status(400).json({ success: false, message: err.message || 'Photo upload failed. Please try a smaller image.' });
});

router.use(authenticate);

router.get('/designations', designationCtrl.list);
router.post('/designations', requireAttendancePermission(ATTENDANCE_PERMISSIONS.DEPARTMENT_MANAGE), designationCtrl.create);

router.get('/me', employeeCtrl.getMyProfile);
router.patch('/me', employeeCtrl.updateMyProfile);
router.post('/me/photo', uploadPhoto, employeeCtrl.updateMyPhoto);

router.get('', requireAttendancePermission(ATTENDANCE_PERMISSIONS.EMPLOYEE_READ), employeeCtrl.list);
router.post('', requireAttendancePermission(ATTENDANCE_PERMISSIONS.EMPLOYEE_MANAGE), employeeCtrl.create);
router.get('/:id', employeeCtrl.getById);
router.patch('/:id', requireAttendancePermission(ATTENDANCE_PERMISSIONS.EMPLOYEE_MANAGE), employeeCtrl.update);
router.post('/:id/photo', requireAttendancePermission(ATTENDANCE_PERMISSIONS.EMPLOYEE_MANAGE), uploadPhoto, employeeCtrl.updateEmployeePhoto);

router.post('/:id/kiosk/badge', requireAttendancePermission(ATTENDANCE_PERMISSIONS.EMPLOYEE_MANAGE), kioskCtrl.generateBadge);
router.put('/:id/kiosk/pin', requireAttendancePermission(ATTENDANCE_PERMISSIONS.EMPLOYEE_MANAGE), kioskCtrl.setPin);
router.delete('/:id/kiosk/pin', requireAttendancePermission(ATTENDANCE_PERMISSIONS.EMPLOYEE_MANAGE), kioskCtrl.clearPin);

module.exports = router;
