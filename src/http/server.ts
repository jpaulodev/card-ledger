import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { GetCompanyBalance } from '../ledger/balances.ts';
import type { CreateCompany } from '../ledger/companies.ts';
import type { IngestEvent } from '../ledger/ingest.ts';
import type { CheckInvariants } from '../ledger/invariants.ts';
import type { ListCompanies, ListCompanyTransactions } from '../ledger/listings.ts';
import type { GetTransactionDetail } from '../ledger/transactions.ts';
import { registerCompanyRoutes } from './routes/companies.ts';
import { registerEventRoutes } from './routes/events.ts';
import { type PingDatabase, registerHealthRoute } from './routes/health.ts';
import { registerInvariantsRoute } from './routes/invariants.ts';
import { registerListingRoutes } from './routes/listings.ts';
import { registerPageRoutes } from './routes/page.ts';
import { registerTransactionRoutes } from './routes/transactions.ts';

export interface ServerDeps {
  pingDatabase: PingDatabase;
  createCompany: CreateCompany;
  getCompanyBalance: GetCompanyBalance;
  ingestEvent: IngestEvent;
  checkInvariants: CheckInvariants;
  getTransactionDetail: GetTransactionDetail;
  listCompanies: ListCompanies;
  listCompanyTransactions: ListCompanyTransactions;
  logger?: FastifyServerOptions['logger'];
}

/** Builds the HTTP app without listening, so tests can drive it with `app.inject()`. */
export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({
    logger: deps.logger ?? false,
    // Above Node's own header limit, so a malformed id of any length reaches its route's 404
    // instead of the router's (which kicks in at 100 characters by default).
    routerOptions: { maxParamLength: 16_384 },
  });

  // Fastify's default handler echoes `error.message`, which for a database error carries SQL
  // details. Client errors raised by Fastify itself (bad JSON, unsupported media type) keep their
  // status; anything else is logged and answered with a bare 500.
  app.setErrorHandler((error, request, reply) => {
    const statusCode = error instanceof Error ? (error as { statusCode?: unknown }).statusCode : 0;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      const message = error instanceof Error ? error.message : 'bad request';
      return reply.code(statusCode).send({ error: 'bad_request', message });
    }
    request.log.error({ err: error }, 'unhandled error');
    return reply.code(500).send({ error: 'internal_error' });
  });

  registerHealthRoute(app, deps.pingDatabase);
  registerCompanyRoutes(app, deps.createCompany, deps.getCompanyBalance);
  registerEventRoutes(app, deps.ingestEvent);
  registerInvariantsRoute(app, deps.checkInvariants);
  registerTransactionRoutes(app, deps.getTransactionDetail);
  registerListingRoutes(app, deps.listCompanies, deps.listCompanyTransactions);
  registerPageRoutes(app);
  return app;
}
