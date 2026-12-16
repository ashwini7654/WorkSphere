ALTER TABLE invitation_mail ADD COLUMN transport text NOT NULL DEFAULT 'resend'
 CHECK (transport IN ('resend','gmail'));
