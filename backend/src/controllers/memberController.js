const { pool } = require("../config/database");
const { logAdminActivity } = require("../utils/activityLogger");

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const CODE_REGEX = /^[A-Za-z0-9._/-]{1,50}$/;
const MAX_IMPORT_ROWS = 2000;
const MAX_REPORTED_ERRORS = 20;

const isPositiveInteger = (value) =>
    /^\d+$/.test(String(value)) && Number(value) > 0;

// Member lists exist only for organizations that chose MEMBER_LIST mode.
// req.user.verificationMode comes from the database on every request.
const requireMemberListMode = (req, res) => {
    if (req.user.verificationMode !== "MEMBER_LIST") {
        res.status(409).json({
            success: false,
            message:
                "Member lists are only available for organizations that use member-list verification."
        });

        return false;
    }

    return true;
};

// Small CSV reader: handles quoted fields, doubled quotes, CRLF and a BOM.
// Returns records with the line number they started on.
const parseCsv = (text) => {
    const input = String(text).replace(/^\uFEFF/, "");
    const records = [];

    let row = [];
    let field = "";
    let inQuotes = false;
    let line = 1;
    let recordLine = 1;

    const endRecord = () => {
        row.push(field);
        records.push({ line: recordLine, cells: row });
        row = [];
        field = "";
    };

    for (let i = 0; i < input.length; i++) {
        const ch = input[i];

        if (inQuotes) {
            if (ch === '"') {
                if (input[i + 1] === '"') {
                    field += '"';
                    i++;
                } else {
                    inQuotes = false;
                }
            } else {
                if (ch === "\n") line++;
                field += ch;
            }
        } else if (ch === '"' && field === "") {
            inQuotes = true;
        } else if (ch === ",") {
            row.push(field);
            field = "";
        } else if (ch === "\n" || ch === "\r") {
            if (ch === "\r" && input[i + 1] === "\n") i++;
            endRecord();
            line++;
            recordLine = line;
        } else {
            field += ch;
        }
    }

    if (field !== "" || row.length > 0) {
        endRecord();
    }

    return {
        unterminatedQuote: inQuotes,
        records: records.filter(
            (record) =>
                !(record.cells.length === 1 && record.cells[0].trim() === "")
        )
    };
};

const normalizeHeader = (value) =>
    String(value || "")
        .toLowerCase()
        .replace(/[^a-z0-9]/g, "");

// ==========================================
// IMPORT MEMBERS (CSV text)
// ==========================================

