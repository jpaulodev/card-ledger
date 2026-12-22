import { spawn } from 'node:child_process';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeEach, describe, expect, it } from 'vitest';
import { computeReference } from '../../scripts/chaos/reference.ts';
import { formatReport } from '../../scripts/chaos/report.ts';
import { type ChaosOptions, runChaos } from '../../scripts/chaos/run.ts';
import { loadConfig } from '../../src/config.ts';
import { createPool } from '../../src/db/pool.ts';
import type { AccountType } from '../../src/domain/accounts.ts';
import type { ServerDeps } from '../../src/http/server.ts';
import { getCompanyBalance } from '../../src/ledger/balances.ts';
import { createCompany } from '../../src/ledger/companies.ts';
import { ingestEvent } from '../../src/ledger/ingest.ts';
import { checkInvariants } from '../../src/ledger/invariants.ts';
import { countAllRows, LEDGER_TABLES, truncateLedger } from '../support/database.ts';
import { buildLedgerApp, eventBody, fundedCompany } from '../support/ledger-app.ts';
import { startStub as startStubServer } from '../support/stub-server.ts';

// The app gets its own pool, so inspecting the database never takes one of its connections.
const appPool = createPool(loadConfig().DATABASE_URL);
const pool = createPool(loadConfig().DATABASE_URL);
const cleanups: (() => Promise<unknown>)[] = [];

beforeEach(() => truncateLedger(pool));

afterEach(async () => {
  for (const cleanup of cleanups.splice(0)) await cleanup();
});

afterAll(async () => {
  await Promise.all([appPool.end(), pool.end()]);
});

let ledger: FastifyInstance;

async function startLedger(overrides: Partial<ServerDeps> = {}): Promise<string> {
  const ingest = overrides.ingestEvent ?? ((event) => ingestEvent(appPool, event));
  const running = new Set<Promise<unknown>>();
  ledger = buildLedgerApp(appPool, {
    ...overrides,
    ingestEvent: (event) => {
      const outcome = ingest(event);
      running.add(outcome);
      return outcome.finally(() => running.delete(outcome));
    },
  });
  cleanups.push(async () => {
    await ledger.close();
    // A request whose client gave up still writes, and would deadlock with the next TRUNCATE.
    await Promise.allSettled(running);
  });
  return ledger.listen({ port: 0, host: '127.0.0.1' });
}

async function startStub(status: number, body: string) {
  const stub = await startStubServer(status, body);
  cleanups.push(stub.close);
  return stub;
}

/** Runs the command as a user does. Async, because the server lives in this process. */
function runCli(args: string[], env: NodeJS.ProcessEnv = {}) {
  return new Promise<{ code: number | null; output: string; lines: string[] }>(
    (resolve, reject) => {
      const child = spawn('node_modules/.bin/tsx', ['scripts/chaos.ts', ...args], {
        env: { ...process.env, ...env },
      });
      let output = '';
      child.stdout.on('data', (chunk) => {
        output += chunk;
      });
      child.stderr.on('data', (chunk) => {
        output += chunk;
      });
      child.on('error', reject);
      child.on('close', (code) => resolve({ code, output, lines: output.trimEnd().split('\n') }));
    },
  );
}

async function chaos(url: string, options: Partial<ChaosOptions> = {}) {
  const result = await runChaos({ url, seed: 7, events: 60, ...options });
  const lines = formatReport(result);
  return { result, lines, text: lines.join('\n'), verdict: lines.at(-1) };
}

/** Runs `corrupt` when the chaos run asks for the invariants again, after sending every event. */
function corruptBeforeVerification(corrupt: () => Promise<unknown>): Partial<ServerDeps> {
  let calls = 0;
  return {
    checkInvariants: async () => {
      calls += 1;
      if (calls === 2) await corrupt();
      return checkInvariants(appPool);
    },
  };
}

