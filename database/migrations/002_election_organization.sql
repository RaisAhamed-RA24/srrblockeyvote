-- Step 2 migration: every election belongs to one organization.
-- Run AFTER 001_organizations.sql, once, in order.

-- 1. Any admin or voter without an organization (for example accounts
--    registered after Step 1) would be locked out. Check first:
SELECT id, email, role
FROM users
WHERE role IN ('ADMIN', 'VOTER') AND organization_id IS NULL;

-- If that returned rows you want to keep, put them in the demo organization:
-- UPDATE users
-- SET organization_id = (SELECT id FROM organizations WHERE slug = 'demo-organization')
-- WHERE role IN ('ADMIN', 'VOTER') AND organization_id IS NULL;

-- 2. Add the column, link existing elections to the demo organization,
--    then make it mandatory.
ALTER TABLE elections
  ADD COLUMN organization_id INT NULL,
  ADD KEY idx_elections_organization (organization_id),
  ADD CONSTRAINT fk_elections_organization FOREIGN KEY (organization_id)
    REFERENCES organizations (id);

UPDATE elections
SET organization_id = (SELECT id FROM organizations WHERE slug = 'demo-organization');

ALTER TABLE elections MODIFY organization_id INT NOT NULL;

-- Check:
-- SELECT organization_id, COUNT(*) FROM elections GROUP BY organization_id;
