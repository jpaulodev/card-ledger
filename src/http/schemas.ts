import { z } from 'zod';

/** An id assigned by the card network: `event_id` or `network_transaction_id`. */
// Postgres text cannot store U+0000; rejecting it here keeps it a client error instead of a 500.
export const NetworkId = z
  .string()
  .min(1)
  .max(200)
  .refine((id) => !id.includes('\u0000'), { message: 'must not contain U+0000' })
  // Unpaired surrogates all reach Postgres as U+FFFD, so different ids would become the same one.
  .refine((id) => id.isWellFormed(), { message: 'must be well-formed Unicode' });

/** A malformed id cannot belong to a company, so routes answer it like an unknown one. */
export const CompanyParams = z.object({ id: z.uuid() });