const importMembers = async (req, res) => {
    let connection;
    let transactionStarted = false;

    try {
        if (!requireMemberListMode(req, res)) return;

        const csv = req.body.csv;

        if (typeof csv !== "string" || !csv.trim()) {
            return res.status(400).json({
                success: false,
                message: "Upload a CSV file with the columns: name, email, member_id"
            });
        }

        const { records, unterminatedQuote } = parseCsv(csv);

        if (unterminatedQuote) {
            return res.status(400).json({
                success: false,
                message: "The file has a quotation mark that is never closed."
            });
        }

        if (records.length === 0) {
            return res.status(400).json({
                success: false,
                message: "The file is empty."
            });
        }

        // ---- header ----
        const header = records[0].cells.map(normalizeHeader);

        const nameAt = header.findIndex((h) => ["name", "fullname"].includes(h));
        const emailAt = header.findIndex((h) =>
            ["email", "emailaddress"].includes(h)
        );
        const codeAt = header.findIndex((h) =>
            ["memberid", "membercode", "id"].includes(h)
        );

        if (nameAt < 0 || emailAt < 0 || codeAt < 0) {
            return res.status(400).json({
                success: false,
                message:
                    "The first row must be a header with the columns: name, email, member_id"
            });
        }

        const dataRecords = records.slice(1);

        if (dataRecords.length === 0) {
            return res.status(400).json({
                success: false,
                message: "The file has a header but no members."
            });
        }

        if (dataRecords.length > MAX_IMPORT_ROWS) {
            return res.status(400).json({
                success: false,
                message: `A file can contain at most ${MAX_IMPORT_ROWS} members. Split it into smaller files.`
            });
        }

        // ---- validate every row; nothing is saved unless all rows are valid ----
        const errors = [];
        const rows = [];
        const seenEmails = new Map();
        const seenCodes = new Map();

        const addError = (line, problem) => {
            errors.push({ line, problem });
        };

        for (const record of dataRecords) {
            const name = String(record.cells[nameAt] || "").trim();
            const email = String(record.cells[emailAt] || "").trim().toLowerCase();
            const code = String(record.cells[codeAt] || "").trim();

            if (name.length < 2 || name.length > 100) {
                addError(record.line, "Name must be 2 to 100 characters.");
                continue;
            }

            if (email.length > 150 || !EMAIL_REGEX.test(email)) {
                addError(record.line, `"${email.slice(0, 60)}" is not a valid email address.`);
                continue;
            }

            if (!CODE_REGEX.test(code)) {
                addError(
                    record.line,
                    "Member ID must be 1 to 50 letters, numbers or . _ / -"
                );
                continue;
            }

            const codeKey = code.toLowerCase();

            if (seenEmails.has(email)) {
                addError(
                    record.line,
                    `Email ${email} is repeated (first seen on line ${seenEmails.get(email)}).`
                );
                continue;
            }

            if (seenCodes.has(codeKey)) {
                addError(
                    record.line,
                    `Member ID ${code} is repeated (first seen on line ${seenCodes.get(codeKey)}).`
                );
                continue;
            }

            seenEmails.set(email, record.line);
            seenCodes.set(codeKey, record.line);
            rows.push({ line: record.line, name, email, code });
        }

        if (errors.length > 0) {
            return res.status(400).json({
                success: false,
                message: `The file has ${errors.length} problem(s). Nothing was imported.`,
                errors: errors.slice(0, MAX_REPORTED_ERRORS)
            });
        }

        // ---- compare with the existing list and the voter limit ----
        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [orgRows] = await connection.query(
            `SELECT voter_limit
             FROM organizations
             WHERE id = ?
             FOR UPDATE`,
            [req.user.organizationId]
        );

        if (orgRows.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Organization not found"
            });
        }

        const [existing] = await connection.query(
            `SELECT email, member_code
             FROM organization_members
             WHERE organization_id = ?
               AND (email IN (?) OR member_code IN (?))`,
            [
                req.user.organizationId,
                rows.map((r) => r.email),
                rows.map((r) => r.code)
            ]
        );

        if (existing.length > 0) {
            const existingEmails = new Set(existing.map((e) => e.email));
            const existingCodes = new Set(
                existing.map((e) => String(e.member_code).toLowerCase())
            );

            for (const row of rows) {
                if (existingEmails.has(row.email)) {
                    addError(row.line, `${row.email} is already on the member list.`);
                } else if (existingCodes.has(row.code.toLowerCase())) {
                    addError(row.line, `Member ID ${row.code} is already used on the member list.`);
                }
            }

            await connection.rollback();
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message: `${errors.length} member(s) already exist. Nothing was imported.`,
                errors: errors.slice(0, MAX_REPORTED_ERRORS)
            });
        }

        const [countRows] = await connection.query(
            `SELECT COUNT(*) AS total
             FROM organization_members
             WHERE organization_id = ? AND status = 'ACTIVE'`,
            [req.user.organizationId]
        );

        const currentTotal = Number(countRows[0].total);
        const limit = Number(orgRows[0].voter_limit);

        if (currentTotal + rows.length > limit) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message:
                    `This import would exceed your voter limit of ${limit} ` +
                    `(${currentTotal} members already on the list).`
            });
        }

        // ---- save ----
        await connection.query(
            `INSERT INTO organization_members
             (organization_id, full_name, email, member_code)
             VALUES ?`,
            [
                rows.map((r) => [
                    req.user.organizationId,
                    r.name,
                    r.email,
                    r.code
                ])
            ]
        );

        const logged = await logAdminActivity({
            adminId: req.user.id,
            action: "MEMBERS_IMPORTED",
            entityType: "MEMBER_LIST",
            entityId: req.user.organizationId,
            description: `Imported ${rows.length} member(s) from a CSV file.`,
            ipAddress: req.ip,
            connection
        });

        if (!logged) {
            throw new Error("Failed to record member import in activity log");
        }

        await connection.commit();
        transactionStarted = false;

        return res.status(201).json({
            success: true,
            message: `${rows.length} member(s) imported.`,
            imported: rows.length
        });

    } catch (error) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error("MEMBER IMPORT ROLLBACK ERROR:", rollbackError);
            }
        }

        console.error("MEMBER IMPORT ERROR:", error);

        if (error.code === "ER_DUP_ENTRY") {
            return res.status(409).json({
                success: false,
                message: "Some members already exist. Nothing was imported."
            });
        }

        return res.status(500).json({
            success: false,
            message: "Failed to import members"
        });

    } finally {
        if (connection) connection.release();
    }
};

// ==========================================
// LIST MEMBERS
// ==========================================

