-- Step 1 migration: organizations (multi-tenancy foundation)
-- Run once, in order, in MySQL Workbench on your project database.

CREATE TABLE organizations (
  id INT NOT NULL AUTO_INCREMENT,
  name VARCHAR(150) NOT NULL,
  slug VARCHAR(60) NOT NULL,
  status ENUM('ACTIVE','SUSPENDED') NOT NULL DEFAULT 'ACTIVE',
  voter_limit INT NOT NULL DEFAULT 100,
  created_by INT DEFAULT NULL,
  created_at TIMESTAMP NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_org_name (name),
  UNIQUE KEY uq_org_slug (slug),
  CONSTRAINT fk_org_created_by FOREIGN KEY (created_by)
    REFERENCES users (id) ON DELETE SET NULL
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_0900_ai_ci;

ALTER TABLE users
  ADD COLUMN organization_id INT NULL,
  ADD KEY idx_users_organization (organization_id),
  ADD CONSTRAINT fk_users_organization FOREIGN KEY (organization_id)
    REFERENCES organizations (id);

-- Keep your existing demo data working: put every current admin and voter
-- into one default organization. Super admins belong to no organization.
INSERT INTO organizations (name, slug)
VALUES ('Demo Organization', 'demo-organization');

UPDATE users
SET organization_id = (SELECT id FROM organizations WHERE slug = 'demo-organization')
WHERE role IN ('ADMIN', 'VOTER');

-- Check:
-- SELECT role, organization_id, COUNT(*) FROM users GROUP BY role, organization_id;
