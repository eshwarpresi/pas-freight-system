const express = require('express');
const router = express.Router();
const freightController = require('../controllers/freightForwarding.controller');
const whatsappController = require('../controllers/whatsapp.controller');

// ─── CREATE ───
router.post('/shipments', freightController.createShipment);
router.put('/shipments/bulk-status', freightController.bulkUpdateStatus); // ✅ NEW — bulk status/stage change

// ─── EXPORT (MUST be before /:id route) ───
router.get('/export', freightController.exportShipments);
router.post('/export-client', freightController.exportSelectedForClient); // ✅ NEW

// ─── GET ALL SHIPMENTS (with filters) ───
router.get('/shipments', freightController.getAllShipments);

// ─── GET BIN (DELETED) SHIPMENTS ───
router.get('/shipments/bin', freightController.getBinShipments);

// ─── GET BIN COUNT ───
router.get('/shipments/bin/count', freightController.getBinCount);

// ─── GET SHIPMENT STATS (must stay before /:id route) ───
router.get('/shipments/stats', freightController.getShipmentStats);
router.get('/shipments/breakdown', freightController.getShipmentBreakdown); // ✅ NEW — full Total Shipments reconciliation

// ─── GET REFERENCE CODE STATS (must stay before /:id route) ───
router.get('/shipments/reference-codes', freightController.getReferenceCodeStats);

// ─── GET SHIPMENTS FOR A REFERENCE CODE (NEW — must stay before /:id route) ───
router.get('/shipments/by-reference-code', freightController.getShipmentsByReferenceCode);

// ─── EMPLOYEE STATS (NEW) ───
router.get('/employee-stats', freightController.getEmployeeStats);

// ─── GET SHIPMENTS FOR A SPECIFIC EMPLOYEE (NEW — must stay before /:id route) ───
router.get('/shipments/by-employee', freightController.getShipmentsByEmployee);

// ─── REFERENCE NUMBER AUTO-GENERATION (NEW) ───
router.get('/reference-prefixes', freightController.getReferencePrefixes);
router.post('/reference-prefixes', freightController.createReferencePrefix);
router.put('/reference-prefixes/:code', freightController.updateReferencePrefix);
router.put('/reference-counter', freightController.setPrefixCounter); // shared global counter, all prefixes together

// ─── RUN ARCHIVE CLEANUP NOW (NEW) ───
router.post('/run-archive-cleanup', freightController.runArchiveCleanupNow);
router.delete('/reference-prefixes/:code', freightController.deleteReferencePrefix);
router.get('/reference-initials', freightController.getReferenceInitials);
router.post('/reference-initials', freightController.createReferenceInitial);
router.put('/reference-initials/:code', freightController.updateReferenceInitial);
router.delete('/reference-initials/:code', freightController.deleteReferenceInitial);
router.post('/reference-number/generate', freightController.generateReferenceNumber);

// ─── TEAM OVERVIEW (NEW, ADMIN ONLY) ───
router.get('/team-overview', freightController.getTeamOverview);

// ─── UPDATE EMPLOYEE TEAM (NEW, ADMIN ONLY) ───
router.put('/employees/:id/team', freightController.updateEmployeeTeam);

// ─── DAILY REPORT (NEW, ADMIN ONLY) ───
router.get('/daily-report', freightController.getDailyReport);

// ─── EMPLOYEE PERFORMANCE (NEW, ADMIN ONLY) — Team Performance report ───
router.get('/employee-performance', freightController.getEmployeePerformance);

// ─── MONTHLY REPORT (NEW, ADMIN ONLY) — end-of-month individual scorecard ───
router.get('/monthly-report', freightController.getMonthlyReport);

// ─── PIPELINE BOARD (NEW) — Freight/Customs/Invoice/Done Kanban tab ───
router.get('/pipeline', freightController.getPipelineBoard);

// ─── EMPLOYEE LIST (NEW) — for the Co-Handler dropdown, any logged-in user ───
router.get('/employees', freightController.getEmployeeList);

// ─── PARTY NAMES — CONSIGNEE / SHIPPER AUTOCOMPLETE (NEW) ───
// ─── PARTY NAMES — CONSIGNEE / SHIPPER MANAGED LIST (NEW) ───
router.get('/party-names', freightController.getPartyNames);
router.post('/party-names', freightController.createPartyName);
router.post('/party-names/bulk', freightController.bulkCreatePartyNames);
router.put('/party-names/:id', freightController.updatePartyName);
router.delete('/party-names/:id', freightController.deletePartyName);

