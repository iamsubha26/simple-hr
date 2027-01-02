-- Plug-and-Play HRMS & Payroll Database Schema (PostgreSQL 16 — v2.0 Enterprise)
-- Exact DECIMAL/NUMERIC arithmetic only — zero floating point for INR values.
-- 100% isolated inside PAYROLL_ROOT (/Volumes/Subha_NVME/payroll).

CREATE TABLE IF NOT EXISTS employees (
    id              SERIAL PRIMARY KEY,
    employee_code   VARCHAR(32) UNIQUE NOT NULL,
    full_name       VARCHAR(160) NOT NULL,
    department      VARCHAR(100) DEFAULT 'General',
    designation     VARCHAR(100) DEFAULT 'Staff',
    branch          VARCHAR(64) DEFAULT 'Head Office',
    joining_date    DATE,
    leaving_date    DATE,
    status          VARCHAR(20) NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'inactive', 'on_leave', 'hold', 'left')),
    salary_mode     VARCHAR(24) NOT NULL DEFAULT 'ctc_reverse' CHECK (salary_mode IN ('ctc_reverse', 'gross')),
    base_gross      NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    balance_cl      NUMERIC(5,2) NOT NULL DEFAULT 12.00,
    payment_mode    VARCHAR(30) NOT NULL DEFAULT 'bank_transfer' CHECK (payment_mode IN ('bank_transfer', 'upi', 'cash', 'cheque')),
    bank_account    TEXT,
    ifsc_code       VARCHAR(20),
    upi_id          VARCHAR(100),
    pan_enc         TEXT,
    aadhaar_enc     TEXT,
    uan_enc         TEXT,
    esic_ip_enc     TEXT,
    tax_regime      VARCHAR(10) NOT NULL DEFAULT 'new' CHECK (tax_regime IN ('new', 'old')),
    is_pwd          BOOLEAN NOT NULL DEFAULT FALSE,
    is_fixed_term   BOOLEAN NOT NULL DEFAULT FALSE,
    phone           VARCHAR(20),
    notes           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Safe additive columns & constraint expansion for existing v1 databases
ALTER TABLE employees ADD COLUMN IF NOT EXISTS branch VARCHAR(64) DEFAULT 'Head Office';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS leaving_date DATE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS salary_mode VARCHAR(24) DEFAULT 'ctc_reverse';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS base_gross NUMERIC(14,2) DEFAULT 0.00;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS balance_cl NUMERIC(5,2) DEFAULT 12.00;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS pan_enc TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS aadhaar_enc TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS uan_enc TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS esic_ip_enc TEXT;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS tax_regime VARCHAR(10) DEFAULT 'new';
ALTER TABLE employees ADD COLUMN IF NOT EXISTS is_pwd BOOLEAN DEFAULT FALSE;
ALTER TABLE employees ADD COLUMN IF NOT EXISTS is_fixed_term BOOLEAN DEFAULT FALSE;

