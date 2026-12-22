import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import { countAllRows, truncateLedger } from '../support/database.ts';
import { balance, buildLedgerApp, eventBody, fundedCompany } from '../support/ledger-app.ts';

const UNKNOWN_COMPANY = '3b241101-e2bb-4255-8caf-4136c566a962';

const pool = createPool(loadConfig().DATABASE_URL);
let app: FastifyInstance;
let companyId: string;

beforeEach(async () => {
  await truncateLedger(pool);
  app = buildLedgerApp(pool);
  companyId = await fundedCompany(pool, 100000);
});

afterEach(async () => {
  await app.close();
});

afterAll(async () => {
  await pool.end();
});

async function post(payload: object): Promise<{ status: number; body: Record<string, unknown> }> {
  const response = await app.inject({ method: 'POST', url: '/events', payload });
  return { status: response.statusCode, body: response.json() };
}

async function readBalance(id = companyId): Promise<unknown> {
  return (await app.inject(`/companies/${id}/balance`)).json();
}

/** Everything a rejected or repeated event must leave untouched. */
async function ledgerState() {
  return { rows: await countAllRows(pool), balance: await readBalance() };
}

function applied(eventId: string) {
  return { status: 201, body: { event_id: eventId, status: 'applied' } };
}

function duplicate(eventId: string) {
  return { status: 200, body: { event_id: eventId, status: 'duplicate' } };
}

function permutations<T>(items: readonly T[]): T[][] {
  if (items.length === 0) return [[]];
  return items.flatMap((item, index) =>
    permutations(items.toSpliced(index, 1)).map((rest) => [item, ...rest]),
  );
}

