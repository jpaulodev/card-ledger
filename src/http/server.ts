import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import { type PingDatabase, registerHealthRoute } from './routes/health.ts';

export interface ServerDeps {
  pingDatabase: PingDatabase;
  logger?: FastifyServerOptions['logger'];
}

/** Builds the HTTP app without listening, so tests can drive it with `app.inject()`. */
export function buildServer(deps: ServerDeps): FastifyInstance {
  const app = Fastify({ logger: deps.logger ?? false });
  registerHealthRoute(app, deps.pingDatabase);
  return app;
}
