ALTER TABLE tasks ADD COLUMN "assigneeId" uuid;
ALTER TABLE tasks ADD FOREIGN KEY(tenant,"assigneeId") REFERENCES memberships(tenant,user_id);
CREATE INDEX ON tasks(tenant,"assigneeId");
ALTER TABLE activity ADD COLUMN completed boolean;