async function accountId(companyId: string, type: AccountType): Promise<string> {
  const { rows } = await pool.query<{ id: string }>(
    'SELECT id FROM accounts WHERE company_id = $1 AND type = $2',
    [companyId, type],
  );
  if (rows[0] === undefined) throw new Error(`no ${type} account`);
  return rows[0].id;
}

/** Writes a transfer behind the API's back. */
async function bookTransfer(
  companyId: string,
  from: AccountType,
  to: AccountType,
  amountCents: number,
  cardTransactionId: string | null = null,
): Promise<void> {
  await pool.query(
    `INSERT INTO transfers (from_account_id, to_account_id, amount_cents, card_transaction_id)
     VALUES ($1, $2, $3, $4)`,
    [
      await accountId(companyId, from),
      await accountId(companyId, to),
      amountCents,
      cardTransactionId,
    ],
  );
}

async function companyIdByName(name: string): Promise<string> {
  const { rows } = await pool.query<{ id: string }>('SELECT id FROM companies WHERE name = $1', [
    name,
  ]);
  if (rows[0] === undefined) throw new Error(`no company ${name}`);
  return rows[0].id;
}

function expectInvariantsOk(text: string): void {
  for (const name of ['ledger_equals_projection', 'pending_matches_open_holds', 'zero_sum']) {
    expect(text).toMatch(new RegExp(`${name} +ok +\\d+ checked`));
  }
}

function expectNoStackTrace(output: string): void {
  expect(output).not.toMatch(/^\s+at .*:\d+/m);
}

describe('npm run chaos: a correct ledger', () => {
  it('AC3: 1000 events, 300 copies, 50 in flight, PASS and exit code 0', async () => {
    const statuses: Record<string, number> = {};
    const errors: unknown[] = [];
    let inFlight = 0;
    let peak = 0;
    const url = await startLedger({
      ingestEvent: async (event) => {
        inFlight += 1;
        peak = Math.max(peak, inFlight);
        await new Promise((resolve) => setTimeout(resolve, 5));
        const outcome = await ingestEvent(appPool, event)
          .catch((error) => {
            errors.push(String(error));
            throw error;
          })
          .finally(() => {
            inFlight -= 1;
          });
        statuses[outcome] = (statuses[outcome] ?? 0) + 1;
        return outcome;
      },
    });

    const startedAt = performance.now();
    const { code, output, lines } = await runCli([
      '--events',
      '1000',
      '--seed',
      '42',
      '--url',
      url,
    ]);

    expect(errors).toEqual([]);
    expect(code, output).toBe(0);
    expect(performance.now() - startedAt).toBeLessThan(60_000);
    expect(lines.at(-1)).toBe('PASS');
    expect(statuses).toEqual({ applied: 1000, duplicate: 300 });
    expect(peak).toBe(50);
    expect(lines.length).toBeLessThanOrEqual(40);
    expect(Math.max(...lines.map((line) => line.length))).toBeLessThanOrEqual(100);
    expect(output).toContain(`npm run chaos -- --events 1000 --seed 42 --url ${url}`);
    expect(output).toMatch(/1300 sent.*1000 applied.*300 duplicates/);
    expectInvariantsOk(output);
    expect(output.match(/ reference /g)).toHaveLength(5);
    expect(output.match(/ actual /g)).toHaveLength(5);
    expect(await countAllRows(pool)).toMatchObject({ companies: 5, card_events: 1000 });
  }, 70_000);

  it('AC3: without --seed a random seed is chosen and printed', async () => {
    const url = await startLedger();
    const seeds = [];
    for (let run = 0; run < 2; run += 1) {
      const { code, output } = await runCli(['--events', '10', '--url', url]);
      expect(code, output).toBe(0);
      seeds.push(output.match(/--seed (\d+)/)?.[1]);
    }

    expect(seeds[0]).toBeDefined();
    expect(seeds[0]).not.toBe(seeds[1]);
  }, 20_000);

  it('AC3: a run with a single event and no copies passes', async () => {
    expect((await chaos(await startLedger(), { events: 1 })).text).toMatch(/PASS$/);
  });
});

