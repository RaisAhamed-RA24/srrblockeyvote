const {
    generateRegistrationOptions,
    verifyRegistrationResponse,
    generateAuthenticationOptions,
    verifyAuthenticationResponse
} = require("@simplewebauthn/server");

const { pool } = require("../config/database");
const { logAdminActivity } = require("../utils/activityLogger");

const rpName =
    process.env.WEBAUTHN_RP_NAME || "SRR BlockeyVote";

const rpID =
    process.env.WEBAUTHN_RP_ID || "localhost";

const origin =
    process.env.WEBAUTHN_ORIGIN || "http://localhost:5173";

// A WebAuthn challenge must be used within this time.
const CHALLENGE_VALIDITY_MS = 5 * 60 * 1000;

// Create or retrieve a user-specific Map.
const getUserMap = (req, mapName) => {
    if (!req.app.locals[mapName]) {
        req.app.locals[mapName] = new Map();
    }

    return req.app.locals[mapName];
};

const saveChallenge = (req, mapName, userId, challenge) => {
    getUserMap(req, mapName).set(userId, {
        challenge,
        createdAt: Date.now()
    });
};

// Returns the challenge once and removes it. Returns null if it is
// missing or expired.
const takeChallenge = (req, mapName, userId) => {
    const challenges = getUserMap(req, mapName);
    const stored = challenges.get(userId);

    challenges.delete(userId);

    if (!stored) {
        return null;
    }

    if (Date.now() - stored.createdAt > CHALLENGE_VALIDITY_MS) {
        return null;
    }

    return stored.challenge;
};

// ==========================================
// BIOMETRIC STATUS
// ==========================================

const getBiometricStatus = async (req, res) => {
    try {
        const [credentials] = await pool.query(
            `SELECT id
             FROM webauthn_credentials
             WHERE user_id = ?`,
            [req.user.id]
        );

        return res.json({
            success: true,
            registered: credentials.length > 0
        });

    } catch (error) {
        console.error("BIOMETRIC STATUS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to check biometric status"
        });
    }
};

// ==========================================
// REGISTER BIOMETRIC - OPTIONS
// ==========================================

const registerOptions = async (req, res) => {
    try {
        const userId = req.user.id;

        const [users] = await pool.query(
            `SELECT id, name, email
             FROM users
             WHERE id = ?`,
            [userId]
        );

        if (users.length === 0) {
            return res.status(404).json({
                success: false,
                message: "User not found"
            });
        }

        const user = users[0];

        const [credentials] = await pool.query(
            `SELECT credential_id
             FROM webauthn_credentials
             WHERE user_id = ?`,
            [userId]
        );

        // An existing authenticator can only be replaced by an
        // administrator reset. A login token alone is not enough.
        if (credentials.length > 0) {
            return res.status(409).json({
                success: false,
                message:
                    "A biometric is already registered for this account. " +
                    "Ask an administrator to reset it if you need to change it."
            });
        }

        const options = await generateRegistrationOptions({
            rpName,
            rpID,
            userName: user.email,
            userDisplayName: user.name,
            attestationType: "none",
            authenticatorSelection: {
                residentKey: "preferred",
                userVerification: "required"
            }
        });

        saveChallenge(
            req,
            "registrationChallenges",
            userId,
            options.challenge
        );

        return res.json({
            success: true,
            options
        });

    } catch (error) {
        console.error("BIOMETRIC REGISTRATION OPTIONS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to generate biometric registration options"
        });
    }
};

// ==========================================
// REGISTER BIOMETRIC - VERIFY
// ==========================================

const registerVerify = async (req, res) => {
    try {
        const userId = req.user.id;
        const { response } = req.body;

        if (!response || typeof response !== "object") {
            return res.status(400).json({
                success: false,
                message: "Registration response is required"
            });
        }

        const expectedChallenge = takeChallenge(
            req,
            "registrationChallenges",
            userId
        );

        if (!expectedChallenge) {
            return res.status(400).json({
                success: false,
                message: "Registration session expired"
            });
        }

        const verification = await verifyRegistrationResponse({
            response,
            expectedChallenge,
            expectedOrigin: origin,
            expectedRPID: rpID,
            requireUserVerification: true
        });

        if (!verification.verified) {
            return res.status(400).json({
                success: false,
                message: "Biometric registration failed"
            });
        }

        const credential = verification.registrationInfo.credential;

        // Plain INSERT: the unique key on user_id stops an overwrite
        // even if two registration requests arrive together.
        try {
            await pool.query(
                `INSERT INTO webauthn_credentials
                 (user_id, credential_id, public_key, counter)
                 VALUES (?, ?, ?, ?)`,
                [
                    userId,
                    credential.id,
                    Buffer.from(credential.publicKey).toString("base64"),
                    credential.counter
                ]
            );
        } catch (insertError) {
            if (insertError.code === "ER_DUP_ENTRY") {
                return res.status(409).json({
                    success: false,
                    message:
                        "A biometric is already registered for this account."
                });
            }

            throw insertError;
        }

        return res.json({
            success: true,
            message: "Biometric registration successful"
        });

    } catch (error) {
        console.error("BIOMETRIC REGISTRATION VERIFY ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Biometric registration verification failed"
        });
    }
};

// ==========================================
// AUTHENTICATE BIOMETRIC - OPTIONS
// ==========================================

