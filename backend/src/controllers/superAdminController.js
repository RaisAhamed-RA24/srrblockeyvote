const bcrypt = require("bcryptjs");
const { pool } = require("../config/database");
const { logAdminActivity } = require("../utils/activityLogger");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SLUG_REGEX = /^[a-z0-9]+(-[a-z0-9]+)*$/;

const slugify = (value) =>
    String(value || "")
        .normalize("NFKD")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 60)
        .replace(/-+$/g, "");

const isPositiveInteger = (value) =>
    /^\d+$/.test(String(value)) && Number(value) > 0;

// ==========================================
// LIST ORGANIZATIONS
// ==========================================

const listOrganizations = async (req, res) => {
    try {
        const [organizations] = await pool.query(
            `SELECT o.id,
                    o.name,
                    o.slug,
                    o.status,
                    o.voter_limit,
                    o.verification_mode,
                    o.created_at,
                    (SELECT COUNT(*) FROM users u
                      WHERE u.organization_id = o.id
                        AND u.role = 'ADMIN') AS admin_count,
                    (SELECT COUNT(*) FROM users u
                      WHERE u.organization_id = o.id
                        AND u.role = 'VOTER') AS voter_count
             FROM organizations o
             ORDER BY o.id DESC`
        );

        return res.json({
            success: true,
            organizations
        });

    } catch (error) {
        console.error("LIST ORGANIZATIONS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to load organizations"
        });
    }
};

// ==========================================
// CREATE ORGANIZATION
// ==========================================

const createOrganization = async (req, res) => {
    try {
        const name = String(req.body.name || "").trim();

        if (name.length < 3 || name.length > 150) {
            return res.status(400).json({
                success: false,
                message: "Organization name must be 3 to 150 characters"
            });
        }

        const slug =
            String(req.body.slug || "").trim().toLowerCase() ||
            slugify(name);

        if (slug.length < 3 || slug.length > 60 || !SLUG_REGEX.test(slug)) {
            return res.status(400).json({
                success: false,
                message:
                    "Slug must be 3 to 60 characters: lowercase letters, numbers and single hyphens"
            });
        }

        const voterLimitInput =
            req.body.voterLimit === undefined ||
            req.body.voterLimit === ""
                ? 100
                : req.body.voterLimit;

        if (
            !isPositiveInteger(voterLimitInput) ||
            Number(voterLimitInput) > 1000000
        ) {
            return res.status(400).json({
                success: false,
                message: "Voter limit must be a whole number from 1 to 1000000"
            });
        }

        const verificationMode =
            req.body.verificationMode === undefined ||
            req.body.verificationMode === ""
                ? "PUBLIC_ELECTION"
                : req.body.verificationMode;

        if (!["PUBLIC_ELECTION", "MEMBER_LIST"].includes(verificationMode)) {
            return res.status(400).json({
                success: false,
                message:
                    "Verification mode must be PUBLIC_ELECTION or MEMBER_LIST"
            });
        }

        let result;

        try {
            [result] = await pool.query(
                `INSERT INTO organizations
                 (name, slug, voter_limit, verification_mode, created_by)
                 VALUES (?, ?, ?, ?, ?)`,
                [
                    name,
                    slug,
                    Number(voterLimitInput),
                    verificationMode,
                    req.user.id
                ]
            );
        } catch (insertError) {
            if (insertError.code === "ER_DUP_ENTRY") {
                return res.status(409).json({
                    success: false,
                    message:
                        "An organization with this name or slug already exists"
                });
            }

            throw insertError;
        }

        await logAdminActivity({
            adminId: req.user.id,
            action: "ORGANIZATION_CREATED",
            entityType: "ORGANIZATION",
            entityId: result.insertId,
            description: `Created organization "${name}" (${slug}), mode ${verificationMode}.`,
            ipAddress: req.ip
        });

        return res.status(201).json({
            success: true,
            message: "Organization created",
            organizationId: result.insertId
        });

    } catch (error) {
        console.error("CREATE ORGANIZATION ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create organization"
        });
    }
};

// ==========================================
// CREATE ORGANIZATION ADMIN
// ==========================================

