import type { FastifyInstance } from "fastify";

export type PingDatabase = () => Promise<boolean>;

const HEALTHY = { status: "ok", database: "up" } as const;
const DEGRADED = { status: "degraded", database: "down" } as const;

export function registerHealthRoute(app: FastifyInstance, pingDatabase: PingDatabase): void {
  app.get("/health", async (_request, reply) => {
    // A rejected ping counts as "down" too, so no error detail can reach the default handler.
    const databaseUp = await pingDatabase().catch(() => false);
    return databaseUp ? reply.code(200).send(HEALTHY) : reply.code(503).send(DEGRADED);
  });
}