describe('npm run chaos: finding the server', () => {
  it('AC4: uses PORT when --url is absent', async () => {
    const url = new URL(await startLedger());

    const { code, output } = await runCli(['--events', '10'], { PORT: url.port });

    expect(code, output).toBe(0);
    expect(output).toContain(`http://localhost:${url.port}`);
  }, 20_000);

  it('AC4: an unreachable address is one line, exit code 1', async () => {
    const stub = await startStub(200, '');
    await cleanups.pop()?.(); // Frees the port, so nothing listens on it.

    const { code, output, lines } = await runCli(['--url', stub.url]);

    expect(code).toBe(1);
    expect(lines).toHaveLength(1);
    expect(output).toContain(stub.url);
    expect(output).toContain('ECONNREFUSED');
  }, 20_000);

  it.each([
    ['another program', 200, '{"status":"ok","uptime_s":12}'],
    ['the ledger body with one more field', 200, '{"status":"ok","database":"up","extra":1}'],
    ['a page that is not JSON', 200, '<html></html>'],
    ['a ledger without its database', 503, '{"status":"degraded","database":"down"}'],
  ])(
    'AC4: refuses %s and sends nothing',
    async (_name, status, body) => {
      const { url, seen } = await startStub(status, body);

      const { code, lines, output } = await runCli(['--url', url]);

      expect(code).toBe(1);
      expect(lines).toHaveLength(1);
      expect(output).toContain(url);
      expect(seen).toEqual(['GET /health']);
    },
    20_000,
  );

  it.each([[['--events', '0']], [['--seed', 'abc']], [['--verbose']]])(
    'AC4: %j prints the usage and sends nothing',
    async (args) => {
      const { url, seen } = await startStub(200, '{"status":"ok","database":"up"}');

      const { code, output } = await runCli([...args, '--url', url]);

      expect(code).toBe(1);
      expect(output).toContain('Usage: npm run chaos');
      expectNoStackTrace(output);
      expect(seen).toEqual([]);
    },
    20_000,
  );
});

