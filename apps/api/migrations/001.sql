
CREATE TABLE organizations (
 tenant uuid NOT NULL ,
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(tenant,id),
 name varchar(120) NOT NULL, UNIQUE(id), CHECK(id=tenant)
);
CREATE INDEX ON organizations(tenant,seq DESC);
CREATE TABLE teams (
 tenant uuid NOT NULL REFERENCES organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(tenant,id),
 name varchar(120) NOT NULL, UNIQUE(tenant,name)
);
CREATE INDEX ON teams(tenant,seq DESC);
CREATE TABLE invitations (
 tenant uuid NOT NULL REFERENCES organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(tenant,id),
 email varchar(254) NOT NULL, role text NOT NULL CHECK(role IN ('member','manager','auditor')), UNIQUE(tenant,email)
);
CREATE INDEX ON invitations(tenant,seq DESC);
CREATE TABLE projects (
 tenant uuid NOT NULL REFERENCES organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(tenant,id),
 name varchar(120) NOT NULL, "teamId" uuid,
 FOREIGN KEY(tenant,"teamId") REFERENCES teams
);
CREATE INDEX ON projects(tenant,seq DESC);
CREATE TABLE milestones (
 tenant uuid NOT NULL REFERENCES organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(tenant,id),
 name varchar(120) NOT NULL, due date NOT NULL, "projectId" uuid NOT NULL,
 FOREIGN KEY(tenant,"projectId") REFERENCES projects, UNIQUE(tenant,"projectId",id)
);
CREATE INDEX ON milestones(tenant,seq DESC);
CREATE TABLE tasks (
 tenant uuid NOT NULL REFERENCES organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(tenant,id),
 title varchar(120) NOT NULL, done boolean NOT NULL DEFAULT false, "projectId" uuid NOT NULL, "milestoneId" uuid,
 FOREIGN KEY(tenant,"projectId") REFERENCES projects,
 FOREIGN KEY(tenant,"projectId","milestoneId") REFERENCES milestones(tenant,"projectId",id)
);
CREATE INDEX ON tasks(tenant,seq DESC);
CREATE TABLE comments (
 tenant uuid NOT NULL REFERENCES organizations(id),
 id uuid NOT NULL, version integer NOT NULL CHECK(version>0),
 seq bigint GENERATED ALWAYS AS IDENTITY,
 PRIMARY KEY(tenant,id),
 body varchar(2000) NOT NULL, "taskId" uuid NOT NULL,
 FOREIGN KEY(tenant,"taskId") REFERENCES tasks
);
CREATE INDEX ON comments(tenant,seq DESC);
CREATE INDEX ON tasks(tenant,"projectId",seq DESC);
CREATE INDEX ON comments(tenant,"taskId",seq DESC);
CREATE INDEX ON projects(tenant,"teamId");
CREATE INDEX ON tasks(tenant,"milestoneId");

CREATE TABLE users(id uuid PRIMARY KEY, email text NOT NULL UNIQUE);
CREATE TABLE memberships(
 tenant uuid REFERENCES organizations(id), user_id uuid REFERENCES users,
 role text NOT NULL CHECK(role IN ('owner','manager','member','auditor')),
 revoked_at timestamptz, PRIMARY KEY(tenant,user_id)
);
CREATE TABLE attachments(
 tenant uuid, id uuid, task_id uuid NOT NULL, object_key text NOT NULL,
 PRIMARY KEY(tenant,id), UNIQUE(tenant,object_key),
 FOREIGN KEY(tenant,task_id) REFERENCES tasks
);
CREATE INDEX ON attachments(tenant,task_id);
CREATE TABLE activity(
 tenant uuid NOT NULL REFERENCES organizations(id), id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seq bigint GENERATED ALWAYS AS IDENTITY, at timestamptz NOT NULL DEFAULT now(),
 "requestId" uuid NOT NULL, kind text NOT NULL, "recordId" uuid NOT NULL,
 action text NOT NULL CHECK(action IN ('created','updated','deleted')), version int NOT NULL
);
CREATE INDEX ON activity(tenant,seq DESC);
CREATE INDEX ON activity(tenant,"recordId",seq);
CREATE TABLE ai_requests(
 tenant uuid NOT NULL REFERENCES organizations(id), id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
 seq bigint GENERATED ALWAYS AS IDENTITY, at timestamptz NOT NULL DEFAULT now(),
 "requestId" uuid UNIQUE NOT NULL, "promptVersion" text NOT NULL, model text,
 attempts integer NOT NULL, outcome text NOT NULL, "durationMs" int NOT NULL
);
CREATE TABLE documents(
 tenant uuid, task_id uuid, source_version integer NOT NULL,
 scope text NOT NULL CHECK(scope IN ('workspace','management')),
 expires_at timestamptz NOT NULL, revoked_at timestamptz,
 PRIMARY KEY(tenant,task_id), FOREIGN KEY(tenant,task_id) REFERENCES tasks ON DELETE CASCADE
);
CREATE TABLE chunks(
 tenant uuid, task_id uuid, ordinal int, content text NOT NULL,
 model text NOT NULL, embedding real[] NOT NULL CHECK(cardinality(embedding)=256),
 PRIMARY KEY(tenant,task_id,ordinal),
 FOREIGN KEY(tenant,task_id) REFERENCES documents ON DELETE CASCADE
);
