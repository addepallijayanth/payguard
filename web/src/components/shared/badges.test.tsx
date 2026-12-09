import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CaseStatusBadge, DecisionBadge, PriorityBadge, RiskBadge, StatusBadge } from './badges';

function badgeOf(text: string | RegExp): HTMLElement {
  const el = screen.getByText(text).closest<HTMLElement>('[data-slot="badge"]');
  if (!el) throw new Error(`No badge contains ${String(text)}`);
  return el;
}

describe('StatusBadge', () => {
  it.each([
    ['PENDING', 'Initiated', 'info'],
    ['FUNDS_RESERVED', 'Funds reserved', 'info'],
    ['IN_REVIEW', 'In review', 'warning'],
    ['APPROVED', 'Approved', 'primary'],
    ['COMPLETED', 'Completed', 'success'],
    ['DECLINED', 'Declined', 'danger'],
    ['FAILED', 'Failed', 'danger'],
  ])('renders %s as "%s" with the %s tone', (status, label, tone) => {
    render(<StatusBadge status={status} />);
    const badge = badgeOf(label);
    expect(badge).toHaveAttribute('data-tone', tone);
    expect(badge).toHaveAttribute('data-status', status);
  });

  it('explains the status in the tooltip title', () => {
    render(<StatusBadge status="IN_REVIEW" />);
    expect(badgeOf('In review')).toHaveAttribute('title', expect.stringContaining('analyst'));
  });

  it('falls back to the raw value for unknown statuses', () => {
    render(<StatusBadge status="SOMETHING_NEW" />);
    expect(badgeOf('SOMETHING_NEW')).toHaveAttribute('data-tone', 'neutral');
  });
});

describe('RiskBadge', () => {
  it('is low (emerald) below the review threshold', () => {
    render(<RiskBadge score={0.0412} />);
    const badge = screen.getByLabelText('Risk score 0.04, low');
    expect(badge).toHaveAttribute('data-band', 'low');
    expect(badge).toHaveAttribute('data-tone', 'success');
  });

  it('is elevated (amber) from review up to decline', () => {
    render(<RiskBadge score={0.3} />);
    expect(screen.getByLabelText('Risk score 0.30, elevated')).toHaveAttribute('data-tone', 'warning');
  });

  it('is high (rose) at or above the decline threshold', () => {
    render(<RiskBadge score={0.8} />);
    expect(screen.getByLabelText('Risk score 0.80, high')).toHaveAttribute('data-tone', 'danger');
  });

  it('uses live model thresholds when provided', () => {
    render(<RiskBadge score={0.5} thresholds={{ review: 0.2, decline: 0.45 }} />);
    expect(screen.getByLabelText('Risk score 0.50, high')).toHaveAttribute('data-band', 'high');
  });

  it('hides the band label in compact mode but keeps the accessible name', () => {
    render(<RiskBadge score={0.71} compact />);
    const badge = screen.getByLabelText('Risk score 0.71, elevated');
    expect(badge).toHaveTextContent('0.71');
    expect(badge).not.toHaveTextContent('Elevated');
  });

  it('shows "Not scored" when there is no score', () => {
    render(<RiskBadge score={null} />);
    expect(badgeOf('Not scored')).toHaveAttribute('data-band', 'unknown');
  });
});

describe('DecisionBadge, PriorityBadge and CaseStatusBadge', () => {
  it('colours fraud decisions semantically', () => {
    render(
      <>
        <DecisionBadge decision="APPROVE" />
        <DecisionBadge decision="REVIEW" />
        <DecisionBadge decision="DECLINE" />
        <DecisionBadge decision={null} />
      </>,
    );
    expect(badgeOf('Approve')).toHaveAttribute('data-tone', 'success');
    expect(badgeOf('Review')).toHaveAttribute('data-tone', 'warning');
    expect(badgeOf('Decline')).toHaveAttribute('data-tone', 'danger');
    expect(badgeOf('Pending')).toHaveAttribute('data-tone', 'neutral');
  });

  it('makes critical priority stand out', () => {
    render(<PriorityBadge priority="CRITICAL" />);
    expect(badgeOf('Critical')).toHaveAttribute('data-tone', 'solidDanger');
  });

  it('shows the resolution of resolved cases', () => {
    render(<CaseStatusBadge status="RESOLVED" resolution="DECLINED" />);
    const badge = badgeOf('Declined');
    expect(badge).toHaveAttribute('data-resolution', 'DECLINED');
    expect(badge).toHaveAttribute('data-tone', 'danger');
  });
});
