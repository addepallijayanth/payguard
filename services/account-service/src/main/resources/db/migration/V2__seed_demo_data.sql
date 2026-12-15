-- =====================================================================================================
-- Demo data (deterministic ids and account numbers, documented in docs/contracts.md section 5).
-- Opening balances are real DEPOSIT journals from the SYSTEM funding accounts, so the ledger sums to zero
-- from the very first migration and the reconciliation job reports "balanced" on a fresh install.
--
-- The UUID is the internal key; the account number is what people see. Their last digits match:
--   PG-000-NN-IN   customer INR   a1000000-0000-4000-8000-0000000000NN
--   PG-000-NN-US   customer USD   a1000000-0000-4000-8000-0000000001NN
--   PGM-000-NN-IN  merchant INR   b1000000-0000-4000-8000-0000000000NN
--   PGM-000-NN-US  merchant USD   b1000000-0000-4000-8000-0000000001NN
-- Customers 01-05 are the main demo customers; 06-35 are the customers the traffic simulator drives.
-- owner_id is the Keycloak username, which Keycloak always stores in lower case.
-- =====================================================================================================

-- Bank-side funding accounts (allowed to go negative: they mirror money deposited into customer accounts).
INSERT INTO account (id, account_number, owner_id, owner_name, account_type, currency, allow_negative, created_at) VALUES
    ('f0000000-0000-4000-8000-000000000001', 'PGS-000-01-IN', 'system', 'PayGuard Funding (INR)', 'SYSTEM', 'INR', TRUE, now() - interval '400 days'),
    ('f0000000-0000-4000-8000-000000000002', 'PGS-000-01-US', 'system', 'PayGuard Funding (USD)', 'SYSTEM', 'USD', TRUE, now() - interval '400 days');

-- Customers with their opening balances in major units (rupees, dollars). usd_major NULL = INR account only.
CREATE TEMP TABLE seed_customer (
    nn        INT          PRIMARY KEY,
    owner_id  VARCHAR(64)  NOT NULL,
    full_name VARCHAR(128) NOT NULL,
    email     VARCHAR(254) NOT NULL,
    inr_major BIGINT       NOT NULL,
    usd_major BIGINT
) ON COMMIT DROP;

INSERT INTO seed_customer VALUES
    -- Main demo customers
    (1,  'sanidhya-s',  'Sanidhya Sharma',     'sanidhya.sharma@payguard.com',     1050000, 12000),
    (2,  'ajit-m',      'Ajit Mane',           'ajit.mane@payguard.com',            790000, 15000),
    (3,  'jyesta-v',    'Jyesta Vardhan',      'jyesta.vardhan@payguard.com',       700000, 18000),
    (4,  'aakash-d',    'Aakash Das',          'aakash.das@payguard.com',           500000, 25000),
    (5,  'parth-n',     'Parth Negi',          'parth.negi@payguard.com',           400000,  3000),
    -- Simulator customers
    (6,  'rohan-k',     'Rohan Kulkarni',      'rohan.kulkarni@payguard.com',       185000,  4500),
    (7,  'ananya-i',    'Ananya Iyer',         'ananya.iyer@payguard.com',          240000,  NULL),
    (8,  'vikram-s',    'Vikram Singh',        'vikram.singh@payguard.com',          95000,  NULL),
    (9,  'meera-n',     'Meera Nair',          'meera.nair@payguard.com',           130000,  NULL),
    (10, 'karthik-s',   'Karthik Subramanian', 'karthik.subramanian@payguard.com',  275000,  6000),
    (11, 'sneha-p',     'Sneha Patil',         'sneha.patil@payguard.com',           68000,  NULL),
    (12, 'aditya-v',    'Aditya Verma',        'aditya.verma@payguard.com',         155000,  NULL),
    (13, 'kavya-h',     'Kavya Hegde',         'kavya.hegde@payguard.com',           82000,  NULL),
    (14, 'rahul-g',     'Rahul Gupta',         'rahul.gupta@payguard.com',          210000,  NULL),
    (15, 'pooja-j',     'Pooja Joshi',         'pooja.joshi@payguard.com',           74500,  NULL),
    (16, 'siddharth-r', 'Siddharth Rao',       'siddharth.rao@payguard.com',        310000,  8000),
    (17, 'nikita-a',    'Nikita Agarwal',      'nikita.agarwal@payguard.com',       118000,  NULL),
    (18, 'manish-t',    'Manish Tiwari',       'manish.tiwari@payguard.com',         56000,  NULL),
    (19, 'divya-p',     'Divya Pillai',        'divya.pillai@payguard.com',         146000,  NULL),
    (20, 'harsh-m',     'Harsh Malhotra',      'harsh.malhotra@payguard.com',       225000,  3500),
    (21, 'ishita-b',    'Ishita Banerjee',     'ishita.banerjee@payguard.com',       99000,  NULL),
    (22, 'kunal-c',     'Kunal Chatterjee',    'kunal.chatterjee@payguard.com',     162000,  NULL),
    (23, 'lakshmi-n',   'Lakshmi Narayanan',   'lakshmi.narayanan@payguard.com',     88000,  NULL),
    (24, 'mohit-s',     'Mohit Saxena',        'mohit.saxena@payguard.com',         105000,  NULL),
    (25, 'neha-k',      'Neha Kapoor',         'neha.kapoor@payguard.com',          260000,  5200),
    (26, 'omkar-d',     'Omkar Deshpande',     'omkar.deshpande@payguard.com',       71000,  NULL),
    (27, 'ritu-b',      'Ritu Bhatia',         'ritu.bhatia@payguard.com',          138000,  NULL),
    (28, 'suresh-b',    'Suresh Babu',         'suresh.babu@payguard.com',           64000,  NULL),
    (29, 'tanvi-s',     'Tanvi Shah',          'tanvi.shah@payguard.com',           192000,  NULL),
    (30, 'varun-c',     'Varun Chopra',        'varun.chopra@payguard.com',         295000,  7500),
    (31, 'yamini-k',    'Yamini Krishnan',     'yamini.krishnan@payguard.com',      112000,  NULL),
    (32, 'gaurav-m',    'Gaurav Mishra',       'gaurav.mishra@payguard.com',         79000,  NULL),
    (33, 'shreya-g',    'Shreya Ghosh',        'shreya.ghosh@payguard.com',         124000,  NULL),
    (34, 'abhishek-y',  'Abhishek Yadav',      'abhishek.yadav@payguard.com',        58000,  NULL),
    (35, 'bhavana-r',   'Bhavana Rao',         'bhavana.rao@payguard.com',          170000,  NULL);