describe('npm run chaos: corruption the invariants cannot see', () => {
  it('AC5: a duplicated initial funding gives FAIL and exit code 1', async () => {
    let companyId = '';
    let fundingCents = 0;
    const url = await startLedger(
      corruptBeforeVerification(async () => {
        companyId = await companyIdByName('Chaos company 1');
        const { rows } = await pool.query<{ amount: number }>(
          `SELECT amount_cents::int AS amount FROM transfers WHERE from_account_id = $1`,
          [await accountId(companyId, 'funding')],
        );
        fundingCents = rows[0]?.amount ?? 0;
        await bookTransfer(companyId, 'funding', 'available', fundingCents);
      }),
    );

    const { code, output, lines } = await runCli(['--events', '60', '--seed', '7', '--url', url]);

    expect(code).toBe(1);
    expect(lines.at(-1)).toBe('FAIL');
    expectInvariantsOk(output);
    const [, name, actual, reference] =
      output.match(/(Chaos company \d).*: available is (-?\d+), the reference is (-?\d+)/) ?? [];
    expect(name).toBe('Chaos company 1');
    expect(fundingCents).toBeGreaterThan(0);
    expect(Number(actual) - Number(reference)).toBe(fundingCents);
    expect(output.match(/the reference is/g)).toHaveLength(1);
  }, 20_000);

  it('AC5: an unlinked available to settlement transfer gives FAIL', async () => {
    const url = await startLedger(
      corruptBeforeVerification(async () =>
        bookTransfer(await companyIdByName('Chaos company 3'), 'available', 'settlement', 700),
      ),
    );

    const { result, text, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expectInvariantsOk(text);
    const { reference, actual } = result.balances?.[2] ?? {};
    expect(actual?.postedCents).toBe((reference?.postedCents ?? 0) + 700);
    expect(result.failures).toEqual([
      expect.stringContaining(
        `Chaos company 3: available is ${actual?.availableCents}, the reference is ${reference?.availableCents}`,
      ),
      expect.stringContaining(
        `Chaos company 3: posted is ${actual?.postedCents}, the reference is ${reference?.postedCents}`,
      ),
    ]);
  });

  it("AC5: a settlement transfer moved to another company's accounts gives FAIL", async () => {
    const url = await startLedger(
      corruptBeforeVerification(async () => {
        const [first, second] = [
          await companyIdByName('Chaos company 1'),
          await companyIdByName('Chaos company 2'),
        ];
        const moved = await pool.query(
          `UPDATE transfers SET from_account_id = $1, to_account_id = $2
           WHERE id = (SELECT min(id) FROM transfers
                       WHERE from_account_id = $3 AND to_account_id = $4)`,
          [
            await accountId(second, 'available'),
            await accountId(second, 'settlement'),
            await accountId(first, 'available'),
            await accountId(first, 'settlement'),
          ],
        );
        expect(moved.rowCount).toBe(1);
      }),
    );

    const { result, text, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expectInvariantsOk(text);
    expect(result.failures).toEqual([
      expect.stringContaining('Chaos company 1: available is'),
      expect.stringContaining('Chaos company 1: posted is'),
      expect.stringContaining('Chaos company 2: available is'),
      expect.stringContaining('Chaos company 2: posted is'),
    ]);
  });

  it('AC5: a reference wrong by 1 cent on a correct ledger gives FAIL', async () => {
    const { result, verdict, text } = await chaos(await startLedger(), {
      computeReference: (companies, events) =>
        computeReference(companies, events).map((row, index) =>
          index === 4 ? { ...row, pendingCents: row.pendingCents + 1 } : row,
        ),
    });

    expect(verdict).toBe('FAIL');
    expectInvariantsOk(text);
    expect(result.failures).toEqual([expect.stringContaining('Chaos company 5: pending is')]);
  });

  it('AC5: a reference that covers no company does not pass', async () => {
    const { verdict } = await chaos(await startLedger(), { computeReference: () => [] });

    expect(verdict).toBe('FAIL');
  });
});

describe('npm run chaos: a server that misbehaves', () => {
  it('AC6: unexpected statuses are counted, and exit code is 1', async () => {
    let calls = 0;
    const url = await startLedger({
      ingestEvent: async (event) => {
        calls += 1;
        if (calls <= 2) throw new Error('boom');
        if (calls === 3) return 'conflict';
        return ingestEvent(appPool, event);
      },
    });

    const { code, output, lines } = await runCli(['--events', '60', '--seed', '7', '--url', url]);

    expect(code).toBe(1);
    expect(lines.at(-1)).toBe('FAIL');
    expect(output).toContain('2 x POST /events answered 500 (internal_error)');
    expect(output).toContain('1 x POST /events answered 409 (event_conflict)');
    expect(output).toContain('78 sent');
    expectNoStackTrace(output);
  }, 20_000);

  it('AC6: a new event answered as a duplicate is noticed by the counts', async () => {
    let lied = false;
    const url = await startLedger({
      ingestEvent: async (event) => {
        const outcome = await ingestEvent(appPool, event);
        if (lied || outcome !== 'applied') return outcome;
        lied = true;
        return 'duplicate';
      },
    });

    const { result, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expect(result.failures).toEqual([
      '59 events answered 201, expected 60',
      '19 events answered 200, expected 18',
    ]);
  });

  it('AC6: a repeated event answered as new is noticed even when the totals match', async () => {
    let repeated: string | undefined;
    let hidden: string | undefined;
    const url = await startLedger({
      ingestEvent: async (event) => {
        const outcome = await ingestEvent(appPool, event);
        // One copy is answered as new, and another new event as a copy, so the totals cancel out.
        if (outcome === 'duplicate' && repeated === undefined) {
          repeated = event.eventId;
          return 'applied';
        }
        if (outcome === 'applied' && repeated !== undefined && hidden === undefined) {
          // The original of the repeated event can still be on its way back.
          if (event.eventId === repeated) return outcome;
          hidden = event.eventId;
          return 'duplicate';
        }
        return outcome;
      },
    });

    const { result, verdict } = await chaos(url);

    expect(hidden).toBeDefined();
    expect(result.delivery).toMatchObject({ applied: 60, duplicates: 18 });
    expect(verdict).toBe('FAIL');
    expect(result.failures).toEqual(['1 x POST /events answered 201 twice for one event']);
  });

  it('AC6: a failed invariant names the check and an offending row', async () => {
    let networkTransactionId = '';
    const url = await startLedger(
      corruptBeforeVerification(async () => {
        const { rows } = await pool.query<{ id: string; network: string; company: string }>(
          `SELECT id, network_transaction_id AS network, company_id AS company
           FROM card_transactions LIMIT 1`,
        );
        const row = rows[0];
        if (row === undefined) throw new Error('no transaction');
        networkTransactionId = row.network;
        await bookTransfer(row.company, 'available', 'settlement', 100, row.id);
      }),
    );

    const { text, result, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expect(text).toMatch(/ledger_equals_projection +FAIL/);
    expect(text).toMatch(/zero_sum +ok/);
    expect(result.failures[0]).toContain('ledger_equals_projection');
    expect(result.failures[0]).toContain(networkTransactionId);
  });

  it('AC6: checks that did not examine this run do not pass', async () => {
    const before = await checkInvariants(pool);
    const { result, verdict } = await chaos(
      await startLedger({ checkInvariants: async () => before }),
    );

    expect(verdict).toBe('FAIL');
    expect(result.failures).toHaveLength(3);
    expect(result.failures[1]).toContain('pending_matches_open_holds examined 0 more');
  });

  it('AC6: a balance that breaks the contract gives FAIL', async () => {
    const url = await startLedger({
      getCompanyBalance: async (id) => {
        const balance = await getCompanyBalance(appPool, id);
        return balance && { ...balance, pendingCents: 0.5 };
      },
    });

    const { result, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expect(result.failures).toEqual([
      expect.stringMatching(
        /^GET \/companies\/.*\/balance answered 200 with a body that is not the ledger/,
      ),
    ]);
  });

  it('AC6: a company created with other data gives FAIL before any event', async () => {
    const url = await startLedger({
      createCompany: async (input) => ({ ...(await createCompany(appPool, input)), name: 'Other' }),
    });

    const { lines } = await chaos(url);

    expect(lines).toEqual([expect.stringMatching(/^FAIL: .*POST \/companies answered 201 with/)]);
    expect(await countAllRows(pool)).toMatchObject({ companies: 1, card_events: 0 });
  });

  it('AC6: invariants that cannot be read after sending stop the run without comparing', async () => {
    const url = await startLedger(
      corruptBeforeVerification(() => Promise.reject(new Error('amount outside the safe range'))),
    );

    const { result, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expect(result.failures).toEqual(['GET /invariants answered 500 (internal_error)']);
    expect(result.balances).toBeUndefined();
  });

  it('AC6: a server that goes away mid-run stops the sending', async () => {
    let calls = 0;
    const url = await startLedger({
      ingestEvent: async (event) => {
        calls += 1;
        if (calls === 60) {
          ledger.server.close();
          ledger.server.closeAllConnections();
        }
        return ingestEvent(appPool, event);
      },
    });

    const { code, output, lines } = await runCli(['--events', '1000', '--seed', '7', '--url', url]);

    expect(code).toBe(1);
    expect(lines.at(-1)).toBe('FAIL');
    expect(output).toMatch(/POST \/events failed: \w+/);
    expect(output).toMatch(/stopped sending after \d+ of 1300/);
    expect(calls).toBeLessThan(200);
    expectNoStackTrace(output);
  }, 20_000);

  it('AC6: a request that times out stops the sending', async () => {
    let calls = 0;
    const url = await startLedger({
      ingestEvent: async (event) => {
        calls += 1;
        if (calls === 10) await new Promise((resolve) => setTimeout(resolve, 1_500));
        return ingestEvent(appPool, event);
      },
    });

    const { result, verdict } = await chaos(url, { events: 10_000, requestTimeoutMs: 1_000 });

    expect(verdict).toBe('FAIL');
    expect(result.failures[0]).toContain('POST /events failed: no answer within 1000 ms');
    expect(result.delivery?.sent).toBeLessThan(13_000);
  }, 20_000);
});

describe('npm run chaos: a database with existing data', () => {
  /** A company with one captured purchase and an open hold. */
  async function seedBystander(): Promise<string> {
    const companyId = await fundedCompany(pool, 100_000);
    const app = buildLedgerApp(appPool);
    for (const payload of [
      eventBody(companyId),
      eventBody(companyId, { event_id: 'evt-2', network_transaction_id: 'ntx-2' }),
      eventBody(companyId, { event_id: 'evt-3', type: 'capture', amount_cents: 24_000 }),
    ]) {
      const response = await app.inject({ method: 'POST', url: '/events', payload });
      expect(response.statusCode).toBe(201);
    }
    await app.close();
    return companyId;
  }

  async function readTables(): Promise<Record<string, string[]>> {
    const tables: Record<string, string[]> = {};
    for (const table of LEDGER_TABLES) {
      const { rows } = await pool.query<{ row: string }>(
        `SELECT to_jsonb(t)::text AS row FROM ${table} t`,
      );
      tables[table] = rows.map(({ row }) => row);
    }
    return tables;
  }

  it('AC7: rows that existed before are unchanged, and one seed passes twice', async () => {
    await seedBystander();
    const url = await startLedger();
    const before = await readTables();

    expect((await chaos(url)).text).toMatch(/PASS$/);
    expect((await chaos(url)).text).toMatch(/PASS$/);

    const after = await readTables();
    for (const table of LEDGER_TABLES) {
      expect(before[table]?.length).toBeGreaterThan(0);
      expect(after[table]).toEqual(expect.arrayContaining(before[table] ?? []));
    }
    expect(await countAllRows(pool)).toMatchObject({ companies: 11, card_events: 123 });
  });

  it('AC7: a violation that existed before the run is reported and does not fail it', async () => {
    const bystander = await seedBystander();
    await bookTransfer(bystander, 'available', 'pending', 500);

    const { text, verdict } = await chaos(await startLedger());

    expect(verdict).toBe('PASS');
    expect(text).toMatch(new RegExp(`outside this run: 1 .*off by 500: ${bystander}`));
  });

  it('AC7: a violation that existed before the run and grows during it gives FAIL', async () => {
    const bystander = await seedBystander();
    await bookTransfer(bystander, 'available', 'pending', 500);
    const url = await startLedger(
      corruptBeforeVerification(() => bookTransfer(bystander, 'available', 'pending', 200)),
    );

    const { result, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expect(result.failures).toEqual([
      expect.stringMatching(new RegExp(`pending_matches_open_holds.*${bystander}`)),
    ]);
  });

  it('AC7: normal traffic on a company that already had a violation does not fail the run', async () => {
    const bystander = await seedBystander();
    await bookTransfer(bystander, 'available', 'pending', 500);
    const url = await startLedger(
      corruptBeforeVerification(async () => {
        const payload = eventBody(bystander, {
          event_id: 'evt-9',
          network_transaction_id: 'ntx-9',
        });
        const response = await ledger.inject({ method: 'POST', url: '/events', payload });
        expect(response.statusCode).toBe(201);
      }),
    );

    const { text, verdict } = await chaos(url);

    expect(verdict, text).toBe('PASS');
    expect(text).toContain('off by 500');
  });

  it('AC7: a violation on another company that appears during the run gives FAIL', async () => {
    const bystander = await seedBystander();
    const url = await startLedger(
      corruptBeforeVerification(() => bookTransfer(bystander, 'available', 'pending', 500)),
    );

    const { result, verdict } = await chaos(url);

    expect(verdict).toBe('FAIL');
    expect(result.failures).toEqual([
      expect.stringMatching(new RegExp(`pending_matches_open_holds.*${bystander}`)),
    ]);
  });
});
