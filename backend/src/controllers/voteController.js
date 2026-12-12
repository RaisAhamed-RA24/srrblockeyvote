const { pool } = require("../config/database");
const {
    contract,
    account
} = require("../config/blockchain");

const BIOMETRIC_VALIDITY_MS = 2 * 60 * 1000;

// User-specific temporary biometric verification.
// Shared with webauthnController through app.locals.
const getBiometricMap = (req) => {
    if (!req.app.locals.biometricVerified) {
        req.app.locals.biometricVerified = new Map();
    }

    return req.app.locals.biometricVerified;
};

// All blockchain sends use one signing account. Sending several
// transactions from the same account at once can cause nonce clashes,
// so they are queued and sent one after another.
let chainQueue = Promise.resolve();

const enqueueChainSend = (task) => {
    const run = chainQueue.then(task, task);
    chainQueue = run.catch(() => {});
    return run;
};

const isPositiveInteger = (value) =>
    /^\d+$/.test(String(value)) && Number(value) > 0;

const castVote = async (req, res) => {
    let connection;
    let transactionStarted = false;
    let biometricMap;
    let consumedBiometric = null;
    let restoreBiometric = false;
    let chainTransactionHash = null;

    const userId = req.user.id;

    try {
        const { electionId } = req.params;
        const { candidateId } = req.body;

        if (!isPositiveInteger(electionId)) {
            return res.status(400).json({
                success: false,
                message: "Invalid election ID"
            });
        }

        if (!isPositiveInteger(candidateId)) {
            return res.status(400).json({
                success: false,
                message: "Candidate ID is required"
            });
        }

        const electionIdNumber = Number(electionId);
        const candidateIdNumber = Number(candidateId);

        // 1. Take the biometric verification. There is no await between
        // get and delete, so two parallel requests cannot both use it.
        biometricMap = getBiometricMap(req);
        const biometricVerification = biometricMap.get(userId);

        if (!biometricVerification) {
            return res.status(403).json({
                success: false,
                message: "Biometric verification required before voting"
            });
        }

        biometricMap.delete(userId);

        if (Date.now() - biometricVerification.verifiedAt > BIOMETRIC_VALIDITY_MS) {
            return res.status(403).json({
                success: false,
                message: "Biometric verification expired. Please verify again."
            });
        }

        consumedBiometric = biometricVerification;

        // 2. Start a transaction.
        connection = await pool.getConnection();
        await connection.beginTransaction();
        transactionStarted = true;

        // 3. Lock this voter's row. A second request from the same voter
        // waits here until the first one commits or rolls back.
        const [voters] = await connection.query(
            `SELECT id, voter_id, verification_status
             FROM voters
             WHERE user_id = ?
             FOR UPDATE`,
            [userId]
        );

        if (voters.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Voter record not found"
            });
        }

        const voter = voters[0];

        if (voter.verification_status !== "APPROVED") {
            await connection.rollback();
            transactionStarted = false;

            return res.status(403).json({
                success: false,
                message: "Voter is not approved"
            });
        }

        // 4. Validate the election. FOR SHARE stops an admin from closing
        // the election while this vote is being recorded.
        const [elections] = await connection.query(
            `SELECT id, status
             FROM elections
             WHERE id = ? AND organization_id = ?
             FOR SHARE`,
            [electionIdNumber, req.user.organizationId]
        );

        if (elections.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(404).json({
                success: false,
                message: "Election not found"
            });
        }

        if (elections[0].status !== "OPEN") {
            await connection.rollback();
            transactionStarted = false;

            return res.status(403).json({
                success: false,
                message: "Election is not open"
            });
        }

        // 5. Candidate must belong to this election.
        const [candidates] = await connection.query(
            `SELECT id
             FROM candidates
             WHERE id = ? AND election_id = ?`,
            [candidateIdNumber, electionIdNumber]
        );

        if (candidates.length === 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(400).json({
                success: false,
                message: "Invalid candidate for this election"
            });
        }

        // 6. Duplicate check (safe now because the voter row is locked).
        const [existingVotes] = await connection.query(
            `SELECT id
             FROM votes
             WHERE voter_id = ? AND election_id = ?`,
            [voter.id, electionIdNumber]
        );

        if (existingVotes.length > 0) {
            await connection.rollback();
            transactionStarted = false;

            return res.status(409).json({
                success: false,
                message: "You have already voted in this election"
            });
        }

        // 7. Reserve the vote in MySQL BEFORE touching the blockchain.
        // The unique key (voter_id, election_id) is the final safety net.
        const [insertResult] = await connection.query(
            `INSERT INTO votes
             (voter_id, election_id, candidate_id, transaction_hash)
             VALUES (?, ?, ?, NULL)`,
            [voter.id, electionIdNumber, candidateIdNumber]
        );

        // 8. Record on the blockchain. If this fails, the reservation
        // is rolled back below and the voter can try again.
        let blockchainTx;

        try {
            blockchainTx = await enqueueChainSend(() =>
                contract.methods
                    .recordVote(electionIdNumber, candidateIdNumber)
                    .send({
                        from: account.address,
                        gas: 300000
                    })
            );
        } catch (chainError) {
            console.error("BLOCKCHAIN ERROR:", chainError);

            await connection.rollback();
            transactionStarted = false;
            restoreBiometric = true;

            return res.status(502).json({
                success: false,
                message:
                    "Blockchain recording failed. Your vote was not saved. Please try again."
            });
        }

        chainTransactionHash = blockchainTx.transactionHash;

        // 9. Save the hash and commit.
        await connection.query(
            `UPDATE votes
             SET transaction_hash = ?
             WHERE id = ?`,
            [chainTransactionHash, insertResult.insertId]
        );

        await connection.commit();
        transactionStarted = false;

        return res.status(201).json({
            success: true,
            message: "Vote cast successfully",
            voteId: insertResult.insertId,
            transactionHash: chainTransactionHash
        });

    } catch (error) {
        if (connection && transactionStarted) {
            try {
                await connection.rollback();
            } catch (rollbackError) {
                console.error("VOTE ROLLBACK ERROR:", rollbackError);
            }
        }

        if (chainTransactionHash) {
            // The chain has the vote but MySQL does not. Keep the hash so
            // this can be reconciled manually.
            console.error(
                "VOTE INCONSISTENCY: blockchain tx",
                chainTransactionHash,
                "was recorded but the database commit failed for user",
                userId
            );
        } else {
            restoreBiometric = true;
        }

        console.error("VOTE ERROR:", error);

        if (error.code === "ER_DUP_ENTRY") {
            restoreBiometric = false;

            return res.status(409).json({
                success: false,
                message: "You have already voted in this election"
            });
        }

        return res.status(500).json({
            success: false,
            message: "Failed to cast vote"
        });

    } finally {
        // Give the voter their remaining biometric window back if the
        // attempt failed for a reason that was not their fault.
        if (
            restoreBiometric &&
            consumedBiometric &&
            biometricMap &&
            Date.now() - consumedBiometric.verifiedAt <= BIOMETRIC_VALIDITY_MS
        ) {
            biometricMap.set(userId, consumedBiometric);
        }

        if (connection) {
            connection.release();
        }
    }
};

module.exports = {
    castVote
};
