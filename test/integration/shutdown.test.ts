import { type ChildProcess, spawn } from 'node:child_process';
import { once } from 'node:events';
import { createServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';

const TSX_BIN = 'node_modules/.bin/tsx';
const STARTUP_TIMEOUT_MS = 10_000;
const SHUTDOWN_TIMEOUT_MS = 5_000;

async function freePort(): Promise<number> {
  const server = createServer();
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  server.close();
  if (address === null || typeof address === 'string') {
    throw new Error('could not obtain a free port');
  }
  return address.port;
}

async function waitForHealth(port: number): Promise<Response> {
  const deadline = Date.now() + STARTUP_TIMEOUT_MS;
  while (Date.now() < deadline) {
    try {
      return await fetch(`http://127.0.0.1:${port}/health`);
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
  throw new Error(`server on port ${port} did not answer within ${STARTUP_TIMEOUT_MS} ms`);
}

// Spawns tsx directly (not `npm start`) so signals reach the process under test.
function startServer(port: number): ChildProcess {
  return spawn(TSX_BIN, ['src/main.ts'], {
    env: { ...process.env, PORT: String(port) },
    stdio: 'ignore',
  });
}

async function exitCodeWithin(child: ChildProcess, timeoutMs: number): Promise<number | null> {
  const timeout = new Promise<never>((_, reject) =>
    setTimeout(() => reject(new Error(`process did not exit within ${timeoutMs} ms`)), timeoutMs),
  );
  const [code] = (await Promise.race([once(child, 'exit'), timeout])) as [number | null];
  return code;
}

describe('server process', () => {
  let child: ChildProcess | undefined;

  // SIGTERM, not SIGKILL: tsx forwards catchable signals to its node child, but a SIGKILL on
  // the tsx wrapper would orphan the child server still listening on the port.
  afterEach(async () => {
    if (child !== undefined && child.exitCode === null && child.signalCode === null) {
      child.kill('SIGTERM');
      await exitCodeWithin(child, SHUTDOWN_TIMEOUT_MS);
    }
    child = undefined;
  });

  it('AC4: started process serves GET /health on PORT', async () => {
    const port = await freePort();
    child = startServer(port);

    const response = await waitForHealth(port);

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ status: 'ok', database: 'up' });
  }, 15_000);

  for (const signal of ['SIGTERM', 'SIGINT'] as const) {
    it(`AC5: ${signal} closes server and pool and exits 0`, async () => {
      const port = await freePort();
      child = startServer(port);
      await waitForHealth(port);

      child.kill(signal);
      const code = await exitCodeWithin(child, SHUTDOWN_TIMEOUT_MS);

      expect(code).toBe(0);
      await expect(fetch(`http://127.0.0.1:${port}/health`)).rejects.toThrow();
    }, 20_000);
  }
});
