ALTER TABLE users ADD COLUMN password_hash text;
CREATE TABLE sessions(
 id uuid PRIMARY KEY, tenant uuid NOT NULL,user_id uuid NOT NULL,
 expires_at timestamptz NOT NULL DEFAULT now()+interval '7 days',
 revoked_at timestamptz, generation integer NOT NULL DEFAULT 0,
 FOREIGN KEY(tenant,user_id) REFERENCES memberships
);
CREATE INDEX ON sessions(tenant,user_id);
CREATE TABLE refresh_tokens(
 digest text PRIMARY KEY, session_id uuid NOT NULL REFERENCES sessions ON DELETE CASCADE,
 used_at timestamptz
);
CREATE INDEX ON refresh_tokens(session_id);
ALTER TABLE activity ADD COLUMN actor uuid REFERENCES users;
CREATE TABLE proposals(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(),tenant uuid NOT NULL REFERENCES organizations(id),
 task_id uuid NOT NULL, version integer NOT NULL, action text NOT NULL CHECK(action='complete'),
 requested_by uuid NOT NULL REFERENCES users, approved_by uuid REFERENCES users,
 created_at timestamptz NOT NULL DEFAULT now(),approved_at timestamptz
);
