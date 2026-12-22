import type { FastifyInstance } from 'fastify';
import type { ListCompanies, ListCompanyTransactions } from '../../ledger/listings.ts';
import { CompanyParams } from '../schemas.ts';

export function registerListingRoutes(
  app: FastifyInstance,
  listCompanies: ListCompanies,
  listCompanyTransactions: ListCompanyTransactions,
): void {
  app.get('/companies', async (_request, reply) => {
    const companies = await listCompanies();
    return reply.code(200).send({
      companies: companies.map((company) => ({
        id: company.id,
        name: company.name,
        created_at: company.createdAt.toISOString(),
      })),
    });
  });

  app.get('/companies/:id/transactions', async (request, reply) => {
    const params = CompanyParams.safeParse(request.params);
    const transactions = params.success ? await listCompanyTransactions(params.data.id) : null;
    if (transactions === null) return reply.code(404).send({ error: 'company_not_found' });

    return reply.code(200).send({
      transactions: transactions.map((transaction) => ({
        network_transaction_id: transaction.networkTransactionId,
        created_at: transaction.createdAt.toISOString(),
        event_count: transaction.eventCount,
        position: {
          hold_cents: transaction.projection.holdCents,
          posted_cents: transaction.projection.postedCents,
        },
        anomalies: transaction.projection.anomalies,
      })),
    });
  });
}
