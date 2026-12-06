const express = require("express");

const {
    getBiometricStatus,
    registerOptions,
    registerVerify,
    authenticateOptions,
    authenticateVerify,
    adminResetBiometric
} = require("../controllers/webauthnController");

const {
    authenticate,
    authorize
} = require("../middleware/authMiddleware");

const router = express.Router();

// Voter: check whether a biometric is registered.
router.get(
    "/status",
    authenticate,
    authorize("VOTER"),
    getBiometricStatus
);

router.post(
    "/register/options",
    authenticate,
    authorize("VOTER"),
    registerOptions
);

router.post(
    "/register/verify",
    authenticate,
    authorize("VOTER"),
    registerVerify
);

router.post(
    "/authenticate/options",
    authenticate,
    authorize("VOTER"),
    authenticateOptions
);

router.post(
    "/authenticate/verify",
    authenticate,
    authorize("VOTER"),
    authenticateVerify
);

// Admin: remove a voter's registered biometric so they can register again.
router.delete(
    "/:userId/reset",
    authenticate,
    authorize("ADMIN", "SUPER_ADMIN"),
    adminResetBiometric
);

module.exports = router;
