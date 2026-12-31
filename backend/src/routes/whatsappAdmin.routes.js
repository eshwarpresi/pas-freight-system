// backend/src/routes/whatsappAdmin.routes.js
// Admin tools for the WhatsApp page. Mounted behind the normal login in app.js, and every
// handler also checks that the user is an admin.
const express = require('express');
const router = express.Router();
const ctl = require('../controllers/whatsapp.controller');

router.get('/status', ctl.getStatus);
router.get('/contacts', ctl.getContacts);
router.put('/contacts', ctl.saveContacts);
router.post('/test', ctl.sendTest);
router.get('/test/recent', ctl.recentTests);

module.exports = router;
