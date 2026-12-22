import { describe, expect, it } from 'vitest';
import type { NetworkEvent } from '../../src/ledger/events.ts';
import { hashPayload } from '../../src/ledger/payload-hash.ts';

const CAPTURE = {
  eventId: 'evt-1',
  type: 'capture',
  networkTransactionId: 'ntx-1',
  companyId: '3b241101-e2bb-4255-8caf-4136c566a962',
  amountCents: 24000,
  currency: 'USD',
  final: true,
  occurredAt: '2026-12-22T10:00:00.000Z',
} as const satisfies NetworkEvent;

describe('hashPayload', () => {
  it('AC2: is a SHA-256 hex digest that ignores property order', () => {
    const reordered = Object.fromEntries(Object.entries(CAPTURE).reverse()) as NetworkEvent;

    expect(hashPayload(CAPTURE)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashPayload(reordered)).toBe(hashPayload(CAPTURE));
  });

  const { final: _final, ...withoutFinal } = CAPTURE;
  const changes: Array<[string, NetworkEvent]> = [
    ['event_id', { ...CAPTURE, eventId: 'evt-2' }],
    ['type', { ...withoutFinal, type: 'refund' }],
    ['network_transaction_id', { ...CAPTURE, networkTransactionId: 'ntx-2' }],
    ['company_id', { ...CAPTURE, companyId: '3b241101-e2bb-4255-8caf-4136c566a963' }],
    ['amount_cents', { ...CAPTURE, amountCents: 24001 }],
    ['final', { ...CAPTURE, final: false }],
    ['occurred_at', { ...CAPTURE, occurredAt: '2026-12-22T10:00:00.001Z' }],
  ];

  it.each(changes)('AC3: changes when only %s changes', (_, changed) => {
    expect(hashPayload(changed)).not.toBe(hashPayload(CAPTURE));
  });

  it('AC3: field boundaries matter, so text cannot move between two fields unnoticed', () => {
    const a = { ...CAPTURE, eventId: 'a","b', networkTransactionId: 'c' };
    const b = { ...CAPTURE, eventId: 'a', networkTransactionId: 'b","c' };
    expect(hashPayload(a)).not.toBe(hashPayload(b));
  });
});
