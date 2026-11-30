// HTTP surface for the ZKTeco/eSSL ADMS push protocol — see
// services/admsPush.service.js for the wire-format background. These three
// routes are unauthenticated by necessity (a physical device can't send our
// JWT) and always respond 200 with a plain-text body the device's firmware
// expects, even when the device's serial number isn't registered yet — a
// non-"OK" or non-200 response makes some firmware retry-storm or show a
// persistent error on its screen, which isn't useful or necessary here;
// logging (not erroring) is what actually calls attention to it.
const { asyncHandler } = require('../utils/helpers');
const admsPush = require('../services/admsPush.service');
const logger = require('../utils/logger');

exports.handshake = asyncHandler(async (req, res) => {
  const sn = req.query.SN;
  const device = await admsPush.findDeviceBySerial(sn);
  if (!device) logger.warn(`[ADMS] Handshake from unregistered device serial '${sn}'`);
  res.type('text/plain').send(admsPush.handshakeResponse());
});

exports.getRequest = asyncHandler(async (req, res) => {
  res.type('text/plain').send('OK');
});

exports.pushData = asyncHandler(async (req, res) => {
  const sn = req.query.SN;
  const table = req.query.table;
  const device = await admsPush.findDeviceBySerial(sn);
  if (!device) {
    logger.warn(`[ADMS] Push from unregistered device serial '${sn}' — register it under Devices before data can be ingested.`);
    return res.type('text/plain').send('OK');
  }

  if (table !== 'ATTLOG') {
    // OPERLOG/ATTPHOTO/etc. — acknowledged but not processed, see this
    // module's header comment.
    return res.type('text/plain').send('OK');
  }

  const io = req.app.get('io');
  const bodyText = typeof req.body === 'string' ? req.body : '';
  const { ingested, matched, unmatched } = await admsPush.ingestAttLog(device, bodyText, { io });
  logger.info(`[ADMS] ${device.name}: ingested ${ingested} punch(es) (${matched} matched, ${unmatched} unmatched)`);
  res.type('text/plain').send(`OK: ${ingested}`);
});
