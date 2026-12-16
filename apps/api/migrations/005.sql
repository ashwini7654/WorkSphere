CREATE TABLE invitation_mail(
 tenant uuid REFERENCES organizations(id), invitation uuid, version int,
 actor uuid NOT NULL REFERENCES users, provider_id uuid UNIQUE,
 created timestamptz NOT NULL DEFAULT now(),
 PRIMARY KEY(tenant,invitation,version)
);
CREATE TABLE mail_events(
 event_id text PRIMARY KEY, provider_id uuid NOT NULL REFERENCES invitation_mail(provider_id),
 kind text NOT NULL, occurred timestamptz NOT NULL
);
CREATE INDEX ON mail_events(provider_id,occurred DESC);
ALTER TABLE attachments ADD COLUMN digest text;
ALTER TABLE attachments ADD COLUMN ready boolean NOT NULL DEFAULT false;
