const router = require('express').Router();
const ctrl = require('../controllers/emailLeadSync.controller');
const { authenticate } = require('../middleware/auth.middleware');
const { orgIsolation } = require('../middleware/orgIsolation.middleware');
const { authorizeAdminOrAbove } = require('../middleware/role.middleware');

router.use(authenticate, orgIsolation, authorizeAdminOrAbove);
router.get('/status', ctrl.status);
router.get('/connect-url', ctrl.connectUrl);
router.post('/sync', ctrl.syncNow);
module.exports = router;
