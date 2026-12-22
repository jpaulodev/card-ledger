import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { GetTransactionDetail, TransactionDetail } from '../../ledger/transactions.ts';
import { NetworkId } from '../schemas.ts';

const TransactionParams = z.object({ networkTransactionId: NetworkId });

export function registerTransactionRoutes(
  app: FastifyInstance,
  getTransactionDetail: GetTransactionDetail,
): void {
  app.get('/transactions/:networkTransactionId', async (request, reply) => {
    // An id no event could have carried gets the same answer as an unknown one.
    const params = TransactionParams.safeParse(request.params);
    const detail = params.success
      ? await getTransactionDetail(params.data.networkTransactionId)
      : null;
    if (detail === null) return reply.code(404).send({ error: 'transaction_not_found' });

    return reply.code(200).send(toBody(detail));
  });
}

function toBody(detail: TransactionDetail) {
  return {
    network_transaction_id: detail.networkTransactionId,
    company_id: detail.companyId,
    position: {
      hold_cents: detail.projection.holdCents,
      posted_cents: detail.projection.postedCents,
    },
    anomalies: detail.projection.anomalies,
    events: detail.events.map((event) => ({
      event_id: event.eventId,
      type: event.type,
      amount_cents: event.amountCents,
      currency: event.currency,
      ...(event.type === 'capture' && { final: event.final }),
      occurred_at: event.occurredAt.toISOString(),
      received_at: event.receivedAt.toISOString(),
    })),
    transfers: detail.transfers.map((transfer) => ({
      id: transfer.id,
      from: transfer.from,
      to: transfer.to,
      amount_cents: transfer.amountCents,
      created_at: transfer.createdAt.toISOString(),
    })),
  };
}
