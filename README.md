# SRR BlockeyVote

A blockchain-based electronic voting prototype with administrator-reviewed identity verification and WebAuthn biometric authentication.

**Project ID:** SEC24ITSO666  
**Institution:** Sri Sairam Engineering College  
**Guide:** Ms. Ranjani J.  
**Team:** Mohamed Rais Ahamed R (Team Leader), Rohith G, Sanjeev S

> **Scope:** This is an academic prototype that shows how several technologies can work together in a voting workflow. It is not a production-certified public election system.

---

## What the system does

**Voter**
1. Registers an account (starts as `PENDING`).
2. Submits the last four Aadhaar digits and an EPIC (Voter ID) number, and uploads both documents.
3. After an administrator verifies identity and approves the account, registers a biometric authenticator (WebAuthn).
4. Verifies the biometric, selects a candidate and votes.
5. Sees the blockchain transaction hash for the vote, and the results once released.

**Administrator**
- Reviews identity documents, records the Aadhaar QR review, and verifies or rejects the identity.
- Approves or rejects voters (approval requires both identities to be verified).
- Creates elections and candidates, and moves an election through its lifecycle.
- Releases results and views the activity log.

### Election lifecycle
`DRAFT` → `OPEN` → `CLOSED` → `RESULTS_RELEASED`. Voting is accepted only while an election is `OPEN`. Results are visible to voters only after `RESULTS_RELEASED`.

---

## Important notes on verification (please read)

- **Electoral roll is simulated.** The `electoral_roll` table is sample data. A submitted EPIC number must exist on it, the roll name must match the voter's account name, and one EPIC can belong to one account only. The real roll is maintained by the Election Commission of India and is not accessible to this project.
- **Aadhaar review is administrator-attested.** The administrator checks the uploaded documents and scans the Aadhaar QR with an approved scanner application (UIDAI Aadhaar QR Scanner or mAadhaar), then records the outcome. This system does **not** verify anything against UIDAI servers and does **not** verify the QR signature itself.
- Only the last four Aadhaar digits are stored. The full Aadhaar number is never requested.
- Identity details are locked once verified.

## Security features implemented

- JWT authentication (1-day expiry), bcrypt password hashing, role-based authorization.
- Identity documents stored privately (not served statically), UUID filenames, PDF/JPEG/PNG signature checks, 5 MB limit, admin-only access.
- WebAuthn biometric registration and authentication. A registered biometric cannot be overwritten by the voter; an administrator reset is required (`DELETE /api/webauthn/:userId/reset`, logged).
- Voting: the vote is reserved in MySQL inside a transaction (voter row locked), then written to the blockchain; if the blockchain call fails the reservation is rolled back. A unique key `(voter_id, election_id)` prevents duplicate votes.
- Audit trail for admin actions and for Aadhaar QR reviews.

---

## Technology

| Layer | Technology |
|---|---|
| Frontend | React 19, Vite |
| Backend | Node.js, Express 5 |
| Database | MySQL |
| Authentication | JWT, bcryptjs |
| Biometrics | WebAuthn (`@simplewebauthn/server`, `@simplewebauthn/browser`) |
| Blockchain | Solidity 0.8.20, Hardhat (compile), Ganache, Web3.js |

## Project structure

```
backend/
  src/server.js            Express entry point
  src/config/              database.js, blockchain.js
  src/controllers/         auth, admin, election, candidate, vote, result,
                           webauthn, identity, activity log
  src/routes/              one file per feature
  src/middleware/          JWT authenticate / authorize
  contracts/Voting.sol     smart contract
  scripts/deploy.js        contract deployment (Web3)
frontend/
  src/pages/               AdminDashboard, VoterDashboard, IdentityVerification,
                           IdentityReview, Register
  src/api.js               Axios instance (http://localhost:5000/api)
database/
  schema.sql               table definitions
```

---

## Setup

### Prerequisites
- Node.js 22 or newer
- MySQL 8
- Ganache (desktop app or CLI) running on `http://127.0.0.1:7545`
- Google Chrome or Edge on a device with a fingerprint, face or PIN prompt (needed for WebAuthn)

### 1. Database
Create an empty database, then load the schema:

