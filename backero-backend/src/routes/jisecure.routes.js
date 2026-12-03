// jiSECURE Smart Office webhook — mounted directly at /jisecure (not under
// /api) in server.js, unauthenticated like /iclock (see admsPush.routes.js):
// jiSECURE's cloud calls this URL directly and can't send our JWT. Trust
// comes from HMAC signature verification inside the controller/service.
const router = require('express').Router();
const ctrl = require('../controllers/jisecure.controller');

router.post('/webhook', ctrl.webhook);

module.exports = router;
