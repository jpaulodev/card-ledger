import { randomInt } from 'node:crypto';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { loadConfig } from '../../src/config.ts';
import type { ChaosOptions } from './run.ts';

export const USAGE = `Usage: npm run chaos -- [--events <n>] [--seed <n>] [--url <base>]
  --events  unique events to send, 1 to 10000 (default 1000)
  --seed    0 to 4294967295 (default random)
  --url     scheme, host and port of the server (default http://localhost:$PORT, or port 3000)`;

const SEED_LIMIT = 2 ** 32;

function integer(min: number, max: number) {
  return z
    .string()
    .refine((text) => /^\d+$/.test(text) && Number(text) >= min && Number(text) <= max, {
      error: `must be an integer from ${min} to ${max}`,
    })
    .transform(Number);
}

const Flags = z.object({
  events: integer(1, 10_000).default(1000),
  seed: integer(0, SEED_LIMIT - 1).default(() => randomInt(SEED_LIMIT)),
  // The API lives at the root, so a path or a query can only be a mistake.
  url: z
    .url({ protocol: /^https?$/, error: 'must be an http or https URL' })
    .transform((text) => new URL(text))
    .refine((url) => url.href === `${url.origin}/`, { error: 'must be only scheme, host and port' })
    .transform((url) => url.origin)
    .optional(),
});

/** Throws on an unknown flag or an invalid value. */
export function parseOptions(args: string[], env: NodeJS.ProcessEnv): ChaosOptions {
  const { values } = parseArgs({
    args,
    options: { events: { type: 'string' }, seed: { type: 'string' }, url: { type: 'string' } },
  });
  const { events, seed, url } = Flags.parse(values);
  return { events, seed, url: url ?? `http://localhost:${loadConfig(env).PORT}` };
}