const listMembers = async (req, res) => {
    try {
        if (!requireMemberListMode(req, res)) return;

        const page = Math.max(1, Number.parseInt(req.query.page, 10) || 1);
        const limit = Math.min(
            200,
            Math.max(1, Number.parseInt(req.query.limit, 10) || 50)
        );
        const offset = (page - 1) * limit;

        const search = String(req.query.search || "").trim().slice(0, 100);

        let where = "WHERE organization_id = ?";
        const params = [req.user.organizationId];

        if (search) {
            const like = `%${search.replace(/[\\%_]/g, "\\$&")}%`;
            where +=
                " AND (full_name LIKE ? OR email LIKE ? OR member_code LIKE ?)";
            params.push(like, like, like);
        }

        const [members] = await pool.query(
            `SELECT id,
                    full_name AS name,
                    email,
                    member_code AS memberCode,
                    status,
                    (user_id IS NOT NULL) AS registered,
                    created_at AS createdAt
             FROM organization_members
             ${where}
             ORDER BY id DESC
             LIMIT ? OFFSET ?`,
            [...params, limit, offset]
        );

        const [filteredCount] = await pool.query(
            `SELECT COUNT(*) AS total
             FROM organization_members
             ${where}`,
            params
        );

        const [summary] = await pool.query(
            `SELECT COUNT(*) AS total,
                    COALESCE(SUM(status = 'ACTIVE'), 0) AS active,
                    COALESCE(SUM(status = 'REMOVED'), 0) AS removed,
                    COALESCE(SUM(user_id IS NOT NULL), 0) AS registered
             FROM organization_members
             WHERE organization_id = ?`,
            [req.user.organizationId]
        );

        const total = Number(filteredCount[0].total);

        return res.json({
            success: true,
            members: members.map((member) => ({
                ...member,
                registered: Boolean(member.registered)
            })),
            summary: {
                total: Number(summary[0].total),
                active: Number(summary[0].active),
                removed: Number(summary[0].removed),
                registered: Number(summary[0].registered)
            },
            pagination: {
                page,
                limit,
                total,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });

    } catch (error) {
        console.error("LIST MEMBERS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to load members"
        });
    }
};

// ==========================================
// REMOVE / RESTORE A MEMBER
// ==========================================

const changeMemberStatus = async (req, res, newStatus) => {
    let connection;
    let transactionStarted = false;

    try {
        if (!requireMemberListMode(req, res)) return;

        const { id } = req.params;

        if (!isPositiveInteger(id)) {
            return res.status(400).json({
                success: false,
                message: "Invalid member ID"
            });
        }

        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        const [members] = await connection.query(
            `SELECT id, email, status, user_id
             FROM organization_members
             WHERE id = ? AND organization_id = ?
             FOR UPDATE`,
            [Number(id), req.user.organizationId]
        );

        if (members.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Member not found"
            });
        }

        const member = members[0];

        if (member.status === newStatus) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message: `Member is already ${newStatus.toLowerCase()}`
            });
        }

        await connection.query(
            `UPDATE organization_members
             SET status = ?,
                 removed_at = ${newStatus === "REMOVED" ? "NOW()" : "NULL"}
             WHERE id = ?`,
            [newStatus, member.id]
        );

        // If this member already registered, switch their voting rights.
        if (member.user_id) {
            const userStatus = newStatus === "REMOVED" ? "REJECTED" : "APPROVED";

            await connection.query(
                `UPDATE users
                 SET status = ?
                 WHERE id = ? AND role = 'VOTER' AND organization_id = ?`,
                [userStatus, member.user_id, req.user.organizationId]
            );

            await connection.query(
                `UPDATE voters
                 SET verification_status = ?
                 WHERE user_id = ?`,
                [userStatus, member.user_id]
            );
        }

        const logged = await logAdminActivity({
            adminId: req.user.id,
            action: newStatus === "REMOVED" ? "MEMBER_REMOVED" : "MEMBER_RESTORED",
            entityType: "MEMBER",
            entityId: member.id,
            description:
                newStatus === "REMOVED"
                    ? `Removed member ${member.email} from the member list.`
                    : `Restored member ${member.email} to the member list.`,
            ipAddress: req.ip,
            connection
        });

        if (!logged) {
            throw new Error("Failed to record member change in activity log");
        }

        await connection.commit();
        transactionStarted = false;

        return res.json({
            success: true,
            message:
                newStatus === "REMOVED"
                    ? "Member removed. Any voting access was revoked."
                    : "Member restored."
        });

    } catch (error) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error("MEMBER STATUS ROLLBACK ERROR:", rollbackError);
            }
        }

        console.error("MEMBER STATUS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to update member"
        });

    } finally {
        if (connection) connection.release();
    }
};

const removeMember = (req, res) => changeMemberStatus(req, res, "REMOVED");
const restoreMember = (req, res) => changeMemberStatus(req, res, "ACTIVE");

module.exports = {
    importMembers,
    listMembers,
    removeMember,
    restoreMember
};
