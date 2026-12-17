// Development helper: set a new password for an existing account.
//
// Usage (run from the backend folder):
//   node scripts/reset-password.js user@example.com NewPassword123
//
// It uses the same .env database settings as the server, stores a proper
// bcrypt hash, then re-reads the account and confirms the password matches.

const path = require("path");

require("dotenv").config({ path: path.join(__dirname, "..", ".env") });

const bcrypt = require("bcryptjs");
const { pool } = require("../src/config/database");

(async () => {
    const email = String(process.argv[2] || "").trim().toLowerCase();
    const newPassword = String(process.argv[3] || "");

    if (!email || !newPassword) {
        console.log("Usage: node scripts/reset-password.js <email> <new-password>");
        process.exit(1);
    }

    if (newPassword.length < 8 || newPassword.length > 72) {
        console.log("The password must be 8 to 72 characters.");
        process.exit(1);
    }

    try {
        const [users] = await pool.query(
            "SELECT id, email, role FROM users WHERE email = ?",
            [email]
        );

        if (users.length === 0) {
            const [all] = await pool.query(
                "SELECT email, role FROM users ORDER BY role, id"
            );

            console.log(`No account has the email "${email}".`);
            console.log("Accounts in this database:");
            all.forEach((u) => console.log(`  ${u.role}  ${u.email}`));
            process.exit(1);
        }

        const hash = await bcrypt.hash(newPassword, 10);

        await pool.query("UPDATE users SET password = ? WHERE id = ?", [
            hash,
            users[0].id
        ]);

        const [check] = await pool.query(
            "SELECT password FROM users WHERE id = ?",
            [users[0].id]
        );

        const works = await bcrypt.compare(newPassword, check[0].password);

        console.log(
            works
                ? `Password updated for ${users[0].email} (${users[0].role}). You can log in now.`
                : "The update ran but the check failed. Tell your assistant."
        );

        process.exit(works ? 0 : 1);
    } catch (error) {
        console.error("Could not reset the password:", error.message);
        process.exit(1);
    } finally {
        await pool.end().catch(() => {});
    }
})();