const createOrganizationAdmin = async (req, res) => {
    try {
        const { id } = req.params;

        if (!isPositiveInteger(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid organization ID"
            });
        }

        const name = String(req.body.name || "").trim();
        const email = String(req.body.email || "").trim().toLowerCase();
        const password = String(req.body.password || "");

        if (name.length < 2 || name.length > 100) {
            return res.status(400).json({
                success: false,
                message: "Name must be 2 to 100 characters"
            });
        }

        if (email.length > 150 || !EMAIL_REGEX.test(email)) {
            return res.status(400).json({
                success: false,
                message: "Enter a valid email address"
            });
        }

        if (password.length < 8 || password.length > 72) {
            return res.status(400).json({
                success: false,
                message: "Password must be 8 to 72 characters"
            });
        }

        const [organizations] = await pool.query(
            `SELECT id, name
             FROM organizations
             WHERE id = ?`,
            [Number(id)]
        );

        if (organizations.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Organization not found"
            });
        }

        const [existingUsers] = await pool.query(
            `SELECT id FROM users WHERE email = ?`,
            [email]
        );

        if (existingUsers.length > 0) {
            return res.status(409).json({
                success: false,
                message: "An account with this email already exists"
            });
        }

        const passwordHash = await bcrypt.hash(password, 10);

        let result;

        try {
            [result] = await pool.query(
                `INSERT INTO users
                 (name, email, password, role, status, organization_id)
                 VALUES (?, ?, ?, 'ADMIN', 'APPROVED', ?)`,
                [name, email, passwordHash, Number(id)]
            );
        } catch (insertError) {
            if (insertError.code === "ER_DUP_ENTRY") {
                return res.status(409).json({
                    success: false,
                    message: "An account with this email already exists"
                });
            }

            throw insertError;
        }

        await logAdminActivity({
            adminId: req.user.id,
            action: "ORGANIZATION_ADMIN_CREATED",
            entityType: "ORGANIZATION",
            entityId: Number(id),
            description:
                `Created administrator ${email} for organization ` +
                `"${organizations[0].name}".`,
            ipAddress: req.ip
        });

        return res.status(201).json({
            success: true,
            message: "Organization administrator created",
            adminId: result.insertId
        });

    } catch (error) {
        console.error("CREATE ORGANIZATION ADMIN ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to create organization administrator"
        });
    }
};

// ==========================================
// SUSPEND / ACTIVATE ORGANIZATION
// ==========================================

const setOrganizationStatus = async (req, res) => {
    try {
        const { id } = req.params;
        const { status } = req.body;

        if (!isPositiveInteger(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid organization ID"
            });
        }

        if (!["ACTIVE", "SUSPENDED"].includes(status)) {
            return res.status(400).json({
                success: false,
                message: "Status must be ACTIVE or SUSPENDED"
            });
        }

        const [organizations] = await pool.query(
            `SELECT id, name, status
             FROM organizations
             WHERE id = ?`,
            [Number(id)]
        );

        if (organizations.length === 0) {
            return res.status(404).json({
                success: false,
                message: "Organization not found"
            });
        }

        const organization = organizations[0];

        if (organization.status === status) {
            return res.status(409).json({
                success: false,
                message: `Organization is already ${status}`
            });
        }

        await pool.query(
            `UPDATE organizations
             SET status = ?
             WHERE id = ?`,
            [status, Number(id)]
        );

        await logAdminActivity({
            adminId: req.user.id,
            action:
                status === "SUSPENDED"
                    ? "ORGANIZATION_SUSPENDED"
                    : "ORGANIZATION_ACTIVATED",
            entityType: "ORGANIZATION",
            entityId: Number(id),
            description:
                `Organization "${organization.name}" changed from ` +
                `${organization.status} to ${status}.`,
            ipAddress: req.ip
        });

        return res.json({
            success: true,
            message: `Organization ${status.toLowerCase()}`
        });

    } catch (error) {
        console.error("SET ORGANIZATION STATUS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update organization status"
        });
    }
};

module.exports = {
    listOrganizations,
    createOrganization,
    createOrganizationAdmin,
    setOrganizationStatus
};
