-- =====================================================================================================
-- Account service schema: accounts, fund holds, card vault and an immutable double-entry ledger.
-- Money is BIGINT minor units (paise/cents) plus an ISO-4217 currency. Never floating point.
-- =====================================================================================================

CREATE TABLE account (
    id                UUID         PRIMARY KEY,
    -- Human-facing account number (PG-000-01-IN customer, PGM-000-01-IN merchant, PGS-000-01-IN system).
    -- The UUID stays the internal key used by events, the ledger and the API.
    account_number    VARCHAR(24)  NOT NULL UNIQUE,
    owner_id          VARCHAR(64)  NOT NULL,
    owner_name        VARCHAR(128) NOT NULL,
    email             VARCHAR(254),
    account_type      VARCHAR(16)  NOT NULL CHECK (account_type IN ('CUSTOMER', 'MERCHANT', 'SYSTEM')),
    currency          VARCHAR(3)   NOT NULL,
    available_minor   BIGINT       NOT NULL DEFAULT 0,
    held_minor        BIGINT       NOT NULL DEFAULT 0,
    status            VARCHAR(16)  NOT NULL DEFAULT 'ACTIVE' CHECK (status IN ('ACTIVE', 'FROZEN', 'CLOSED')),
    merchant_category VARCHAR(4),
    allow_negative    BOOLEAN      NOT NULL DEFAULT FALSE,
    version           BIGINT       NOT NULL DEFAULT 0,
    created_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    updated_at        TIMESTAMPTZ  NOT NULL DEFAULT now(),
    -- Last line of defence against overdrafts, even if application code had a bug:
    CONSTRAINT chk_account_available_non_negative CHECK (allow_negative OR available_minor >= 0),
    CONSTRAINT chk_account_held_non_negative CHECK (held_minor >= 0)
);

CREATE INDEX idx_account_owner ON account (owner_id);
CREATE INDEX idx_account_type ON account (account_type);

-- A hold reserves money for an in-flight payment (available -> held). One hold per payment.
CREATE TABLE fund_hold (
    id           UUID        PRIMARY KEY,
    account_id   UUID        NOT NULL REFERENCES account (id),
    payment_id   UUID        NOT NULL UNIQUE,
    amount_minor BIGINT      NOT NULL CHECK (amount_minor > 0),
    currency     VARCHAR(3)  NOT NULL,
    status       VARCHAR(16) NOT NULL CHECK (status IN ('ACTIVE', 'RELEASED', 'SETTLED')),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_fund_hold_account ON fund_hold (account_id, created_at DESC);

-- Journal header: one per business event that moves money (payment settlement, deposit, adjustment).
CREATE TABLE journal_transaction (
    id           UUID         PRIMARY KEY,
    payment_id   UUID         UNIQUE,
    journal_type VARCHAR(16)  NOT NULL CHECK (journal_type IN ('PAYMENT', 'DEPOSIT', 'ADJUSTMENT')),
    currency     VARCHAR(3)   NOT NULL,
    description  VARCHAR(200),
    created_by   VARCHAR(64)  NOT NULL DEFAULT 'system',
    created_at   TIMESTAMPTZ  NOT NULL DEFAULT now()
);

-- Ledger lines. Insert-only. DEBIT decreases a customer balance, CREDIT increases it.
CREATE TABLE ledger_entry (
    id           BIGINT      GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    journal_id   UUID        NOT NULL REFERENCES journal_transaction (id),
    account_id   UUID        NOT NULL REFERENCES account (id),
    direction    VARCHAR(6)  NOT NULL CHECK (direction IN ('DEBIT', 'CREDIT')),
    amount_minor BIGINT      NOT NULL CHECK (amount_minor > 0),
    currency     VARCHAR(3)  NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_ledger_entry_account ON ledger_entry (account_id, id DESC);
CREATE INDEX idx_ledger_entry_journal ON ledger_entry (journal_id);

-- -----------------------------------------------------------------------------------------------------
-- Invariant 1: every journal balances (sum of debits = sum of credits) and has at least two lines.
-- A DEFERRED constraint trigger checks it at COMMIT, after all lines of the journal are inserted.
-- -----------------------------------------------------------------------------------------------------
CREATE FUNCTION assert_journal_balanced() RETURNS trigger
    LANGUAGE plpgsql AS
$$
DECLARE
    imbalance BIGINT;
    lines     INT;
BEGIN
    SELECT COALESCE(SUM(CASE WHEN direction = 'DEBIT' THEN amount_minor ELSE -amount_minor END), 0), COUNT(*)
    INTO imbalance, lines
    FROM ledger_entry
    WHERE journal_id = NEW.journal_id;

    IF imbalance <> 0 OR lines < 2 THEN
        RAISE EXCEPTION 'Journal % is unbalanced (imbalance %, lines %)', NEW.journal_id, imbalance, lines
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER trg_ledger_journal_balanced
    AFTER INSERT ON ledger_entry
    DEFERRABLE INITIALLY DEFERRED
    FOR EACH ROW
EXECUTE FUNCTION assert_journal_balanced();

-- -----------------------------------------------------------------------------------------------------
-- Invariant 2: a ledger line's currency matches its journal and its account (no silent FX).
-- -----------------------------------------------------------------------------------------------------
CREATE FUNCTION assert_ledger_currency() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM journal_transaction j WHERE j.id = NEW.journal_id AND j.currency = NEW.currency) THEN
        RAISE EXCEPTION 'Ledger line currency % does not match its journal', NEW.currency
            USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM account a WHERE a.id = NEW.account_id AND a.currency = NEW.currency) THEN
        RAISE EXCEPTION 'Ledger line currency % does not match account %', NEW.currency, NEW.account_id
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END;
$$;

