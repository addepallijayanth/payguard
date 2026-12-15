import { describe, expect, it } from 'vitest';
import { accountRef } from './format';
import { isAccountNumber, isUuid, normalizeAccountNumber } from './utils';

describe('account numbers', () => {
  it.each(['PG-000-01-IN', 'pg-000-02-in', ' PGM-000-15-US ', 'PGS-000-01-IN'])('accepts %j', (value) => {
    expect(isAccountNumber(value)).toBe(true);
  });

  it.each(['', 'PG-0001-IN', 'PX-000-01-IN', 'PG-000-01-IND', 'PG-000-01', 'a1000000-0000-4000-8000-000000000001'])(
    'rejects %j',
    (value) => {
      expect(isAccountNumber(value)).toBe(false);
    },
  );

  it('normalises case and surrounding spaces', () => {
    expect(normalizeAccountNumber('  pgm-000-07-in ')).toBe('PGM-000-07-IN');
  });

  it('keeps account IDs and account numbers apart', () => {
    expect(isUuid('a1000000-0000-4000-8000-000000000001')).toBe(true);
    expect(isUuid('PG-000-01-IN')).toBe(false);
  });

  it('shows the account number, else a masked account ID', () => {
    const id = 'a1000000-0000-4000-8000-000000000001';
    expect(accountRef({ id, accountNumber: 'PG-000-01-IN' })).toBe('PG-000-01-IN');
    expect(accountRef({ id, accountNumber: '' })).toBe('•••• 0001');
    expect(accountRef(null)).toBe('—');
  });
});
