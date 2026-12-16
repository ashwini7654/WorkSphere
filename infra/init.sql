\getenv app_password DB_PASSWORD
CREATE ROLE workspace LOGIN PASSWORD :'app_password';
ALTER DATABASE worksphere OWNER TO workspace;
GRANT USAGE, CREATE ON SCHEMA public TO workspace;