const authenticateOptions = async (req, res) => {
    try {
        const userId = req.user.id;

        const [credentials] = await pool.query(
            `SELECT credential_id
             FROM webauthn_credentials
             WHERE user_id = ?`,
            [userId]
        );

        if (credentials.length === 0) {
            return res.status(400).json({
                success: false,
                message: "No biometric registered"
            });
        }

        const options = await generateAuthenticationOptions({
            rpID,
            userVerification: "required",
            allowCredentials: credentials.map((credential) => ({
                id: credential.credential_id,
                transports: ["internal"]
            }))
        });

        saveChallenge(
            req,
            "authenticationChallenges",
            userId,
            options.challenge
        );

        return res.json({
            success: true,
            options
        });

    } catch (error) {
        console.error("BIOMETRIC OPTIONS ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to generate biometric authentication options"
        });
    }
};

// ==========================================
// AUTHENTICATE BIOMETRIC - VERIFY
// ==========================================

const authenticateVerify = async (req, res) => {
    try {
        const userId = req.user.id;
        const { response } = req.body;

        if (!response || typeof response !== "object" || !response.id) {
            return res.status(400).json({
                success: false,
                message: "Authentication response is required"
            });
        }

        const expectedChallenge = takeChallenge(
            req,
            "authenticationChallenges",
            userId
        );

        if (!expectedChallenge) {
            return res.status(400).json({
                success: false,
                message: "Authentication session expired"
            });
        }

        // Use the credential that actually signed this response, and
        // only if it belongs to the logged-in user.
        const [credentials] = await pool.query(
            `SELECT credential_id, public_key, counter
             FROM webauthn_credentials
             WHERE user_id = ? AND credential_id = ?`,
            [userId, response.id]
        );

        if (credentials.length === 0) {
            return res.status(400).json({
                success: false,
                message: "This authenticator is not registered for your account"
            });
        }

        const storedCredential = credentials[0];

        const verification = await verifyAuthenticationResponse({
            response,
            expectedChallenge,
            expectedOrigin: origin,
            expectedRPID: rpID,
            requireUserVerification: true,
            credential: {
                id: storedCredential.credential_id,
                publicKey: Buffer.from(
                    storedCredential.public_key,
                    "base64"
                ),
                counter: Number(storedCredential.counter),
                transports: ["internal"]
            }
        });

        if (!verification.verified) {
            return res.status(400).json({
                success: false,
                message: "Biometric verification failed"
            });
        }

        await pool.query(
            `UPDATE webauthn_credentials
             SET counter = ?
             WHERE user_id = ? AND credential_id = ?`,
            [
                verification.authenticationInfo.newCounter,
                userId,
                storedCredential.credential_id
            ]
        );

        // Store successful verification for this user only.
        getUserMap(req, "biometricVerified").set(userId, {
            verifiedAt: Date.now()
        });

        return res.json({
            success: true,
            message: "Biometric verification successful"
        });

    } catch (error) {
        console.error("BIOMETRIC AUTHENTICATION ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Biometric verification failed"
        });
    }
};

// ==========================================
// ADMIN: RESET A VOTER'S BIOMETRIC
// ==========================================

const adminResetBiometric = async (req, res) => {
    const connection = await pool.getConnection();
    let transactionStarted = false;

    try {
        const { userId } = req.params;

        if (!/^\d+$/.test(userId) || Number(userId) < 1) {
            return res.status(400).json({
                success: false,
                message: "Invalid voter ID"
            });
        }

        const targetUserId = Number(userId);

        await connection.beginTransaction();
        transactionStarted = true;

        const [users] = await connection.query(
            `SELECT id
             FROM users
             WHERE id = ? AND role = 'VOTER' AND organization_id = ?
             FOR UPDATE`,
            [targetUserId, req.user.organizationId]
        );

        if (users.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Voter not found"
            });
        }

        const [deleteResult] = await connection.query(
            `DELETE FROM webauthn_credentials
             WHERE user_id = ?`,
            [targetUserId]
        );

        if (deleteResult.affectedRows === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "This voter has no registered biometric"
            });
        }

        const logged = await logAdminActivity({
            adminId: req.user.id,
            action: "BIOMETRIC_RESET",
            entityType: "VOTER",
            entityId: targetUserId,
            description: "Admin reset a voter's registered biometric.",
            ipAddress: req.ip,
            connection
        });

        if (!logged) {
            throw new Error("Failed to record biometric reset in activity log");
        }

        await connection.commit();
        transactionStarted = false;

        // Drop any live verification or pending challenges for this voter.
        getUserMap(req, "biometricVerified").delete(targetUserId);
        getUserMap(req, "authenticationChallenges").delete(targetUserId);
        getUserMap(req, "registrationChallenges").delete(targetUserId);

        return res.json({
            success: true,
            message: "Biometric reset. The voter can register a new one."
        });

    } catch (error) {
        if (transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error("BIOMETRIC RESET ROLLBACK ERROR:", rollbackError);
            }
        }

        console.error("BIOMETRIC RESET ERROR:", error);

        return res.status(500).json({
            success: false,
            message: "Failed to reset biometric"
        });

    } finally {
        connection.release();
    }
};

module.exports = {
    getBiometricStatus,
    registerOptions,
    registerVerify,
    authenticateOptions,
    authenticateVerify,
    adminResetBiometric
};
