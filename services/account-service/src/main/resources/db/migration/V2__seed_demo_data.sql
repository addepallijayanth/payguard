-- =====================================================================================================
-- Demo data (deterministic ids, documented in docs/contracts.md section 5).
-- Opening balances are real DEPOSIT journals from the SYSTEM funding accounts, so the ledger sums to zero
-- from the very first migration and the reconciliation job reports "balanced" on a fresh install.
-- =====================================================================================================

-- Bank-side funding accounts (allowed to go negative: they mirror money deposited into customer accounts).
INSERT INTO account (id, owner_id, owner_name, account_type, currency, allow_negative) VALUES
    ('f0000000-0000-4000-8000-000000000001', 'system', 'PayGuard Funding (INR)', 'SYSTEM', 'INR', TRUE),
    ('f0000000-0000-4000-8000-000000000002', 'system', 'PayGuard Funding (USD)', 'SYSTEM', 'USD', TRUE);

-- Demo customers (Keycloak users alice, bob, carol).
INSERT INTO account (id, owner_id, owner_name, account_type, currency) VALUES
    ('a1000000-0000-4000-8000-000000000001', 'alice', 'Alice Sharma', 'CUSTOMER', 'INR'),
    ('a1000000-0000-4000-8000-000000000101', 'alice', 'Alice Sharma', 'CUSTOMER', 'USD'),
    ('a1000000-0000-4000-8000-000000000002', 'bob',   'Bob Mehta',    'CUSTOMER', 'INR'),
    ('a1000000-0000-4000-8000-000000000003', 'carol', 'Carol Iyer',   'CUSTOMER', 'INR');

-- Simulator customers cust01 .. cust20.
INSERT INTO account (id, owner_id, owner_name, account_type, currency)
SELECT ('a2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
       'cust' || lpad(g::text, 2, '0'),
       'Customer ' || lpad(g::text, 2, '0'),
       'CUSTOMER',
       'INR'
FROM generate_series(1, 20) AS g;

-- Merchants with ISO 18245 merchant category codes (MCC drives merchant risk in the fraud model).
INSERT INTO account (id, owner_id, owner_name, account_type, currency, merchant_category) VALUES
    ('b1000000-0000-4000-8000-000000000001', 'merchant-freshmart',   'Fresh Mart Grocery',     'MERCHANT', 'INR', '5411'),
    ('b1000000-0000-4000-8000-000000000002', 'merchant-chai',        'Café Chai Point',        'MERCHANT', 'INR', '5814'),
    ('b1000000-0000-4000-8000-000000000003', 'merchant-utilities',   'City Power & Utilities', 'MERCHANT', 'INR', '4900'),
    ('b1000000-0000-4000-8000-000000000004', 'merchant-streamflix',  'StreamFlix Media',       'MERCHANT', 'INR', '4899'),
    ('b1000000-0000-4000-8000-000000000005', 'merchant-electronics', 'Metro Electronics',      'MERCHANT', 'INR', '5732'),
    ('b1000000-0000-4000-8000-000000000006', 'merchant-skywings',    'SkyWings Airlines',      'MERCHANT', 'INR', '4511'),
    ('b1000000-0000-4000-8000-000000000007', 'merchant-jewels',      'Royal Jewels',           'MERCHANT', 'INR', '5944'),
    ('b1000000-0000-4000-8000-000000000008', 'merchant-giftcards',   'GiftCard Hub',           'MERCHANT', 'INR', '5815'),
    ('b1000000-0000-4000-8000-000000000009', 'merchant-quickbet',    'QuickBet Gaming',        'MERCHANT', 'INR', '7995'),
    ('b1000000-0000-4000-8000-000000000010', 'merchant-coinx',       'CoinXchange Crypto',     'MERCHANT', 'INR', '6051'),
    ('b1000000-0000-4000-8000-000000000011', 'merchant-globalsaas',  'Global SaaS Inc',        'MERCHANT', 'USD', '5734');

-- Opening balances (minor units).
CREATE TEMP TABLE seed_opening (
    account_id      UUID       PRIMARY KEY,
    amount_minor    BIGINT     NOT NULL,
    currency        VARCHAR(3) NOT NULL,
    funding_account UUID       NOT NULL
) ON COMMIT DROP;

INSERT INTO seed_opening VALUES
    ('a1000000-0000-4000-8000-000000000001', 25000000, 'INR', 'f0000000-0000-4000-8000-000000000001'),
    ('a1000000-0000-4000-8000-000000000101',   500000, 'USD', 'f0000000-0000-4000-8000-000000000002'),
    ('a1000000-0000-4000-8000-000000000002', 10000000, 'INR', 'f0000000-0000-4000-8000-000000000001'),
    ('a1000000-0000-4000-8000-000000000003',  5000000, 'INR', 'f0000000-0000-4000-8000-000000000001');

INSERT INTO seed_opening
SELECT ('a2000000-0000-4000-8000-' || lpad(g::text, 12, '0'))::uuid,
       ((20000 + g * 7500) * 100)::bigint,
       'INR',
       'f0000000-0000-4000-8000-000000000001'::uuid
FROM generate_series(1, 20) AS g;

-- One DEPOSIT journal per account (deterministic journal id derived from the account id).
INSERT INTO journal_transaction (id, journal_type, currency, description, created_by)
SELECT md5(account_id::text || ':opening')::uuid, 'DEPOSIT', currency, 'Opening balance', 'seed'
FROM seed_opening;

-- Balanced lines: DEBIT the funding account, CREDIT the customer.
INSERT INTO ledger_entry (journal_id, account_id, direction, amount_minor, currency)
SELECT md5(account_id::text || ':opening')::uuid, funding_account, 'DEBIT', amount_minor, currency
FROM seed_opening
UNION ALL
SELECT md5(account_id::text || ':opening')::uuid, account_id, 'CREDIT', amount_minor, currency
FROM seed_opening;

-- Materialised balances must agree with the ledger (verified continuously by the reconciliation job).
UPDATE account a
SET available_minor = s.amount_minor
FROM seed_opening s
WHERE a.id = s.account_id;

UPDATE account a
SET available_minor = -t.total
FROM (SELECT funding_account, SUM(amount_minor) AS total FROM seed_opening GROUP BY funding_account) t
WHERE a.id = t.funding_account;
