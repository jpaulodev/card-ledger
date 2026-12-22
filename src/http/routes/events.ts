import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { NetworkEvent } from '../../ledger/events.ts';
import type { IngestEvent } from '../../ledger/ingest.ts';

// Postgres text cannot store U+0000; rejecting it here keeps it a 422 instead of a 500.
const NetworkId = z
  .string()
  .min(1)
  .max(200)
  .refine((id) => !id.includes('\u0000'), { message: 'must not contain U+0000' })
  // Unpaired surrogates all reach Postgres as U+FFFD, so different ids would become the same one.
  .refine((id) => id.isWellFormed(), { message: 'must be well-formed Unicode' });

// Postgres rejects ISO years outside 0001-9999, and an offset can move the UTC year past either end.
const OccurredAt = z.iso
  .datetime({ offset: true })
  .refine(
    (value) => {
      const year = new Date(value).getUTCFullYear();
      return year >= 1 && year <= 9999;
    },
    { message: 'UTC year must be between 0001 and 9999' },
  )
  .transform((value) => new Date(value).toISOString());

const commonFields = {
  event_id: NetworkId,
  network_transaction_id: NetworkId,
  company_id: z.uuid().toLowerCase(),
  // z.int() is bounded to the safe integer range, so cents never lose precision.
  amount_cents: z.int().positive(),
  currency: z.literal('USD'),
  occurred_at: OccurredAt,
};

// Strict objects reject unknown fields, which includes `final` on anything but a capture.
const EventBody = z.discriminatedUnion('type', [
  z.strictObject({
    ...commonFields,
    type: z.literal('capture'),
    final: z.boolean().default(true),
  }),
  z.strictObject({ ...commonFields, type: z.enum(['authorization', 'reversal', 'refund']) }),
]);

export function registerEventRoutes(app: FastifyInstance, ingestEvent: IngestEvent): void {
  app.post('/events', async (request, reply) => {
    const parsed = EventBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ error: 'invalid_payload', issues: parsed.error.issues });
    }

    const event = toNetworkEvent(parsed.data);
    const outcome = await ingestEvent(event);
    switch (outcome) {
      case 'applied':
        return reply.code(201).send({ event_id: event.eventId, status: outcome });
      case 'duplicate':
        return reply.code(200).send({ event_id: event.eventId, status: outcome });
      case 'conflict':
        return reply.code(409).send({ error: 'event_conflict', event_id: event.eventId });
      case 'unknown_company':
      case 'company_mismatch':
      case 'amount_out_of_range':
        return reply.code(422).send({ error: outcome });
    }
  });
}

function toNetworkEvent(body: z.infer<typeof EventBody>): NetworkEvent {
  const common = {
    eventId: body.event_id,
    networkTransactionId: body.network_transaction_id,
    companyId: body.company_id,
    amountCents: body.amount_cents,
    currency: body.currency,
    occurredAt: body.occurred_at,
  };
  return body.type === 'capture'
    ? { ...common, type: body.type, final: body.final }
    : { ...common, type: body.type };
}
