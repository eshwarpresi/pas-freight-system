// backend/src/routes/whatsapp.routes.js
// Meta's webhook for WhatsApp. Public (Meta cannot log in), so it is protected by Meta's own
// checks instead: the verify word (WHATSAPP_WEBHOOK_VERIFY_TOKEN) when it is first added, and
// the signature on every call when WHATSAPP_APP_SECRET is set.
//
// Callback URL to type into Meta:  https://pas-freight-api.onrender.com/api/whatsapp/webhook
const express = require('express');
const router = express.Router();
const ctl = require('../controllers/whatsapp.controller');

router.get('/', ctl.verifyWebhook);
router.post('/', ctl.receiveWebhook);

module.exports = router;
