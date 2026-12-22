import { describe, expect, it } from 'vitest';
import { project } from '../../src/domain/project.ts';
import type { Anomaly, CardEvent } from '../../src/domain/types.ts';

const auth = (amountCents: number): CardEvent => ({ type: 'authorization', amountCents });
const reversal = (amountCents: number): CardEvent => ({ type: 'reversal', amountCents });
const refund = (amountCents: number): CardEvent => ({ type: 'refund', amountCents });
const partialCapture = (amountCents: number): CardEvent => ({
  type: 'capture',
  amountCents,
  final: false,
});
const finalCapture = (amountCents: number): CardEvent => ({
  type: 'capture',
  amountCents,
  final: true,
});

type Case = [name: string, events: CardEvent[], holdCents: number, postedCents: number];
type AnomalyCase = [...Case, anomalies: Anomaly[]];

describe('project', () => {
  it('AC1: hotel case, authorization then final capture', () => {
    expect(project([auth(30000), finalCapture(24000)])).toEqual({
      holdCents: 0,
      postedCents: 24000,
      anomalies: [],
    });
  });

  it('AC1: hotel case, capture arrives before the authorization', () => {
    expect(project([finalCapture(24000), auth(30000)])).toEqual({
      holdCents: 0,
      postedCents: 24000,
      anomalies: [],
    });
  });

  it('AC1: hotel capture alone is posted and flagged MISSING_AUTHORIZATION', () => {
    expect(project([finalCapture(24000)])).toEqual({
      holdCents: 0,
      postedCents: 24000,
      anomalies: ['MISSING_AUTHORIZATION'],
    });
  });

  it.each<Case>([
    ['no events', [], 0, 0],
    ['authorization', [auth(30000)], 30000, 0],
    ['non-final capture keeps the rest held', [auth(30000), partialCapture(10000)], 20000, 10000],
    [
      'final capture after a partial one releases the hold',
      [auth(30000), partialCapture(10000), finalCapture(5000)],
      0,
      15000,
    ],
    ['partial reversal', [auth(30000), reversal(10000)], 20000, 0],
    ['full reversal', [auth(30000), reversal(30000)], 0, 0],
    ['partial refund', [auth(30000), finalCapture(24000), refund(4000)], 0, 20000],
    ['two authorizations', [auth(10000), auth(5000)], 15000, 0],
  ])('AC2: position without anomalies: %s', (_name, events, holdCents, postedCents) => {
    expect(project(events)).toEqual({ holdCents, postedCents, anomalies: [] });
  });

  it.each<AnomalyCase>([
    ['non-final capture alone', [partialCapture(5000)], 0, 5000, ['MISSING_AUTHORIZATION']],
    [
      'capture above the authorization',
      [auth(10000), finalCapture(12000)],
      0,
      12000,
      ['OVER_CAPTURE'],
    ],
    [
      'capture above what a reversal left',
      [auth(30000), reversal(10000), finalCapture(25000)],
      0,
      25000,
      ['OVER_CAPTURE'],
    ],
    ['reversal alone', [reversal(5000)], 0, 0, ['MISSING_AUTHORIZATION', 'OVER_REVERSAL']],
    [
      // Nothing was captured, so a negative remainder must not read as over-capture.
      'reversal above the authorization',
      [auth(10000), reversal(15000)],
      0,
      0,
      ['OVER_REVERSAL'],
    ],
    [
      'reversal above the authorization, plus a capture',
      [auth(10000), reversal(15000), partialCapture(1000)],
      0,
      1000,
      ['OVER_CAPTURE', 'OVER_REVERSAL'],
    ],
    [
      'refund above the capture',
      [auth(10000), finalCapture(10000), refund(12000)],
      0,
      0,
      ['OVER_REFUND'],
    ],
    ['refund alone', [refund(5000)], 0, 0, ['MISSING_AUTHORIZATION', 'OVER_REFUND']],
  ])(
    'AC3: anomaly flagged without blocking: %s',
    (_name, events, holdCents, postedCents, anomalies) => {
      expect(project(events)).toEqual({ holdCents, postedCents, anomalies });
    },
  );

  it.each<Case>([
    [
      'captured = authorized - reversed',
      [auth(30000), reversal(10000), partialCapture(20000)],
      0,
      20000,
    ],
    ['reversed = authorized', [auth(10000), reversal(10000)], 0, 0],
    ['refunded = captured', [auth(10000), finalCapture(10000), refund(10000)], 0, 0],
  ])('AC4: equality is not an anomaly: %s', (_name, events, holdCents, postedCents) => {
    expect(project(events)).toEqual({ holdCents, postedCents, anomalies: [] });
  });

  it('AC6: accepts a sum of exactly MAX_SAFE_INTEGER', () => {
    expect(project([auth(Number.MAX_SAFE_INTEGER - 1), auth(1)])).toEqual({
      holdCents: 9007199254740991,
      postedCents: 0,
      anomalies: [],
    });
  });

  it.each([
    ['authorization', auth],
    ['non-final capture', partialCapture],
    ['final capture', finalCapture],
    ['reversal', reversal],
    ['refund', refund],
  ])('AC6: throws RangeError in both orders when the %s sum is unsafe', (_name, event) => {
    const events = [event(Number.MAX_SAFE_INTEGER), event(1)];
    expect(() => project(events)).toThrow(RangeError);
    expect(() => project(events.toReversed())).toThrow(RangeError);
  });
});
