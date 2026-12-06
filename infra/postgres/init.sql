-- =====================================================================
-- Database-per-Service: mỗi service có 1 database + 1 user riêng.
-- User của service này KHÔNG có quyền CONNECT vào database của service khác.
-- =====================================================================

CREATE USER auth_user         WITH PASSWORD 'auth_pass';
CREATE USER job_user          WITH PASSWORD 'job_pass';
CREATE USER candidate_user    WITH PASSWORD 'candidate_pass';
CREATE USER interview_user    WITH PASSWORD 'interview_pass';
CREATE USER offer_user        WITH PASSWORD 'offer_pass';
CREATE USER notification_user WITH PASSWORD 'notification_pass';

CREATE DATABASE auth_db         OWNER auth_user;
CREATE DATABASE job_db          OWNER job_user;
CREATE DATABASE candidate_db    OWNER candidate_user;
CREATE DATABASE interview_db    OWNER interview_user;
CREATE DATABASE offer_db        OWNER offer_user;
CREATE DATABASE notification_db OWNER notification_user;

REVOKE CONNECT ON DATABASE auth_db         FROM PUBLIC;
REVOKE CONNECT ON DATABASE job_db          FROM PUBLIC;
REVOKE CONNECT ON DATABASE candidate_db    FROM PUBLIC;
REVOKE CONNECT ON DATABASE interview_db    FROM PUBLIC;
REVOKE CONNECT ON DATABASE offer_db        FROM PUBLIC;
REVOKE CONNECT ON DATABASE notification_db FROM PUBLIC;

GRANT CONNECT ON DATABASE auth_db         TO auth_user;
GRANT CONNECT ON DATABASE job_db          TO job_user;
GRANT CONNECT ON DATABASE candidate_db    TO candidate_user;
GRANT CONNECT ON DATABASE interview_db    TO interview_user;
GRANT CONNECT ON DATABASE offer_db        TO offer_user;
GRANT CONNECT ON DATABASE notification_db TO notification_user;

-- btree_gist cần quyền superuser để cài -> cài sẵn cho interview_db
-- (dùng cho EXCLUDE constraint chống trùng lịch phỏng vấn ở mức DB)
\connect interview_db
CREATE EXTENSION IF NOT EXISTS btree_gist;