describe('POST /events', () => {
  it('AC1: authorization, final capture and refund move the balance step by step', async () => {
    expect(await post(eventBody(companyId, { event_id: 'auth' }))).toStrictEqual(applied('auth'));
    expect(await readBalance()).toStrictEqual(balance(70000, 30000, 0));

    const capture = eventBody(companyId, { event_id: 'cap', type: 'capture', amount_cents: 24000 });
    expect(await post(capture)).toStrictEqual(applied('cap'));
    expect(await readBalance()).toStrictEqual(balance(76000, 0, 24000));

    const refund = eventBody(companyId, { event_id: 'ref', type: 'refund', amount_cents: 4000 });
    expect(await post(refund)).toStrictEqual(applied('ref'));
    expect(await readBalance()).toStrictEqual(balance(80000, 0, 20000));
  });

  describe('re-sent events', () => {
    let capture: ReturnType<typeof eventBody>;

    beforeEach(async () => {
      capture = eventBody(companyId, { type: 'capture', amount_cents: 24000 });
      expect(await post(capture)).toStrictEqual(applied('evt-1'));
    });

    const equivalents: Array<[string, (body: typeof capture) => object]> = [
      ['identical body', (body) => body],
      ['reversed key order', (body) => Object.fromEntries(Object.entries(body).reverse())],
      ['explicit final: true', (body) => ({ ...body, final: true })],
      [
        'same instant, other offset',
        (body) => ({ ...body, occurred_at: '2026-12-22T07:00:00-03:00' }),
      ],
      [
        'company_id in upper case',
        (b) => ({ ...b, company_id: String(b.company_id).toUpperCase() }),
      ],
    ];

    it.each(equivalents)('AC2: %s returns 200 duplicate and changes nothing', async (_, resend) => {
      const before = await ledgerState();

      expect(await post(resend(capture))).toStrictEqual(duplicate('evt-1'));
      expect(await ledgerState()).toStrictEqual(before);
    });

    const conflicts: Array<[string, Record<string, unknown>]> = [
      ['type', { type: 'refund' }],
      ['network_transaction_id', { network_transaction_id: 'ntx-2' }],
      ['company_id (unknown company)', { company_id: UNKNOWN_COMPANY }],
      ['amount_cents', { amount_cents: 24001 }],
      ['final', { final: false }],
      ['occurred_at', { occurred_at: '2026-12-22T10:00:01Z' }],
    ];

    it.each(conflicts)('AC3: changed %s returns 409 and changes nothing', async (_, change) => {
      const before = await ledgerState();

      expect(await post({ ...capture, ...change })).toStrictEqual({
        status: 409,
        body: { error: 'event_conflict', event_id: 'evt-1' },
      });
      expect(await ledgerState()).toStrictEqual(before);
    });
  });

  const PARTIAL_PURCHASE = [
    { type: 'authorization', amount_cents: 30000 },
    { type: 'capture', amount_cents: 10000, final: false },
    { type: 'reversal', amount_cents: 5000 },
    { type: 'refund', amount_cents: 4000 },
  ];

  it('AC4: all 24 arrival orders, each event sent twice, end at the same balance', async () => {
    const orders = permutations(PARTIAL_PURCHASE);
    expect(orders).toHaveLength(24);

    for (const [index, order] of orders.entries()) {
      const id = await fundedCompany(pool, 100000);
      for (const event of order) {
        const eventId = `order-${index}-${event.type}`;
        const body = eventBody(id, {
          ...event,
          event_id: eventId,
          network_transaction_id: `order-${index}`,
        });
        expect(await post(body)).toStrictEqual(applied(eventId));
        expect(await post(body)).toStrictEqual(duplicate(eventId));
      }
      const label = order.map((event) => event.type).join(', ');
      expect(await readBalance(id), label).toStrictEqual(balance(79000, 15000, 6000));
    }
  });

  it('AC4: a final capture before its authorization gives the same balance before and after it', async () => {
    const capture = eventBody(companyId, { event_id: 'cap', type: 'capture', amount_cents: 24000 });
    expect(await post(capture)).toStrictEqual(applied('cap'));
    expect(await readBalance()).toStrictEqual(balance(76000, 0, 24000));

    expect(await post(eventBody(companyId, { event_id: 'auth' }))).toStrictEqual(applied('auth'));
    expect(await readBalance()).toStrictEqual(balance(76000, 0, 24000));
  });

  const REQUIRED = [
    'event_id',
    'type',
    'network_transaction_id',
    'company_id',
    'amount_cents',
    'currency',
    'occurred_at',
  ];
  const invalid: Array<[string, Record<string, unknown>]> = [
    ...REQUIRED.map((field): [string, Record<string, unknown>] => [
      `${field} missing`,
      { [field]: undefined },
    ]),
    ['unknown field', { merchant: 'Hotel' }],
    ['unknown type', { type: 'chargeback' }],
    ['amount_cents 0', { amount_cents: 0 }],
    ['amount_cents negative', { amount_cents: -1 }],
    ['amount_cents float', { amount_cents: 100.5 }],
    ['amount_cents string', { amount_cents: '100' }],
    ['amount_cents above MAX_SAFE_INTEGER', { amount_cents: Number.MAX_SAFE_INTEGER + 1 }],
    ['currency other than USD', { currency: 'EUR' }],
    ['final on an authorization', { final: true }],
    ['final on a refund', { type: 'refund', final: false }],
    ['final not a boolean', { type: 'capture', final: 'true' }],
    ['company_id not a UUID', { company_id: 'acme' }],
    ['event_id empty', { event_id: '' }],
    ['event_id over 200 characters', { event_id: 'x'.repeat(201) }],
    ['event_id with U+0000', { event_id: 'a\u0000b' }],
    ['event_id with an unpaired surrogate', { event_id: 'a\ud800' }],
    ['network_transaction_id empty', { network_transaction_id: '' }],
    ['network_transaction_id over 200 characters', { network_transaction_id: 'x'.repeat(201) }],
    ['network_transaction_id with U+0000', { network_transaction_id: 'a\u0000b' }],
    ['network_transaction_id with an unpaired surrogate', { network_transaction_id: 'a\ud800' }],
    ['occurred_at without an offset', { occurred_at: '2026-12-22T10:00:00' }],
    ['occurred_at not a real date', { occurred_at: '2026-02-30T10:00:00Z' }],
    ['occurred_at in year 0000', { occurred_at: '0000-06-01T00:00:00Z' }],
    ['occurred_at moved to year 0000 by its offset', { occurred_at: '0001-01-01T00:00:00+01:00' }],
    ['occurred_at moved to year 10000 by its offset', { occurred_at: '9999-12-31T23:30:00-01:00' }],
  ];

  it.each(invalid)('AC6: %s returns 422 invalid_payload and writes nothing', async (_, change) => {
    const before = await ledgerState();

    const { status, body } = await post(eventBody(companyId, change));

    expect(status).toBe(422);
    expect(body).toStrictEqual({ error: 'invalid_payload', issues: expect.any(Array) });
    expect(body.issues).not.toHaveLength(0);
    expect(await ledgerState()).toStrictEqual(before);
  });

  it('AC6: values at the accepted limits are applied', async () => {
    const limits = [
      { event_id: 'x'.repeat(200), network_transaction_id: 'y'.repeat(200) },
      { event_id: 'first-year', occurred_at: '0001-01-01T00:00:00Z' },
      { event_id: 'last-year', occurred_at: '9999-12-31T23:59:59.999Z' },
    ];
    for (const change of limits) {
      expect((await post(eventBody(companyId, change))).status).toBe(201);
    }
    const { rows } = await pool.query(
      `SELECT to_char(occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD AD') AS day
       FROM card_events WHERE event_id LIKE '%-year' ORDER BY occurred_at`,
    );
    expect(rows).toEqual([{ day: '0001-01-01 AD' }, { day: '9999-12-31 AD' }]);
  });

  it('AC6: an unknown company returns 422 unknown_company and writes nothing', async () => {
    const before = await ledgerState();

    expect(await post(eventBody(UNKNOWN_COMPANY))).toStrictEqual({
      status: 422,
      body: { error: 'unknown_company' },
    });
    expect(await ledgerState()).toStrictEqual(before);
  });

  it("AC6: another company's transaction returns 422 company_mismatch and writes nothing", async () => {
    const otherCompany = await fundedCompany(pool, 50000);
    await post(eventBody(companyId, { event_id: 'auth' }));
    const before = await ledgerState();

    const intruder = eventBody(otherCompany, { event_id: 'cap', type: 'capture' });
    expect(await post(intruder)).toStrictEqual({
      status: 422,
      body: { error: 'company_mismatch' },
    });
    expect(await ledgerState()).toStrictEqual(before);
    expect(await readBalance(otherCompany)).toStrictEqual(balance(50000, 0, 0));
  });

  it('AC6: a sum above the safe range returns 422 amount_out_of_range and keeps the position', async () => {
    const huge = eventBody(companyId, { event_id: 'huge', amount_cents: 9007199254740991 });
    expect(await post(huge)).toStrictEqual(applied('huge'));
    const before = await ledgerState();
    expect(before.balance).toStrictEqual(balance(100000 - 9007199254740991, 9007199254740991, 0));

    expect(await post(eventBody(companyId, { event_id: 'one', amount_cents: 1 }))).toStrictEqual({
      status: 422,
      body: { error: 'amount_out_of_range' },
    });
    expect(await ledgerState()).toStrictEqual(before);
  });

  it('AC6: a failure while writing transfers keeps nothing, and the retry is applied', async () => {
    const before = await ledgerState();
    await pool.query(`
      CREATE FUNCTION test_fail_transfer() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN
        RAISE EXCEPTION 'forced failure in transfers insert';
      END;
      $$;
      CREATE TRIGGER test_fail_transfer BEFORE INSERT ON transfers
        FOR EACH ROW EXECUTE FUNCTION test_fail_transfer();
    `);
    try {
      expect(await post(eventBody(companyId))).toStrictEqual({
        status: 500,
        body: { error: 'internal_error' },
      });
      expect(await ledgerState()).toStrictEqual(before);
    } finally {
      await pool.query(`
        DROP TRIGGER IF EXISTS test_fail_transfer ON transfers;
        DROP FUNCTION IF EXISTS test_fail_transfer();
      `);
    }

    expect(await post(eventBody(companyId))).toStrictEqual(applied('evt-1'));
    expect(await readBalance()).toStrictEqual(balance(70000, 30000, 0));
  });
});
