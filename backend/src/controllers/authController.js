
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { pool } = require("../config/database");

// REGISTER
const register = async (req, res) => {
    let connection;

    try {
        const { name, email, password, organizationCode, memberId } = req.body;

        if (
            typeof name !== "string" ||
            typeof email !== "string" ||
            typeof password !== "string" ||
            !name.trim() ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Name, email and password are required"
            });
        }

        const orgCode =
            typeof organizationCode === "string"
                ? organizationCode.trim().toLowerCase()
                : "";

        if (!orgCode) {
            return res.status(400).json({
                success: false,
                message: "Organization code is required"
            });
        }

        // Get database connection
        connection = await pool.getConnection();

        // Start transaction
        await connection.beginTransaction();

        // Normalize email
        const normalizedEmail = email.trim().toLowerCase();

        // Check if user already exists
        const [existingUser] = await connection.query(
            "SELECT id FROM users WHERE email = ?",
            [normalizedEmail]
        );

        if (existingUser.length > 0) {
            await connection.rollback();

            return res.status(409).json({
                success: false,
                message: "Email already registered"
            });
        }

        // Find the organization and lock it so the voter limit is
        // checked safely when several people register together.
        const [organizations] = await connection.query(
            `SELECT id, status, voter_limit, verification_mode
             FROM organizations
             WHERE slug = ?
             FOR UPDATE`,
            [orgCode]
        );

        if (organizations.length === 0) {
            await connection.rollback();

            return res.status(400).json({
                success: false,
                message: "Unknown organization code"
            });
        }

        const organization = organizations[0];

        if (organization.status !== "ACTIVE") {
            await connection.rollback();

            return res.status(403).json({
                success: false,
                message: "This organization is not accepting registrations"
            });
        }

        const [voterCountRows] = await connection.query(
            `SELECT COUNT(*) AS total
             FROM users
             WHERE organization_id = ? AND role = 'VOTER'`,
            [organization.id]
        );

        if (Number(voterCountRows[0].total) >= organization.voter_limit) {
            await connection.rollback();

            return res.status(403).json({
                success: false,
                message: "This organization has reached its voter limit"
            });
        }

        // Member-list organizations: the email AND member ID must match an
        // active entry on the list that nobody has registered yet.
        const isMemberList = organization.verification_mode === "MEMBER_LIST";
        let member = null;

        if (isMemberList) {
            const memberCode =
                typeof memberId === "string" ? memberId.trim() : "";

            if (!memberCode) {
                await connection.rollback();

                return res.status(400).json({
                    success: false,
                    message: "Member ID is required for this organization"
                });
            }

            const [memberRows] = await connection.query(
                `SELECT id, status, user_id
                 FROM organization_members
                 WHERE organization_id = ?
                   AND email = ?
                   AND member_code = ?
                 FOR UPDATE`,
                [organization.id, normalizedEmail, memberCode]
            );

            if (
                memberRows.length === 0 ||
                memberRows[0].status !== "ACTIVE" ||
                memberRows[0].user_id
            ) {
                await connection.rollback();

                return res.status(403).json({
                    success: false,
                    message:
                        "Your email and member ID were not found on this organization's member list."
                });
            }

            member = memberRows[0];
        }

        // Hash password
        const hashedPassword = await bcrypt.hash(password, 10);

        // Create user
        const [result] = await connection.query(
            `INSERT INTO users
                (name, email, password, role, status, organization_id)
             VALUES (?, ?, ?, 'VOTER', ?, ?)`,
            [
                name.trim(),
                normalizedEmail,
                hashedPassword,
                isMemberList ? "APPROVED" : "PENDING",
                organization.id
            ]
        );

        // Create voter record
        if (isMemberList) {
            // Listed members are approved automatically.
            const voterId =
                `VR${new Date().getFullYear()}` +
                String(result.insertId).padStart(4, "0");

            await connection.query(
                `INSERT INTO voters (user_id, voter_id, verification_status)
                 VALUES (?, ?, 'APPROVED')`,
                [result.insertId, voterId]
            );

            await connection.query(
                `UPDATE organization_members
                 SET user_id = ?
                 WHERE id = ? AND user_id IS NULL`,
                [result.insertId, member.id]
            );
        } else {
            await connection.query(
                `INSERT INTO voters (user_id)
                 VALUES (?)`,
                [result.insertId]
            );
        }

        // Commit transaction
        await connection.commit();

        return res.status(201).json({
            success: true,
            message: isMemberList
                ? "Registration successful. You are on the member list, so you can log in now."
                : "Registration successful. Waiting for admin approval.",
            userId: result.insertId
        });

    } catch (error) {
        // Roll back both inserts if registration fails
        if (connection) {
            await connection.rollback().catch(() => {});
        }

        console.error("Registration failed:", error.message);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Email already registered"
            });
        }

        return res.status(500).json({
            success: false,
            message: "Registration failed"
        });

    } finally {
        // Always release the connection
        if (connection) {
            connection.release();
        }
    }
};


// LOGIN

const login = async (req, res) => {
    try {
        const { email, password } = req.body;

        if (
            typeof email !== "string" ||
            typeof password !== "string" ||
            !email.trim() ||
            !password
        ) {
            return res.status(400).json({
                success: false,
                message: "Email and password are required"
            });
        }

        const normalizedEmail = email.trim().toLowerCase();

        const [users] = await pool.query(
            `SELECT u.*, o.status AS organization_status, o.verification_mode AS verification_mode
             FROM users u
             LEFT JOIN organizations o ON o.id = u.organization_id
             WHERE u.email = ?`,
            [normalizedEmail]
        );

        if (users.length === 0) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password"
            });
        }

        const user = users[0];

        const passwordMatch = await bcrypt.compare(
            password,
            user.password
        );

        if (!passwordMatch) {
            return res.status(401).json({
                success: false,
                message: "Invalid email or password"
            });
        }

        // Block rejected accounts, but allow pending voters to log in
        // and complete their identity verification.
        if (
            user.role === "VOTER" &&
            user.status === "REJECTED"
        ) {
            return res.status(403).json({
                success: false,
                message: "Your voter account has been rejected. Please contact the administrator."
            });
        }

        // Everyone except a super admin must belong to an organization.
        if (user.role !== "SUPER_ADMIN" && !user.organization_id) {
            return res.status(403).json({
                success: false,
                message: "Your account is not linked to an organization. Please contact your administrator."
            });
        }

        // Block everyone in a suspended organization.
        if (
            user.organization_id &&
            user.organization_status === "SUSPENDED"
        ) {
            return res.status(403).json({
                success: false,
                message: "Your organization's access has been suspended. Please contact the platform administrator."
            });
        }

        const token = jwt.sign(
            {
                id: user.id,
                role: user.role,
                organizationId: user.organization_id
            },
            process.env.JWT_SECRET,
            {
                expiresIn: "1d"
            }
        );

        return res.json({
            success: true,
            message: "Login successful",
            token,
            user: {
                id: user.id,
                name: user.name,
                email: user.email,
                role: user.role,
                status: user.status,
                organizationId: user.organization_id,
                verificationMode: user.verification_mode || null
            }
        });

    } catch (error) {
        console.error("Login failed:", error.message);

        return res.status(500).json({
            success: false,
            message: "Login failed"
        });
    }
};



module.exports = {
    register,
    login
};
