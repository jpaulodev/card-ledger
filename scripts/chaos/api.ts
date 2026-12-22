import { z } from 'zod';
import type { ReferenceBalance } from './reference.ts';
import type { WorkloadCompany, WorkloadEvent } from './workload.ts';

/** The server did not do what SPEC A8 says. The message is meant for the report. */
export class ApiError extends Error {}

/** No answer at all: refused, lost or timed out. */
export class NoAnswerError extends ApiError {}

const HealthBody = z.strictObject({ status: z.literal('ok'), database: z.literal('up') });

const BalanceBody = z.strictObject({
  available_cents: z.int(),
  pending_cents: z.int(),
  posted_cents: z.int(),
});

function check<Row extends z.ZodType>(row: Row) {
  return z
    .strictObject({ ok: z.boolean(), checked: z.int().min(0), violations: z.array(row) })
    .refine(({ ok, violations }) => ok === (violations.length === 0));
}

const InvariantsBody = z
  .strictObject({
    ok: z.boolean(),
    checks: z.strictObject({
      ledger_equals_projection: check(
        z.strictObject({
          network_transaction_id: z.string(),
          company_id: z.uuid().nullable(),
          recorded_hold_cents: z.int(),
          recorded_posted_cents: z.int(),
          projected_hold_cents: z.int(),
          projected_posted_cents: z.int(),
        }),
      ),
      pending_matches_open_holds: check(
        z.strictObject({ company_id: z.uuid(), pending_cents: z.int(), open_holds_cents: z.int() }),
      ),
      zero_sum: check(z.strictObject({ company_id: z.uuid(), balance_sum_cents: z.int() })),
    }),
  })
  .refine(({ ok, checks }) => ok === Object.values(checks).every((each) => each.ok));

export type InvariantChecks = z.infer<typeof InvariantsBody>['checks'];

export type Api = ReturnType<typeof createApi>;

/** The ledger's HTTP API. Every method throws an `ApiError` when the answer is not the expected. */
export function createApi(baseUrl: string, timeoutMs: number) {
  /** Sends one request, never repeated, and checks the answer against the schema of its status. */
  async function request<Body>(
    method: 'GET' | 'POST',
    path: string,
    answers: Record<number, z.ZodType<Body>>,
    payload?: object,
  ): Promise<Body> {
    let status: number;
    let text: string;
    try {
      const response = await fetch(`${baseUrl}${path}`, {
        method,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
        ...(payload && {
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }),
      });
      status = response.status;
      text = await response.text();
    } catch (error) {
      throw new NoAnswerError(`${method} ${path} failed: ${describeFailure(error, timeoutMs)}`);
    }

    const body = parseJson(text);
    const schema = answers[status];
    if (schema === undefined) {
      throw new ApiError(`${method} ${path} answered ${status}${describeErrorCode(body)}`);
    }
    const parsed = schema.safeParse(body);
    if (!parsed.success) {
      throw new ApiError(
        `${method} ${path} answered ${status} with a body that is not the ledger's`,
      );
    }
    return parsed.data;
  }

  return {
    async checkHealth(): Promise<void> {
      await request('GET', '/health', { 200: HealthBody });
    },

    async readInvariants(): Promise<InvariantChecks> {
      return (await request('GET', '/invariants', { 200: InvariantsBody })).checks;
    },

    async createCompany({ name, initialFundingCents }: WorkloadCompany): Promise<string> {
      const created = z.strictObject({
        id: z.uuid(),
        name: z.literal(name),
        initial_funding_cents: z.literal(initialFundingCents),
      });
      const payload = { name, initial_funding_cents: initialFundingCents };
      return (await request('POST', '/companies', { 201: created }, payload)).id;
    },

    async sendEvent(event: WorkloadEvent, companyId: string): Promise<'applied' | 'duplicate'> {
      const answer = (status: 'applied' | 'duplicate') =>
        z.strictObject({ event_id: z.literal(event.eventId), status: z.literal(status) });
      const payload = {
        event_id: event.eventId,
        type: event.type,
        network_transaction_id: event.networkTransactionId,
        company_id: companyId,
        amount_cents: event.amountCents,
        currency: 'USD',
        occurred_at: event.occurredAt,
        ...(event.type === 'capture' && { final: event.final }),
      };
      const answers = { 201: answer('applied'), 200: answer('duplicate') };
      return (await request('POST', '/events', answers, payload)).status;
    },

    async readBalance(companyId: string): Promise<ReferenceBalance> {
      const body = await request('GET', `/companies/${companyId}/balance`, { 200: BalanceBody });
      return {
        availableCents: body.available_cents,
        pendingCents: body.pending_cents,
        postedCents: body.posted_cents,
      };
    },
  };
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** fetch hides the reason, such as ECONNREFUSED, in `cause`. */
function describeFailure(error: unknown, timeoutMs: number): string {
  if (!(error instanceof Error)) return String(error);
  if (error.name === 'TimeoutError') return `no answer within ${timeoutMs} ms`;
  const cause = error.cause as { code?: string; message?: string } | undefined;
  return cause?.code ?? cause?.message ?? error.message;
}

/** The `error` code of the ledger's error bodies. Anything else is not worth printing. */
function describeErrorCode(body: unknown): string {
  const parsed = z.object({ error: z.string().regex(/^[a-z_]{1,40}$/) }).safeParse(body);
  return parsed.success ? ` (${parsed.data.error})` : '';
}
