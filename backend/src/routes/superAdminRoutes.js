const express = require("express");

const {
    listOrganizations,
    createOrganization,
    createOrganizationAdmin,
    setOrganizationStatus
} = require("../controllers/superAdminController");

const {
    authenticate,
    authorize
} = require("../middleware/authMiddleware");

const router = express.Router();

router.get(
    "/organizations",
    authenticate,
    authorize("SUPER_ADMIN"),
    listOrganizations
);

router.post(
    "/organizations",
    authenticate,
    authorize("SUPER_ADMIN"),
    createOrganization
);

router.post(
    "/organizations/:id/admins",
    authenticate,
    authorize("SUPER_ADMIN"),
    createOrganizationAdmin
);

router.put(
    "/organizations/:id/status",
    authenticate,
    authorize("SUPER_ADMIN"),
    setOrganizationStatus
);

module.exports = router;
