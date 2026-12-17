-- Step 3 migration: per-organization verification mode and member lists.
-- Run AFTER 001 and 002, once, in order, in MySQL Workbench.

-- 1. Every organization chooses how its voters are verified.
--    PUBLIC_ELECTION = Aadhaar/EPIC documents, electoral roll, admin review (existing flow)
--    MEMBER_LIST     = admin uploads a list of eligible members; matching voters are auto-approved
ALTER TABLE organizations
  ADD COLUMN verification_mode ENUM('PUBLIC_ELECTION','MEMBER_LIST')
    NOT NULL DEFAULT 'PUBLIC_ELECTION';

-- 2. The member list of each MEMBER_LIST organization.
CREATE TABLE organization_members (
  id INT NOT NULL AUTO_INCREMENT,
  organization_id INT NOT NULL,
  full_name VARCHAR(100) NOT NULL,
  email VARCHAR(150) NOT NULL,
  member_code VARCHAR(50) NOT NULL,
  status ENUM('ACTIVE','REMOVED') NOT NULL DEFAULT 'ACTIVE',
  user_id INT DEFAULT NULL,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  removed_at TIMESTAMP NULL DEFAULT NULL,
  PRIMARY KEY (id),
  UNIQUE KEY uq_member_email (organization_id, email),
  UNIQUE KEY uq_member_code (organization_id, member_code),
  UNIQUE KEY uq_member_user (user_id),
  CONSTRAINT fk_member_org FOREIGN KEY (organization_id)
    REFERENCES organizations (id),
  CONSTRAINT fk_member_user FOREIGN KEY (user_id)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

-- Your existing "Demo Organization" stays PUBLIC_ELECTION (the default).
-- Check:
-- SELECT id, name, verification_mode FROM organizations;
