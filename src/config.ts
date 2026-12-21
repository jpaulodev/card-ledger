import { z } from "zod";

const ConfigSchema = z.object({
  DATABASE_URL: z.string().url().default("postgres://ledger:ledger@localhost:5433/ledger"),
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
});

export type Config = z.infer<typeof ConfigSchema>;

/** Parses configuration from environment variables, failing fast on invalid values. */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return ConfigSchema.parse(env);
}
