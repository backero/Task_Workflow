// No `authenticate` — called by same-machine Python scraper processes that
// have no user session of their own, trust comes from the shared secret
// checked inside the controller (see internalSync.controller.js).
const router = require('express').Router();
const ctrl = require('../controllers/internalSync.controller');

router.post('/archive-seller-history', ctrl.triggerArchive);

module.exports = router;
