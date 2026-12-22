import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { GetCompanyBalance } from '../../ledger/balances.ts';
import type { CreateCompany } from '../../ledger/companies.ts';

const CreateCompanyBody = z.strictObject({
  // Postgres text cannot store U+0000; rejecting it here keeps it a 422 instead of a 500.
  // Length is counted in UTF-16 code units, which is never fewer than the DB CHECK's code points.
  name: z
    .string()
    .min(1)
    .max(200)
    .refine((name) => !name.includes('\u0000'), { message: 'name must not contain U+0000' }),
  // z.int() is bounded to the safe integer range, so cents never lose precision.
  initial_funding_cents: z.int().min(0),
});

const CompanyParams = z.object({ id: z.uuid() });

export function registerCompanyRoutes(
  app: FastifyInstance,
  createCompany: CreateCompany,
  getCompanyBalance: GetCompanyBalance,
): void {
  app.post('/companies', async (request, reply) => {
    const parsed = CreateCompanyBody.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(422).send({ error: 'invalid_payload', issues: parsed.error.issues });
    }

    const company = await createCompany({
      name: parsed.data.name,
      initialFundingCents: parsed.data.initial_funding_cents,
    });
    return reply.code(201).send({
      id: company.id,
      name: company.name,
      initial_funding_cents: company.initialFundingCents,
    });
  });

  app.get('/companies/:id/balance', async (request, reply) => {
    // A malformed id cannot belong to a company, so it gets the same answer as an unknown one.
    const params = CompanyParams.safeParse(request.params);
    const balance = params.success ? await getCompanyBalance(params.data.id) : null;
    if (balance === null) return reply.code(404).send({ error: 'company_not_found' });

    return reply.code(200).send({
      available_cents: balance.availableCents,
      pending_cents: balance.pendingCents,
      posted_cents: balance.postedCents,
    });
  });
}
