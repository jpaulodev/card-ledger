import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { CreateCompany } from '../../ledger/companies.ts';

const CreateCompanyBody = z.strictObject({
  name: z.string().min(1).max(200),
  // z.int() is bounded to the safe integer range, so cents never lose precision.
  initial_funding_cents: z.int().min(0),
});

export function registerCompanyRoutes(app: FastifyInstance, createCompany: CreateCompany): void {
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
}
