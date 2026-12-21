// backend/src/routes/whatsapp.routes.js
// Used only by the sender program on the office PC. Protected by its own secret key
// (env WHATSAPP_SENDER_KEY, at least 16 characters) sent in the "x-api-key" header.
// This is not the Quotation key, so it can be changed or switched off on its own.
//
//   GET  /api/whatsapp/sender/next?slot=2     next approved message for SIM number 2
//   POST /api/whatsapp/sender/:id/result      { ok: true } or { ok: false, error }
//   POST /api/whatsapp/sender/optout          { number }  customer replied STOP
const express = require('express');
const crypto = require('crypto');
const router = express.Router();
const ctl = require('../controllers/whatsapp.controller');

function senderKeyOk(req, res, next) {
  const expected = process.env.WHATSAPP_SENDER_KEY || '';
  const got = String(req.headers['x-api-key'] || '');
  const a = Buffer.from(got);
  const b = Buffer.from(expected);
  if (expected.length < 16 || a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    return res.status(401).json({ status: 'error', message: 'Unauthorized' });
  }
  next();
}

router.use(senderKeyOk);
router.get('/sender/next', ctl.nextForSender);
router.post('/sender/optout', ctl.optOut);
router.post('/sender/:id/result', ctl.reportResult);

module.exports = router;