const express = require("express");

const {
    importMembers,
    listMembers,
    removeMember,
    restoreMember
} = require("../controllers/memberController");

const {
    authenticate,
    authorize
} = require("../middleware/authMiddleware");

const router = express.Router();

router.get(
    "/",
    authenticate,
    authorize("ADMIN"),
    listMembers
);

router.post(
    "/import",
    authenticate,
    authorize("ADMIN"),
    importMembers
);

router.put(
    "/:id/remove",
    authenticate,
    authorize("ADMIN"),
    removeMember
);

router.put(
    "/:id/restore",
    authenticate,
    authorize("ADMIN"),
    restoreMember
);

module.exports = router;
