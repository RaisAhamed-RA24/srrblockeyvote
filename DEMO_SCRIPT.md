# SRR BlockeyVote — Demo Script

Total time: about 12–15 minutes. Rehearse it twice, start to finish, before the panel.

## Before the demo (do this 30 minutes early)

- [ ] Ganache is running. **Do not close or restart it** (a Quickstart workspace loses the contract).
- [ ] `backend` running: `npm run dev` → "Server running on http://localhost:5000".
- [ ] `frontend` running: `npm run dev` → open `http://localhost:5173` in Chrome.
- [ ] MySQL is running; you can log in as the admin.
- [ ] The electoral roll has `DEMO0000001` ("Demo Voter One") and `DEMO0000002` ("Demo Voter Two"), and no account has used them yet:
  ```sql
  SELECT epic_number FROM identity_verifications WHERE epic_number LIKE 'DEMO%';
  ```
  This should return no rows. If it does, delete those test accounts or use new roll entries.
- [ ] Fingerprint / Windows Hello / PIN works in the browser (test with any WebAuthn demo site).
- [ ] Two test files ready on the desktop for the Aadhaar and Voter ID uploads (PNG, JPEG or PDF under 5 MB). These must be **test images, not real documents**.
- [ ] One new election, **DRAFT** status, is easier to show live than an old one. Delete or ignore old elections.
- [ ] Ganache window open on the Transactions tab, for showing the transaction.
- [ ] Browser zoom at 100%, notifications off, VS Code closed.

## Accounts

| Role | Account |
|---|---|
| Administrator | your admin email and password |
| Voter | register live: name **Demo Voter One** (must match the roll exactly), any email |

## Flow

### 1. Introduce (1 min)
"SRR BlockeyVote is a prototype showing identity checks, biometric authentication and blockchain recording working together in a voting workflow. The Aadhaar review is administrator-attested and the electoral roll is simulated. I'll point out both as we go."

### 2. Voter registration (1 min)
- Register **Demo Voter One**.
- Log in. Show the voter dashboard with status *PENDING* and the identity form.

### 3. Identity submission (2 min)
- Enter any four digits for the Aadhaar last four and EPIC `XYZ999`. Submit. Expected: "not found on the electoral roll."
- Change the EPIC to `DEMO0000001`. Expected: accepted, with the constituency.
- Upload the two test documents.
- Say: "Only the last four Aadhaar digits are stored. Documents go to private storage with random filenames and only an administrator can open them."

### 4. Administrator review (3 min)
- Log in as admin (second browser window or private window).
- Open the pending identity review. View both documents.
- Record the Aadhaar QR review (scanner application, result, details matched, photograph matched) and verify both identities.
- Show the QR audit history.
- Say: "This is an administrator-attested review. The system does not contact UIDAI. Verifying the QR's digital signature is our planned next step."
- Approve the voter (approval only works once both identities are verified). Show the activity log.

### 5. Election setup (1 min)
- Create an election, add two candidates, set it to **OPEN**.

### 6. Biometric registration and voting (3 min)
- As the voter, refresh. The identity shows verified.
- Register the biometric. Refresh the page and show that the dashboard still shows it as registered.
- Select the election and a candidate, and press vote. The browser asks for the biometric first.
- Expected: success message and a transaction hash.
- Say: "The vote is first reserved in the database, then recorded on the blockchain. If the blockchain write fails, the reservation is rolled back."

### 7. Show the evidence (2 min)
- Ganache → Transactions: find the same hash.
- Voter tries to vote again → "already voted".
- Optional SQL: `SELECT * FROM votes ORDER BY id DESC LIMIT 1;` showing the same hash.

### 8. Close and release results (1 min)
- Admin sets the election to **CLOSED**, then **RESULTS_RELEASED**.
- Voter sees the results.

## If something goes wrong

| Problem | What to do |
|---|---|
| Biometric prompt does not appear | Check you are on `http://localhost:5173` (not an IP address); try Chrome. Skip to showing the database records and explain. |
| "Blockchain recording failed" | Ganache is stopped or the contract address is stale. Check Ganache is running. Explain that the vote was safely not saved and can be retried. This is the designed failure behaviour. |
| Voter was rejected at the roll check | The account name must match the roll name (capitals and punctuation are ignored). |
| Backend error | Read the backend terminal; the message names the failing step. |

## Likely panel questions (honest answers)

**Is the Aadhaar verification real?**
No. An administrator reviews the documents and scans the Aadhaar QR with an approved app, then records the result. The system does not connect to UIDAI. Real Aadhaar authentication needs UIDAI-approved access that a student project does not have. The next step would be verifying the Secure QR's digital signature offline.

**How is it like a real election?**
In India the electoral roll decides who may vote, and linking Aadhaar to the voter ID is voluntary. Our system requires the voter to be on the (simulated) roll, one EPIC per account, and an administrator-approved identity before voting.

**Why use a blockchain?**
It gives a tamper-evident record of each vote and a transaction hash the voter can check. Eligibility and duplicate prevention are enforced by the backend and database, not by the contract. A blockchain record does not prove that a vote was legitimate.

**Can an administrator see who voted for whom?**
Yes. Ballot secrecy is not implemented; this is listed as a limitation.

**What if the blockchain and the database disagree?**
The vote is reserved in the database first and rolled back if the chain write fails. The remaining rare case (chain succeeds, final commit fails) is logged with the transaction hash for manual reconciliation.

**Is the biometric stored?**
No biometric data leaves the device. WebAuthn stores only a public key and counter on the server. A voter cannot replace a registered authenticator; an administrator reset is required and is logged.

**Is this ready for real elections?**
No. It is an academic prototype.
