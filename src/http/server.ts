import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { CreateCompany } from '../ledger/companies.ts';
import { registerCompanyRoutes } from './routes/companies.ts';
import { type PingDatabase, registerHealthRoute } from './routes/health.ts';

export interface ServerDeps {
  pingDatabase: PingDatabase;
  createCompany: CreateCompany;
  logger?: FastifyServerOptions['logger'];
}

/** Builds the HTTP app without listening, so tests can drive it with `app.inject()`. */
export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });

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
  registerCompanyRoutes(app, deps.createCompany);
  return app;
}
