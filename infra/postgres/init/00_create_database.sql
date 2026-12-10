-- One-time database bootstrap for the sandbox (compose.sandbox.yaml).
--
-- PostgreSQL runs this file once, as the superuser, when the data volume is
-- first initialised. It creates the roles, tablespace, database and schema.
-- Tables and functions are NOT created here: Evolve applies the versioned
-- files in infra/postgres/migrations afterwards, connected as the owner role.
--
-- Names come from the container environment (see compose.sandbox.yaml), so each
-- value is defined once. Passwords come from secret files: the environment
-- only says where each file is mounted.
\set ON_ERROR_STOP on

\getenv db_name APP_DB_NAME
\getenv db_schema APP_DB_SCHEMA
\getenv tablespace_name APP_DB_TABLESPACE
\getenv tablespace_dir APP_DB_TABLESPACE_DIR
\getenv owner_role APP_DB_OWNER
\getenv app_role APP_DB_USER
-- psql replaces the backquoted command with its output, minus a trailing
-- newline. The shell, not psql, expands the *_FILE variables.
\set owner_password `cat "$APP_DB_OWNER_PASSWORD_FILE"`
\set app_password `cat "$APP_DB_USER_PASSWORD_FILE"`

-- An empty password would create roles that can never log in.
SELECT :'owner_password' <> '' AND :'app_password' <> '' AS passwords_present \gset
\if :passwords_present
\else
  DO $$ BEGIN RAISE EXCEPTION 'A database password file is missing or empty. The setup-secrets step writes them.'; END $$;
\endif

-- 1. Roles ------------------------------------------------------------------
-- Owner: owns the database, schema and every migrated object. Used by Evolve.
CREATE ROLE :"owner_role" LOGIN PASSWORD :'owner_password';
-- Application user: data access only (no DDL). Used by the API and workers.
CREATE ROLE :"app_role" LOGIN PASSWORD :'app_password';

-- 2. Tablespace -------------------------------------------------------------
-- The directory lives in the data volume, next to (not inside) PGDATA.
-- psql does not expand variables after \!, so the shell reads the same
-- environment variable directly.
\! mkdir -p "$APP_DB_TABLESPACE_DIR"
CREATE TABLESPACE :"tablespace_name" OWNER :"owner_role" LOCATION :'tablespace_dir';

-- 3. Database ---------------------------------------------------------------
CREATE DATABASE :"db_name" OWNER :"owner_role" TABLESPACE :"tablespace_name";
REVOKE ALL ON DATABASE :"db_name" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db_name" TO :"app_role";
-- The migrations and the application use unqualified table names. This makes
-- them resolve to the application schema for every role in this database.
ALTER DATABASE :"db_name" SET search_path = :"db_schema", public;

\connect :"db_name"

-- 4. Schema -----------------------------------------------------------------
CREATE SCHEMA :"db_schema" AUTHORIZATION :"owner_role";
GRANT USAGE ON SCHEMA :"db_schema" TO :"app_role";

-- 5. Grants for objects the migrations create later --------------------------
-- Default privileges apply to whatever the owner role creates in the schema,
-- so new tables need no per-migration GRANT statements.
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA :"db_schema"
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA :"db_schema"
  GRANT USAGE, SELECT ON SEQUENCES TO :"app_role";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner_role" IN SCHEMA :"db_schema"
  GRANT EXECUTE ON FUNCTIONS TO :"app_role";
