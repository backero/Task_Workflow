const { asyncHandler, sendSuccess } = require('../utils/helpers');
const service = require('../services/jisecure.service');

// No `authenticate` — jiSECURE's cloud can't send our JWT, same as the ADMS
// biometric push integration. Trust here comes entirely from the HMAC
// signature (service.verifySignature), not from session auth.
exports.webhook = asyncHandler(async (req, res) => {
  const signature = req.headers['x-xs-signature'];
  const result = await service.handleWebhook(req.rawBody, signature, req.body, { io: req.app.get('io') });
  sendSuccess(res, result, 'ok');
});
