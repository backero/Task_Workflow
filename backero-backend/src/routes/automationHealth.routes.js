const router = require('express').Router();
const { authenticate } = require('../middleware/auth.middleware');
const { orgIsolation } = require('../middleware/orgIsolation.middleware');
const { authorizeAdminOrAbove } = require('../middleware/role.middleware');
const ctrl = require('../controllers/automationHealth.controller');

router.use(authenticate, orgIsolation, authorizeAdminOrAbove);
router.get('/health', ctrl.status);

module.exports = router;
