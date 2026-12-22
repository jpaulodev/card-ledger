import { randomUUID } from 'node:crypto';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ApiError, createApi, NoAnswerError } from '../../scripts/chaos/api.ts';
import type { WorkloadEvent } from '../../scripts/chaos/workload.ts';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import type { ServerDeps } from '../../src/http/server.ts';
import { truncateLedger } from '../support/database.ts';
import { buildLedgerApp } from '../support/ledger-app.ts';
import { startStub } from '../support/stub-server.ts';

const pool = createPool(loadConfig().DATABASE_URL);
const cleanups: (() => Promise<unknown>)[] = [];

beforeEach(() => truncateLedger(pool));

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

afterAll(() => pool.end());

async function ledgerApi(overrides: Partial<ServerDeps> = {}) {
  const app = buildLedgerApp(pool, overrides);
  cleanups.push(() => app.close());
  return createApi(await app.listen({ port: 0, host: '127.0.0.1' }), 5_000);
}

async function stubApi(status: number, body: unknown) {
  const { url, seen, close } = await startStub(
    status,
    typeof body === 'string' ? body : JSON.stringify(body),
  );
  cleanups.push(close);
  return { api: createApi(url, 5_000), seen };
}

const company = { name: 'Chaos company 1', initialFundingCents: 100_000 };

const authorization: WorkloadEvent = {
  eventId: 'evt-1',
  networkTransactionId: 'ntx-1',
  companyIndex: 0,
  type: 'authorization',
  amountCents: 30_000,
  occurredAt: '2026-12-22T10:00:00.000Z',
};

const partialCapture: WorkloadEvent = {
  ...authorization,
  eventId: 'evt-2',
  type: 'capture',
  amountCents: 10_000,
  final: false,
};

const passed = { ok: true, checked: 1, violations: [] };
const zeroSumFailure = { company_id: randomUUID(), balance_sum_cents: 5 };

function invariants(ok: boolean, zeroSum: object) {
  return {
    ok,
    checks: {
      ledger_equals_projection: passed,
      pending_matches_open_holds: passed,
      zero_sum: zeroSum,
    },
  };
}

describe('chaos API client: against the ledger', () => {
  it('AC3: creates a company, sends events and reads balances and invariants', async () => {
    const api = await ledgerApi();

    await api.checkHealth();
    const companyId = await api.createCompany(company);
    expect(await api.sendEvent(authorization, companyId)).toBe('applied');
    expect(await api.sendEvent(authorization, companyId)).toBe('duplicate');
    // `final: false` must reach the server: its default would release the rest of the hold.
    expect(await api.sendEvent(partialCapture, companyId)).toBe('applied');

    expect(await api.readBalance(companyId)).toEqual({
      availableCents: 70_000,
      pendingCents: 20_000,
      postedCents: 10_000,
    });
    expect(await api.readInvariants()).toEqual({
      ledger_equals_projection: passed,
      pending_matches_open_holds: passed,
      zero_sum: passed,
    });
  });

  it('AC6: names the status and error code of an unexpected answer', async () => {
    const api = await ledgerApi();
    const companyId = await api.createCompany(company);
    await api.sendEvent(authorization, companyId);

    await expect(api.sendEvent({ ...authorization, amountCents: 1 }, companyId)).rejects.toThrow(
      new ApiError('POST /events answered 409 (event_conflict)'),
    );
  });

  it('AC6: a failed request is not repeated', async () => {
    let calls = 0;
    const api = await ledgerApi({
      ingestEvent: async () => {
        calls += 1;
        throw new Error('boom');
      },
    });

    await expect(api.sendEvent(authorization, randomUUID())).rejects.toThrow(
      new ApiError('POST /events answered 500 (internal_error)'),
    );
    expect(calls).toBe(1);
  });
});

describe('chaos API client: against anything else', () => {
  it.each([
    ['another program', 200, { status: 'ok', uptime_s: 12 }],
    ['one more field', 200, { status: 'ok', database: 'up', extra: 1 }],
    ['a page that is not JSON', 200, '<html></html>'],
    ['a ledger without its database', 503, { status: 'degraded', database: 'down' }],
    ['a redirect', 302, ''],
  ])('AC4: checkHealth refuses %s', async (_name, status, body) => {
    const { api, seen } = await stubApi(status, body);

    await expect(api.checkHealth()).rejects.toThrow(ApiError);
    expect(seen).toEqual(['GET /health']);
  });

  it.each([
    ['another event id', 201, { event_id: 'other', status: 'applied' }],
    ['201 with the body of a duplicate', 201, { event_id: 'evt-1', status: 'duplicate' }],
    ['200 with the body of a new event', 200, { event_id: 'evt-1', status: 'applied' }],
  ])('AC6: sendEvent refuses %s', async (_name, status, body) => {
    const { api } = await stubApi(status, body);

    await expect(api.sendEvent(authorization, randomUUID())).rejects.toThrow(
      `POST /events answered ${status} with a body that is not the ledger's`,
    );
  });

  it('AC6: readBalance refuses an amount that is not an integer', async () => {
    const { api } = await stubApi(200, {
      available_cents: 0.5,
      pending_cents: 0,
      posted_cents: 0,
    });

    await expect(api.readBalance('x')).rejects.toThrow('/companies/x/balance answered 200 with');
  });

  it.each([
    [
      'a check that is ok with violations',
      invariants(true, { ...passed, violations: [zeroSumFailure] }),
    ],
    ['a check that failed without violations', invariants(false, { ...passed, ok: false })],
    [
      'ok over a failed check',
      invariants(true, { ok: false, checked: 1, violations: [zeroSumFailure] }),
    ],
  ])('AC6: readInvariants refuses %s', async (_name, body) => {
    const { api } = await stubApi(200, body);

    await expect(api.readInvariants()).rejects.toThrow('GET /invariants answered 200 with');
  });

  it('AC6: readInvariants returns the rows of a failed check', async () => {
    const failed = { ok: false, checked: 1, violations: [zeroSumFailure] };
    const { api } = await stubApi(200, invariants(false, failed));

    expect((await api.readInvariants()).zero_sum).toEqual(failed);
  });
});

describe('chaos API client: no answer', () => {
  it('AC4: a closed port gives NoAnswerError with the reason', async () => {
    const { url, close } = await startStub(200, '');
    await close();

    const failure = createApi(url, 5_000).checkHealth();

    await expect(failure).rejects.toThrow(NoAnswerError);
    await expect(failure).rejects.toThrow('GET /health failed: ECONNREFUSED');
  });

  it('AC6: a slow answer gives NoAnswerError after the timeout', async () => {
    const app = buildLedgerApp(pool, {
      pingDatabase: () => new Promise((resolve) => setTimeout(() => resolve(true), 500)),
    });
    cleanups.push(() => app.close());
    const api = createApi(await app.listen({ port: 0, host: '127.0.0.1' }), 50);

    await expect(api.checkHealth()).rejects.toThrow(
      new NoAnswerError('GET /health failed: no answer within 50 ms'),
    );
  });
});