// ─── ENQUIRY CLEAN-UP (NEW) — static paths, must stay before /:id ───
router.get('/shipments/stale-enquiries', freightController.getStaleEnquiries); // weekly clean-up list
router.post('/shipments/check-duplicate', freightController.checkDuplicate); // duplicate guard on Create Shipment
router.get('/reports/lost-reasons', freightController.getLostReasons); // why enquiries were lost
router.get('/reports/conversion', freightController.getConversionReport); // enquiries / quotations / wins per person per week

// ─── BACKLOG CLEAN-UP (NEW) — fill missing fields from a page or an Excel sheet ───
router.get('/shipments/locate', freightController.locateShipments); // ✅ NEW — where is this shipment?
router.get('/backlog', freightController.getBacklog);
router.post('/backlog/import', freightController.importBacklog);
router.get('/my-work', freightController.getMyWork); // ✅ NEW — shipments waiting on my team, with what is missing

// ─── WHATSAPP QUEUE (NEW, ADMIN ONLY) — review and approve the customer updates ───
router.get('/whatsapp/messages', whatsappController.listMessages);
router.post('/whatsapp/messages/approve', whatsappController.approveMessages);
router.post('/whatsapp/messages/skip', whatsappController.skipMessages);
router.post('/whatsapp/messages/retry', whatsappController.retryMessages);
router.put('/whatsapp/messages/:id', whatsappController.editMessage);

// ─── GET SINGLE SHIPMENT ───
router.get('/shipments/:id', freightController.getShipmentById);

// ─── CHANGE HISTORY (NEW) — who changed what on this shipment ───
router.get('/shipments/:id/changes', freightController.getShipmentChanges);

// ─── SOFT DELETE (MOVE TO BIN) ───
router.delete('/shipments/:id/delete', freightController.softDeleteShipment);

// ─── RESTORE FROM BIN ───
router.put('/shipments/:id/restore', freightController.restoreShipment);

// ─── BULK RESTORE FROM BIN ───
router.put('/shipments/bin/restore-bulk', freightController.bulkRestoreShipments);

// ─── DELETE SINGLE (Original - keeping for backward compatibility) ───
// This is a hard delete - use with caution or remove entirely
router.delete('/shipments/:id', freightController.deleteShipment);

// ─── DELETE ALL ───
router.delete('/shipments', freightController.deleteAllShipments);

// ─── UPDATE ROUTES ───
router.put('/shipments/:id/refno', freightController.updateRefNo);
router.put('/shipments/:id/rates', freightController.updateRates);
router.put('/shipments/:id/cbm', freightController.updateCBM);
router.put('/shipments/:id/nomination', freightController.updateNomination);
router.put('/shipments/:id/booking', freightController.updateBooking);
router.put('/shipments/:id/pickup', freightController.updatePickup);
router.put('/shipments/:id/schedule', freightController.updateSchedule);
router.put('/shipments/:id/awb', freightController.updateAWB);
router.put('/shipments/:id/stage', freightController.updateStage);
router.put('/shipments/:id/status', freightController.updateManualStatus); // ✅ NEW — manual Status dropdown, including Cancelled
router.put('/shipments/:id/reopen', freightController.reopenShipment); // ✅ NEW — restart the 5-day enquiry timer / undo a cancel
router.put('/shipments/:id/remarks', freightController.updateRemarks);
router.put('/shipments/:id/fromlocation', freightController.updateFromLocation);
router.put('/shipments/:id/tolocation', freightController.updateToLocation);
router.put('/shipments/:id/terms', freightController.updateTerms);
router.put('/shipments/:id/portlocation', freightController.updatePortLocation);
router.put('/shipments/:id/shipmenttype', freightController.updateShipmentType);
router.put('/shipments/:id/importexport', freightController.updateImportExport);
router.put('/shipments/:id/consignee', freightController.updateConsignee);
router.put('/shipments/:id/shipper', freightController.updateShipper);
router.put('/shipments/:id/agent', freightController.updateAgent);

module.exports = router;