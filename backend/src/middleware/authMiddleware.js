const jwt = require("jsonwebtoken");
const { pool } = require("../config/database");

const JWT_ERRORS = [
    "JsonWebTokenError",
    "TokenExpiredError",
    "NotBeforeError"
];

// Verifies the token, then loads the user's CURRENT role, status and
// organization from the database. This means a suspended organization,
// a rejected voter or a changed role takes effect immediately instead
// of when the token expires.
const authenticate = async (req, res, next) => {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith("Bearer ")) {
            return res.status(401).json({
                success: false,
                message: "Authentication required"
            });
        }

        const token = authHeader.split(" ")[1];

        const decoded = jwt.verify(
            token,
            process.env.JWT_SECRET
        );

        const [rows] = await pool.query(
            `SELECT u.id,
                    u.role,
                    u.status,
                    u.organization_id,
                    o.status AS organization_status,
                    o.verification_mode
             FROM users u
             LEFT JOIN organizations o
                    ON o.id = u.organization_id
             WHERE u.id = ?`,
            [decoded.id]
        );

        if (rows.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        const account = rows[0];

        if (account.role === "VOTER" && account.status === "REJECTED") {
            return res.status(403).json({
                success: false,
                message: "Your voter account has been rejected."
            });
        }

        // Everyone except a super admin must belong to an organization.
        if (account.role !== "SUPER_ADMIN" && !account.organization_id) {
            return res.status(403).json({
                success: false,
                message: "Your account is not linked to an organization."
            });
        }

        if (
            account.organization_id &&
            account.organization_status === "SUSPENDED"
        ) {
            return res.status(403).json({
                success: false,
                message: "Your organization's access has been suspended."
            });
        }

        req.user = {
            id: account.id,
            role: account.role,
            organizationId: account.organization_id,
            verificationMode: account.verification_mode
        };

        next();

    } catch (error) {
        if (JWT_ERRORS.includes(error.name)) {
            return res.status(401).json({
                success: false,
                message: "Invalid or expired token"
            });
        }

        console.error("AUTHENTICATE ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Authentication failed"
        });
    }
};

const authorize = (...roles) => {
    return (req, res, next) => {
        if (!req.user) {
            return res.status(401).json({
                success: false,
                message: "Authentication required"
            });
        }

        if (!roles.includes(req.user.role)) {
            return res.status(403).json({
                success: false,
                message: "Access denied"
            });
        }

        next();
    };
};

module.exports = {
    authenticate,
    authorize
};
