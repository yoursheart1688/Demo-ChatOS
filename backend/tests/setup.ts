// Tests intentionally use the local staff token for legacy route integration coverage.
// This file is loaded by Vitest only; it does not affect dev or production processes.
process.env.NODE_ENV = 'test';
process.env.CHATOS_DEV_BYPASS = '1';
process.env.STAFF_TOKEN ||= 'demo-staff';
