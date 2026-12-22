import { createCompany, readBalance, readInvariants, sendEvent } from './api.js';
import { FUNDING_CENTS, planChaos } from './chaos-plan.js';

/** Requests handed to the browser at once; it runs about six of them in parallel per server. */
const IN_FLIGHT = 20;

/**
 * Sends one chaos plan to a new company and compares the outcome with what the plan expects.
 * `onStart` gets the plan and the company; `onDelivery` runs after each answer.
 */
export async function runChaos({ onStart, onDelivery }) {
  const runId = crypto.randomUUID().slice(0, 6);
  const plan = planChaos(runId);
  const company = await createCompany(`Chaos ${runId}`, FUNDING_CENTS);
  onStart(plan, company.id);

  let duplicates = 0;
  const queue = plan.deliveries.values();
  async function work() {
    for (const delivery of queue) {
      const status = await sendEvent({
        ...delivery,
        company_id: company.id,
        currency: 'USD',
        occurred_at: '2026-12-22T10:00:00Z',
      });
      if (status === 'duplicate') duplicates += 1;
      onDelivery(delivery, status);
    }
  }
  await Promise.all(Array.from({ length: IN_FLIGHT }, work));

  const [balance, invariants] = await Promise.all([readBalance(company.id), readInvariants()]);
  return {
    expected: plan.expected,
    actual: { ...balance, duplicates },
    invariantsHold: invariants.ok,
  };
}
