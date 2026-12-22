import type { FastifyInstance } from 'fastify';
import type { Check, CheckInvariants } from '../../ledger/invariants.ts';

export function registerInvariantsRoute(
  app: FastifyInstance,
  checkInvariants: CheckInvariants,
): void {
  // A failed check is still a 200: the request worked, and callers assert on `ok`.
  app.get('/invariants', async (_request, reply) => {
    const report = await checkInvariants();
    const checks = {
      ledger_equals_projection: toBody(report.ledgerEqualsProjection, (violation) => ({
        network_transaction_id: violation.networkTransactionId,
        company_id: violation.companyId,
        recorded_hold_cents: violation.recorded.holdCents,
        recorded_posted_cents: violation.recorded.postedCents,
        projected_hold_cents: violation.projected.holdCents,
        projected_posted_cents: violation.projected.postedCents,
      })),
      pending_matches_open_holds: toBody(report.pendingMatchesOpenHolds, (violation) => ({
        company_id: violation.companyId,
        pending_cents: violation.pendingCents,
        open_holds_cents: violation.openHoldsCents,
      })),
      zero_sum: toBody(report.zeroSum, (violation) => ({
        company_id: violation.companyId,
        balance_sum_cents: violation.balanceSumCents,
      })),
    };
    const ok = Object.values(checks).every((check) => check.ok);
    return reply.code(200).send({ ok, checks });
  });
}

function toBody<Violation>(check: Check<Violation>, toRow: (violation: Violation) => object) {
  return {
    ok: check.violations.length === 0,
    checked: check.checked,
    violations: check.violations.map(toRow),
  };
}