CREATE TRIGGER trg_ledger_currency
    BEFORE INSERT ON ledger_entry
    FOR EACH ROW
EXECUTE FUNCTION assert_ledger_currency();

-- -----------------------------------------------------------------------------------------------------
-- Invariant 3: the ledger is append-only. Corrections are new ADJUSTMENT journals, never edits.
-- -----------------------------------------------------------------------------------------------------
CREATE FUNCTION forbid_ledger_mutation() RETURNS trigger
    LANGUAGE plpgsql AS
$$
BEGIN
    RAISE EXCEPTION 'Ledger records are immutable (% on %)', TG_OP, TG_TABLE_NAME
        USING ERRCODE = 'insufficient_privilege';
END;
$$;

CREATE TRIGGER trg_ledger_entry_immutable
    BEFORE UPDATE OR DELETE ON ledger_entry
    FOR EACH ROW
EXECUTE FUNCTION forbid_ledger_mutation();

CREATE TRIGGER trg_ledger_entry_no_truncate
    BEFORE TRUNCATE ON ledger_entry
    FOR EACH STATEMENT
EXECUTE FUNCTION forbid_ledger_mutation();

CREATE TRIGGER trg_journal_immutable
    BEFORE UPDATE OR DELETE ON journal_transaction
    FOR EACH ROW
EXECUTE FUNCTION forbid_ledger_mutation();

CREATE TRIGGER trg_journal_no_truncate
    BEFORE TRUNCATE ON journal_transaction
    FOR EACH STATEMENT
EXECUTE FUNCTION forbid_ledger_mutation();

-- -----------------------------------------------------------------------------------------------------
-- Card vault (PAN never stored).
-- -----------------------------------------------------------------------------------------------------
CREATE TABLE card_token (
    token        VARCHAR(40) PRIMARY KEY,
    account_id   UUID        NOT NULL REFERENCES account (id),
    owner_id     VARCHAR(64) NOT NULL,
    brand        VARCHAR(16) NOT NULL,
    last4        VARCHAR(4)  NOT NULL,
    expiry_month INT         NOT NULL CHECK (expiry_month BETWEEN 1 AND 12),
    expiry_year  INT         NOT NULL,
    fingerprint  VARCHAR(64) NOT NULL,
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT uq_card_token_account_fingerprint UNIQUE (account_id, fingerprint)
);

CREATE INDEX idx_card_token_owner ON card_token (owner_id);