DO $$
BEGIN
  ALTER TABLE employees DROP CONSTRAINT IF EXISTS employees_status_check;
  ALTER TABLE employees ADD CONSTRAINT employees_status_check
    CHECK (status IN ('active', 'inactive', 'on_leave', 'hold', 'left'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS users (
    id              SERIAL PRIMARY KEY,
    username        VARCHAR(64) UNIQUE NOT NULL,
    display_name    VARCHAR(120) NOT NULL,
    role            VARCHAR(32) NOT NULL CHECK (role IN ('super_admin', 'hr_manager', 'payroll_accountant', 'auditor', 'ess')),
    employee_ref    VARCHAR(64),
    password_hash   TEXT NOT NULL,
    is_active       BOOLEAN NOT NULL DEFAULT TRUE,
    failed_attempts INTEGER NOT NULL DEFAULT 0,
    locked_until    TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS statutory_rules (
    id              SERIAL PRIMARY KEY,
    rule_code       VARCHAR(64) NOT NULL,
    jurisdiction    VARCHAR(32) NOT NULL DEFAULT 'IN',
    effective_from  DATE NOT NULL,
    effective_to    DATE,
    config_json     JSONB NOT NULL,
    notes           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (rule_code, jurisdiction, effective_from)
);

CREATE TABLE IF NOT EXISTS salary_structures (
    id                  SERIAL PRIMARY KEY,
    employee_id         INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    effective_from      DATE NOT NULL DEFAULT CURRENT_DATE,
    monthly_gross       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    basic_pay           NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    hra                 NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    other_allowance     NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    pf_deduction        NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    esi_deduction       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    pt_deduction        NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    tds_deduction       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    is_current          BOOLEAN NOT NULL DEFAULT TRUE,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS attendance_logs (
    id              SERIAL PRIMARY KEY,
    employee_id     INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    work_date       DATE NOT NULL,
    status          VARCHAR(20) NOT NULL CHECK (status IN ('present', 'absent', 'half_day', 'weekly_off', 'holiday', 'leave', 'wfh')),
    check_in_time   TIME,
    check_out_time  TIME,
    late_minutes    INTEGER NOT NULL DEFAULT 0 CHECK (late_minutes >= 0),
    overtime_mins   INTEGER NOT NULL DEFAULT 0 CHECK (overtime_mins >= 0),
    remarks         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (employee_id, work_date)
);

CREATE TABLE IF NOT EXISTS biometric_punches (
    id              SERIAL PRIMARY KEY,
    employee_code   VARCHAR(32) NOT NULL,
    device_id       VARCHAR(32) NOT NULL DEFAULT 'ZK-01',
    punch_ts        TIMESTAMPTZ NOT NULL,
    in_out_mode     SMALLINT NOT NULL DEFAULT 0,
    verify_mode     SMALLINT NOT NULL DEFAULT 1,
    work_code       VARCHAR(16) DEFAULT '0',
    source_file     VARCHAR(255),
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (employee_code, device_id, punch_ts)
);

CREATE TABLE IF NOT EXISTS leave_records (
    id              SERIAL PRIMARY KEY,
    employee_id     INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    leave_type      VARCHAR(16) NOT NULL CHECK (leave_type IN ('CL', 'SL', 'EL', 'LWP', 'LOP', 'COMP_OFF', 'CO', 'OTHER')),
    start_date      DATE NOT NULL,
    end_date        DATE NOT NULL,
    total_days      NUMERIC(5,2) NOT NULL CHECK (total_days > 0),
    approval_status VARCHAR(20) NOT NULL DEFAULT 'approved' CHECK (approval_status IN ('pending', 'approved', 'rejected')),
    reason          TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS late_marks (
    id              SERIAL PRIMARY KEY,
    employee_id     INTEGER NOT NULL REFERENCES employees(id) ON DELETE CASCADE,
    work_date       DATE NOT NULL,
    late_minutes    INTEGER NOT NULL CHECK (late_minutes > 0),
    converted_type  VARCHAR(30) NOT NULL DEFAULT 'warning' CHECK (converted_type IN ('warning', 'half_day_deduction', 'full_day_deduction', 'waived')),
    deduction_amt   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    remarks         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payroll_policies (
    id                      SERIAL PRIMARY KEY,
    policy_key              VARCHAR(64) UNIQUE NOT NULL,
    policy_value            TEXT NOT NULL,
    description             TEXT,
    calibrated_from_excel   BOOLEAN NOT NULL DEFAULT FALSE,
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS payroll_runs (
    id              SERIAL PRIMARY KEY,
    run_month       CHAR(7) UNIQUE NOT NULL, -- YYYY-MM
    status          VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'reviewed', 'verified', 'approved', 'locked', 'paid')),
    total_employees INTEGER NOT NULL DEFAULT 0,
    total_gross     NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    total_deduction NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    total_net_pay   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    variance_vs_xls NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    reviewed_by     VARCHAR(80),
    approved_by     VARCHAR(80),
    locked_by       VARCHAR(80),
    reopen_reason   TEXT,
    notes           TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    locked_at       TIMESTAMPTZ,
    paid_at         TIMESTAMPTZ
);

ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS reviewed_by VARCHAR(80);
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS approved_by VARCHAR(80);
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS locked_by VARCHAR(80);
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS reopen_reason TEXT;
ALTER TABLE payroll_runs ADD COLUMN IF NOT EXISTS paid_at TIMESTAMPTZ;

-- Expand status check constraint on existing DBs cleanly
DO $$
BEGIN
  ALTER TABLE payroll_runs DROP CONSTRAINT IF EXISTS payroll_runs_status_check;
  ALTER TABLE payroll_runs ADD CONSTRAINT payroll_runs_status_check
    CHECK (status IN ('draft', 'reviewed', 'verified', 'approved', 'locked', 'paid'));
EXCEPTION WHEN OTHERS THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS payroll_items (
    id                  SERIAL PRIMARY KEY,
    payroll_run_id      INTEGER NOT NULL REFERENCES payroll_runs(id) ON DELETE CASCADE,
    employee_id         INTEGER NOT NULL REFERENCES employees(id) ON DELETE RESTRICT,
    payable_days        NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    absent_days         NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    leave_days          NUMERIC(5,2) NOT NULL DEFAULT 0.00,
    late_mark_count     INTEGER NOT NULL DEFAULT 0,
    gross_earned        NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    overtime_pay        NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    advance_deduction   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    late_deduction      NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    statutory_deduction NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    tds_deduction       NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    other_adjustment    NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    net_pay             NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    utr_number          VARCHAR(64),
    payment_status      VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (payment_status IN ('pending', 'paid', 'hold')),
    UNIQUE (payroll_run_id, employee_id)
);

ALTER TABLE payroll_items ADD COLUMN IF NOT EXISTS tds_deduction NUMERIC(14,2) DEFAULT 0.00;
ALTER TABLE payroll_items ADD COLUMN IF NOT EXISTS utr_number VARCHAR(64);

CREATE TABLE IF NOT EXISTS arrears_loans (
    id              SERIAL PRIMARY KEY,
    employee_code   VARCHAR(32) NOT NULL,
    entry_type      VARCHAR(20) NOT NULL CHECK (entry_type IN ('arrear', 'loan', 'advance', 'recovery', 'bonus')),
    amount          NUMERIC(14,2) NOT NULL,
    emi_amount      NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    remaining_amt   NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    target_month    CHAR(7),
    status          VARCHAR(20) NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'confirmed', 'applied', 'closed')),
    remarks         TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS fnf_settlements (
    id                  SERIAL PRIMARY KEY,
    employee_code       VARCHAR(32) UNIQUE NOT NULL,
    last_working_day    DATE NOT NULL,
    due_by_date         DATE NOT NULL,
    prorata_salary      NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    leave_encashment    NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    gratuity_amount     NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    bonus_amount        NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    recoveries          NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    net_payable         NUMERIC(14,2) NOT NULL DEFAULT 0.00,
    status              VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'paid')),
    paid_at             TIMESTAMPTZ,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS hrms_state_snapshots (
    id              SERIAL PRIMARY KEY,
    state_key       VARCHAR(64) UNIQUE NOT NULL DEFAULT 'primary',
    payload_json    JSONB NOT NULL,
    updated_by      VARCHAR(80) NOT NULL DEFAULT 'system',
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS excel_imports (
    id              SERIAL PRIMARY KEY,
    filename        VARCHAR(255) NOT NULL,
    file_sha256     CHAR(64),
    months_covered  VARCHAR(120),
    rows_imported   INTEGER NOT NULL DEFAULT 0,
    status          VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'analyzed', 'imported', 'failed')),
    summary_notes   TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS qa_qc_gates (
    id              SERIAL PRIMARY KEY,
    gate_label      VARCHAR(120) NOT NULL,
    score_total     INTEGER NOT NULL CHECK (score_total BETWEEN 0 AND 100),
    score_threshold INTEGER NOT NULL DEFAULT 95,
    status          VARCHAR(20) NOT NULL CHECK (status IN ('PASS', 'REJECT')),
    p0_bugs         INTEGER NOT NULL DEFAULT 0,
    p1_bugs         INTEGER NOT NULL DEFAULT 0,
    internal_leaks  INTEGER NOT NULL DEFAULT 0,
    reviewed_by     VARCHAR(80) NOT NULL DEFAULT 'hrms-general-manager',
    report_notes    TEXT,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
    id              SERIAL PRIMARY KEY,
    actor           VARCHAR(80) NOT NULL DEFAULT 'system',
    actor_role      VARCHAR(32) NOT NULL DEFAULT 'system',
    action          VARCHAR(100) NOT NULL,
    entity_type     VARCHAR(60) NOT NULL,
    entity_id       VARCHAR(64),
    reason          TEXT,
    details_json    JSONB DEFAULT '{}'::jsonb,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS actor_role VARCHAR(32) DEFAULT 'system';
ALTER TABLE audit_logs ADD COLUMN IF NOT EXISTS reason TEXT;

-- IMMUTABLE APPEND-ONLY AUDIT LOG TRIGGER (Blocks UPDATE & DELETE at DB layer)
CREATE OR REPLACE FUNCTION hrms_block_audit_mutation()
RETURNS TRIGGER AS $$
BEGIN
    RAISE EXCEPTION 'audit_logs is immutable and append-only (% blocked)', TG_OP;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_audit_logs_immutable ON audit_logs;
CREATE TRIGGER trg_audit_logs_immutable
BEFORE UPDATE OR DELETE ON audit_logs
FOR EACH ROW EXECUTE FUNCTION hrms_block_audit_mutation();

-- PAYROLL LOCK ENFORCEMENT TRIGGER (Blocks edits to locked/paid payroll_items)
CREATE OR REPLACE FUNCTION hrms_block_locked_payroll_items()
RETURNS TRIGGER AS $$
DECLARE
    run_status VARCHAR(20);
BEGIN
    SELECT status INTO run_status FROM payroll_runs WHERE id = COALESCE(NEW.payroll_run_id, OLD.payroll_run_id);
    IF run_status IN ('locked', 'paid') THEN
        RAISE EXCEPTION 'Cannot % payroll_items for % payroll run', TG_OP, run_status;
    END IF;
    RETURN COALESCE(NEW, OLD);
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_payroll_items_lock ON payroll_items;
CREATE TRIGGER trg_payroll_items_lock
BEFORE INSERT OR UPDATE OR DELETE ON payroll_items
FOR EACH ROW EXECUTE FUNCTION hrms_block_locked_payroll_items();

-- Seed Effective-Dated 2025-2026 Indian Statutory Rules
INSERT INTO statutory_rules (rule_code, jurisdiction, effective_from, effective_to, config_json, notes)
VALUES
    ('EPFO_CEILING', 'IN', '2014-09-01', '2026-09-16', '{"wage_ceiling":15000,"emp_rate":0.12,"eps_rate":0.0833,"eps_cap":1250,"epf_diff_rate":0.0367,"edli_rate":0.005,"edli_cap":75,"admin_rate":0.005,"admin_min":500}'::jsonb, 'Legacy EPFO ₹15,000 wage ceiling'),
    ('EPFO_CEILING', 'IN', '2026-09-17', NULL, '{"wage_ceiling":25000,"emp_rate":0.12,"eps_rate":0.0833,"eps_cap":2083,"epf_diff_rate":0.0367,"edli_rate":0.005,"edli_cap":125,"admin_rate":0.005,"admin_min":500}'::jsonb, 'EPFO Statutory Wage Ceiling Hike S.O. 5109(E) effective 17 Sep 2026'),
    ('ESIC_CEILING', 'IN', '2019-07-01', NULL, '{"wage_ceiling":21000,"pwd_ceiling":25000,"emp_rate":0.0075,"org_rate":0.0325,"round_mode":"ceil","contribution_periods":[[4,9],[10,3]]}'::jsonb, 'ESIC ceiling ₹21,000 / ₹25,000 PwD with 6-month contribution lock'),
    ('WB_PTAX', 'IN-WB', '2018-04-01', NULL, '{"slabs":[{"min":0,"max":10000,"amount":0},{"min":10001,"max":15000,"amount":110},{"min":15001,"max":25000,"amount":130},{"min":25001,"max":40000,"amount":150},{"min":40001,"max":99999999,"amount":200}]}'::jsonb, 'West Bengal Professional Tax Form III slabs'),
    ('IT_ACT_2025_NEW', 'IN', '2026-04-01', NULL, '{"std_deduction":75000,"rebate_limit":1200000,"rebate_max":60000,"cess":0.04,"slabs":[{"upto":400000,"rate":0},{"upto":800000,"rate":0.05},{"upto":1200000,"rate":0.10},{"upto":1600000,"rate":0.15},{"upto":2000000,"rate":0.20},{"upto":2400000,"rate":0.25},{"upto":999999999,"rate":0.30}]}'::jsonb, 'Income-tax Act, 2025 Sec 392(1) New Regime effective 1 Apr 2026'),
    ('LABOUR_CODE_WAGE_FLOOR', 'IN', '2025-11-21', NULL, '{"min_basic_da_ratio":0.50,"fnf_working_days":2,"gratuity_cap":2000000}'::jsonb, 'Four New Labour Codes effective 21 Nov 2025')
ON CONFLICT (rule_code, jurisdiction, effective_from) DO NOTHING;

-- Default policy placeholders
INSERT INTO payroll_policies (policy_key, policy_value, description, calibrated_from_excel)
VALUES
    ('currency', 'INR', 'Payroll currency code', TRUE),
    ('grace_minutes', '10', 'Default late arrival grace period in minutes', TRUE),
    ('lates_per_half_day', '3', 'Number of late marks converting to half-day deduction', TRUE),
    ('salary_basis_days', 'calendar', 'Day-basis for salary proration: calendar / 30 / 26', TRUE),
    ('rounding_mode', 'nearest_rupee', 'Net salary rounding rule', TRUE),
    ('qa_qc_min_score', '95', 'Minimum QA & QC score required by HRMS General Manager before build ships', TRUE)
ON CONFLICT (policy_key) DO NOTHING;

CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance_logs(work_date);
CREATE INDEX IF NOT EXISTS idx_attendance_emp ON attendance_logs(employee_id);
CREATE INDEX IF NOT EXISTS idx_biometric_emp_ts ON biometric_punches(employee_code, punch_ts);
CREATE INDEX IF NOT EXISTS idx_leave_emp ON leave_records(employee_id);
CREATE INDEX IF NOT EXISTS idx_late_emp ON late_marks(employee_id);
CREATE INDEX IF NOT EXISTS idx_payroll_items_run ON payroll_items(payroll_run_id);
CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_statutory_eff ON statutory_rules(rule_code, effective_from DESC);