-- INR accounts are opened before USD ones, so "my accounts" always lists INR first.
INSERT INTO account (id, account_number, owner_id, owner_name, email, account_type, currency, created_at)
SELECT ('a1000000-0000-4000-8000-' || lpad(nn::text, 12, '0'))::uuid,
       'PG-000-' || lpad(nn::text, 2, '0') || '-IN',
       owner_id, full_name, email, 'CUSTOMER', 'INR', now() - interval '180 days'
FROM seed_customer
UNION ALL
SELECT ('a1000000-0000-4000-8000-' || lpad((100 + nn)::text, 12, '0'))::uuid,
       'PG-000-' || lpad(nn::text, 2, '0') || '-US',
       owner_id, full_name, email, 'CUSTOMER', 'USD', now() - interval '90 days'
FROM seed_customer
WHERE usd_major IS NOT NULL;

-- Merchants (no logins; they only receive money and start at zero). ISO 18245 merchant category codes drive
-- merchant risk in the fraud model. Brand names are illustrative demo data only.
CREATE TEMP TABLE seed_merchant (
    nn       INT          PRIMARY KEY,
    owner_id VARCHAR(64)  NOT NULL,
    name     VARCHAR(128) NOT NULL,
    email    VARCHAR(254) NOT NULL,
    mcc      VARCHAR(4)   NOT NULL,
    has_usd  BOOLEAN      NOT NULL
) ON COMMIT DROP;

INSERT INTO seed_merchant VALUES
    (1,  'swiggy-i',    'Swiggy Instamart', 'swiggy.instamart@payguard.com', '5411', FALSE),
    (2,  'zomato',      'Zomato',           'zomato@payguard.com',           '5814', FALSE),
    (3,  'tata-p',      'Tata Power',       'tata.power@payguard.com',       '4900', FALSE),
    (4,  'jiohotstar',  'JioHotstar',       'jiohotstar@payguard.com',       '4899', FALSE),
    (5,  'reliance-d',  'Reliance Digital', 'reliance.digital@payguard.com', '5732', FALSE),
    (6,  'indigo-a',    'IndiGo Airlines',  'indigo.airlines@payguard.com',  '4511', FALSE),
    (7,  'malabar-d',   'Malabar Diamonds', 'malabar.diamonds@payguard.com', '5944', FALSE),
    (8,  'google-p',    'Google Play',      'google.play@payguard.com',      '5815', FALSE),
    (9,  'deltin-c',    'Deltin Casino',    'deltin.casino@payguard.com',    '7995', FALSE),
    (10, 'coindcx',     'CoinDCX',          'coindcx@payguard.com',          '6051', FALSE),
    (11, 'microsoft-s', 'Microsoft Store',  'microsoft.store@payguard.com',  '5734', TRUE),
    (12, 'myntra',      'Myntra',           'myntra@payguard.com',           '5691', FALSE),
    (13, 'sephora',     'Sephora',          'sephora@payguard.com',          '5977', TRUE),
    (14, 'tira-b',      'Tira Beauty',      'tira.beauty@payguard.com',      '5977', FALSE),
    (15, 'airbnb',      'Airbnb',           'airbnb@payguard.com',           '7011', TRUE);

INSERT INTO account (id, account_number, owner_id, owner_name, email, account_type, currency, merchant_category, created_at)
SELECT ('b1000000-0000-4000-8000-' || lpad(nn::text, 12, '0'))::uuid,
       'PGM-000-' || lpad(nn::text, 2, '0') || '-IN',
       owner_id, name, email, 'MERCHANT', 'INR', mcc, now() - interval '365 days'
FROM seed_merchant
UNION ALL
SELECT ('b1000000-0000-4000-8000-' || lpad((100 + nn)::text, 12, '0'))::uuid,
       'PGM-000-' || lpad(nn::text, 2, '0') || '-US',
       owner_id, name, email, 'MERCHANT', 'USD', mcc, now() - interval '300 days'
FROM seed_merchant
WHERE has_usd;

-- Opening balances (minor units: paise and cents).
CREATE TEMP TABLE seed_opening (
    account_id      UUID       PRIMARY KEY,
    amount_minor    BIGINT     NOT NULL,
    currency        VARCHAR(3) NOT NULL,
    funding_account UUID       NOT NULL
) ON COMMIT DROP;

INSERT INTO seed_opening
SELECT ('a1000000-0000-4000-8000-' || lpad(nn::text, 12, '0'))::uuid,
       inr_major * 100,
       'INR',
       'f0000000-0000-4000-8000-000000000001'::uuid
FROM seed_customer
UNION ALL
SELECT ('a1000000-0000-4000-8000-' || lpad((100 + nn)::text, 12, '0'))::uuid,
       usd_major * 100,
       'USD',
       'f0000000-0000-4000-8000-000000000002'::uuid
FROM seed_customer
WHERE usd_major IS NOT NULL;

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
