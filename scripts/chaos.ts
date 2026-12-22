// `npm run chaos`: proves a running server right under duplicated, shuffled, concurrent events
// (SPEC A10). It only adds data, through the API. Exits 0 on PASS and 1 on anything else.
import { z } from 'zod';
import { parseOptions, USAGE } from './chaos/options.ts';
import { formatReport } from './chaos/report.ts';
import { type ChaosOptions, runChaos } from './chaos/run.ts';

function readOptions(): ChaosOptions | undefined {
  try {
    return parseOptions(process.argv.slice(2), process.env);
  } catch (error) {
    console.error(error instanceof z.ZodError ? z.prettifyError(error) : String(error));
    console.error(USAGE);
    return undefined;
  }
}

process.exitCode = 1;
const options = readOptions();
if (options !== undefined) {
  const result = await runChaos(options);
  console.log(formatReport(result).join('\n'));
  if (result.failures.length === 0) process.exitCode = 0;
}