```
mysql -u root -p -e "CREATE DATABASE srrblockeyvote;"
mysql -u root -p srrblockeyvote < database/schema.sql
```

Add the simulated electoral roll sample data:

```sql
INSERT INTO electoral_roll (epic_number, full_name, constituency) VALUES
('DEMO0000001', 'Demo Voter One', 'Sample Constituency'),
('DEMO0000002', 'Demo Voter Two', 'Sample Constituency');
```

### 2. Backend configuration
Create `backend/.env` (never commit this file):

```
DB_HOST=localhost
DB_PORT=3306
DB_USER=root
DB_PASSWORD=your_mysql_password
DB_NAME=srrblockeyvote
JWT_SECRET=use_a_long_random_string
GANACHE_PRIVATE_KEY=0x...private key of a Ganache account
# Optional (defaults shown)
# PORT=5000
# WEBAUTHN_RP_ID=localhost
# WEBAUTHN_ORIGIN=http://localhost:5173
```

> The Ganache URL (`http://127.0.0.1:7545`) and the deployed contract address are currently set directly in `backend/src/config/blockchain.js`.

### 3. Compile and deploy the contract
```
cd backend
npm install
npx hardhat compile
node scripts/deploy.js
```
Copy the printed address into `contractAddress` in `backend/src/config/blockchain.js`.  
If `deploy.js` reports "Cannot use import statement outside a module", rename it to `deploy.mjs` and run `node scripts/deploy.mjs`.

> Restarting a Ganache *Quickstart* workspace erases the chain, so the contract must be deployed again and the address updated.

### 4. Create the first administrator
Registration always creates a voter. Register an account normally, then promote it in MySQL:

```sql
UPDATE users SET role = 'ADMIN', status = 'APPROVED' WHERE email = 'admin@example.com';
```

### 5. Run
```
# terminal 1
cd backend
npm run dev          # http://localhost:5000

# terminal 2
cd frontend
npm install
npm run dev          # http://localhost:5173
```

---

## API overview

| Area | Endpoints |
|---|---|
| Auth | `POST /api/auth/register`, `POST /api/auth/login` |
| Admin | `GET /api/admin/voters/pending`, `PUT /api/admin/voters/:userId/approve`, `GET /api/admin/activity-logs` |
| Elections | `POST/GET /api/elections`, `PUT /api/elections/:id/status`, `POST/GET /api/elections/:id/candidates`, `POST /api/elections/:id/vote`, `GET /api/elections/:id/results` |
| WebAuthn | `GET /api/webauthn/status`, `POST /api/webauthn/register/options`, `POST /api/webauthn/register/verify`, `POST /api/webauthn/authenticate/options`, `POST /api/webauthn/authenticate/verify`, `DELETE /api/webauthn/:userId/reset` |
| Identity | `POST /api/identity/submit`, `POST /api/identity/documents`, `GET /api/identity/me`, `GET /api/identity/pending`, `GET /api/identity/:userId/document/:type`, `POST /api/identity/:userId/qr-review`, `GET /api/identity/:userId/qr-audit`, `PUT /api/identity/:userId/review` |

---

## Known limitations

- The smart contract is an append-only vote log. It has no access control and no per-voter check; MySQL and the backend enforce eligibility and duplicate prevention. The blockchain provides a tamper-evident record, not proof that a vote was legitimate.
- Ballot secrecy is not implemented: the database links each voter to a candidate.
- If the blockchain accepts a vote but the final database commit fails, the two can disagree. The server logs a `VOTE INCONSISTENCY` line with the transaction hash for manual reconciliation.
- Challenges and biometric-verification state are held in server memory and are lost on restart.
- Election `start_time` and `end_time` are stored but not enforced; the administrator controls the lifecycle.
- `SUPER_ADMIN` is accepted by the backend but has no dedicated dashboard.
- There is no administrator button for biometric reset yet (API only).

## Future work

- Verify the UIDAI Secure QR digital signature offline against UIDAI's published certificate.
- Hash-based voter references on-chain and a reconciliation tool for database/chain mismatches.
- Persist WebAuthn challenges, add login rate limiting, and an identity-document retention policy.
- Deployment configuration through environment variables only.
