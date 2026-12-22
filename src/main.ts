import type { FastifyInstance } from 'fastify';
import { loadConfig } from './config.ts';
import { createPool, pingDatabase } from './db/pool.ts';
import { buildServer } from './http/server.ts';
import { getCompanyBalance } from './ledger/balances.ts';
import { createCompany } from './ledger/companies.ts';
import { ingestEvent } from './ledger/ingest.ts';
import { checkInvariants } from './ledger/invariants.ts';
import { listCompanies, listCompanyTransactions } from './ledger/listings.ts';
import { getTransactionDetail } from './ledger/transactions.ts';

// Composition root: the only module that wires db and http together.
const config = loadConfig();

let app: FastifyInstance | undefined;
const pool = createPool(config.DATABASE_URL, (error) => {
  app?.log.warn({ err: error }, 'idle database client error');
});
app = buildServer({
  pingDatabase: () => pingDatabase(pool),
  createCompany: (input) => createCompany(pool, input),
  getCompanyBalance: (companyId) => getCompanyBalance(pool, companyId),
  ingestEvent: (event) => ingestEvent(pool, event),
  checkInvariants: () => checkInvariants(pool),
  getTransactionDetail: (networkTransactionId) => getTransactionDetail(pool, networkTransactionId),
  listCompanies: () => listCompanies(pool),
  listCompanyTransactions: (companyId) => listCompanyTransactions(pool, companyId),
  logger: true,
});
const server = app;

let shuttingDown = false;

async function shutdown(signal: NodeJS.Signals): Promise<void> {
  // A second signal during shutdown must not call pool.end() twice (it throws).
  if (shuttingDown) return;
  shuttingDown = true;
  server.log.info({ signal }, 'shutting down');
  try {
    // Fastify first: stop accepting connections and drain in-flight requests, then the pool.
    await server.close();
    await pool.end();
    process.exit(0);
  } catch (error) {
    server.log.error({ err: error }, 'shutdown failed');
    process.exit(1);
  }
}

process.on('SIGTERM', (signal) => void shutdown(signal));
process.on('SIGINT', (signal) => void shutdown(signal));

try {
  await server.listen({ port: config.PORT });
} catch (error) {
  server.log.error({ err: error }, 'failed to start');
  await pool.end();
  process.exit(1);
}
