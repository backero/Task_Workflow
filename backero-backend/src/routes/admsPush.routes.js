// Biometric device ADMS push routes — mounted directly at /iclock (not
// under /api) in server.js, matching the fixed base path ZKTeco/eSSL
// firmware always uses regardless of what server URL you configure on the
// device. No `authenticate` here — see admsPush.controller.js's header
// comment for why.
const router = require('express').Router();
const express = require('express');
const ctrl = require('../controllers/admsPush.controller');

router.get('/cdata', ctrl.handshake);
router.get('/getrequest', ctrl.getRequest);
// The device POSTs raw tab-separated text, not JSON/form-encoded — the
// app-level express.json()/urlencoded() parsers silently skip bodies whose
// Content-Type doesn't match theirs, so without this the body would arrive
// as undefined. type: () => true forces it to parse as text regardless of
// whatever Content-Type (or lack of one) the device's HTTP client sends.
router.post('/cdata', express.text({ type: () => true, limit: '2mb' }), ctrl.pushData);

module.exports = router;
