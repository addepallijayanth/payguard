-- =====================================================================================================
-- Runs once, as the PostgreSQL superuser, when the database volume is first created.
-- One server, one database + one owner role per service: logical "database per service" isolation
-- (a service cannot read another service's tables). Passwords are LOCAL DEMO values only; in Kubernetes
-- and the cloud they come from secrets.
-- =====================================================================================================

CREATE ROLE accounts_svc LOGIN PASSWORD 'accounts_pw';
CREATE ROLE payments_svc LOGIN PASSWORD 'payments_pw';
CREATE ROLE cases_svc    LOGIN PASSWORD 'cases_pw';
CREATE ROLE copilot_svc  LOGIN PASSWORD 'copilot_pw';
CREATE ROLE mlflow       LOGIN PASSWORD 'mlflow_pw';
CREATE ROLE debezium     LOGIN REPLICATION PASSWORD 'debezium_pw';

CREATE DATABASE payguard_accounts OWNER accounts_svc;
CREATE DATABASE payguard_payments OWNER payments_svc;
CREATE DATABASE payguard_cases    OWNER cases_svc;
CREATE DATABASE payguard_copilot  OWNER copilot_svc;
CREATE DATABASE mlflow            OWNER mlflow;

REVOKE ALL ON DATABASE payguard_accounts FROM PUBLIC;
REVOKE ALL ON DATABASE payguard_payments FROM PUBLIC;
REVOKE ALL ON DATABASE payguard_cases    FROM PUBLIC;
REVOKE ALL ON DATABASE payguard_copilot  FROM PUBLIC;

-- Debezium (optional "cdc" profile) needs to read the outbox tables of the publishing services.
GRANT CONNECT ON DATABASE payguard_accounts TO debezium;
GRANT CONNECT ON DATABASE payguard_payments TO debezium;
GRANT CONNECT ON DATABASE payguard_cases    TO debezium;

-- Vector search for the AI copilot (extensions need superuser; the service role then just uses them).
\connect payguard_copilot
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS hstore;
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
GRANT ALL ON SCHEMA public TO copilot_svc;

\connect payguard_accounts
GRANT ALL ON SCHEMA public TO accounts_svc;
ALTER DEFAULT PRIVILEGES FOR ROLE accounts_svc IN SCHEMA public GRANT SELECT ON TABLES TO debezium;

\connect payguard_payments
GRANT ALL ON SCHEMA public TO payments_svc;
ALTER DEFAULT PRIVILEGES FOR ROLE payments_svc IN SCHEMA public GRANT SELECT ON TABLES TO debezium;

\connect payguard_cases
GRANT ALL ON SCHEMA public TO cases_svc;
ALTER DEFAULT PRIVILEGES FOR ROLE cases_svc IN SCHEMA public GRANT SELECT ON TABLES TO debezium;
