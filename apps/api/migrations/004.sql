CREATE TABLE work_events(
 seq bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
 tenant uuid NOT NULL REFERENCES organizations(id), kind text NOT NULL,
 record_id uuid NOT NULL, project uuid NOT NULL,action text NOT NULL, version integer NOT NULL,
 UNIQUE(tenant,kind,record_id,version,action)
);
CREATE INDEX ON work_events(tenant,seq);
CREATE TABLE jobs(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant uuid NOT NULL REFERENCES organizations(id),
 kind text NOT NULL CHECK(kind IN ('notification','reminder','analytics','followup')),
 target uuid NOT NULL, dedup text NOT NULL, version integer, recipient uuid,
 status text NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','done','dead','skipped')),
 generation integer NOT NULL DEFAULT 0, next_dispatch timestamptz NOT NULL DEFAULT now(),
 UNIQUE(tenant,kind,dedup)
);
CREATE INDEX ON jobs(next_dispatch) WHERE status='pending';
CREATE TABLE inbox(
 tenant uuid NOT NULL, recipient uuid NOT NULL, job uuid REFERENCES jobs,
 at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(tenant,recipient,job),
 FOREIGN KEY(tenant,recipient) REFERENCES memberships
);
CREATE TABLE project_counts(
 tenant uuid, project uuid,total int NOT NULL,completed int NOT NULL,updated timestamptz NOT NULL,
 PRIMARY KEY(tenant,project),FOREIGN KEY(tenant,project) REFERENCES projects ON DELETE CASCADE
);
CREATE TABLE followups(
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), tenant uuid NOT NULL, actor uuid NOT NULL,
 request_id uuid NOT NULL, project uuid NOT NULL, query text NOT NULL,
 state text NOT NULL CHECK(state IN ('planned','approval','queued','escalated','cancelled','failed')),
 task uuid, version int, recipient uuid, approved_at timestamptz, job uuid REFERENCES jobs,
 created timestamptz NOT NULL DEFAULT now(), UNIQUE(tenant,actor,request_id),
 FOREIGN KEY(tenant,actor) REFERENCES memberships
);
