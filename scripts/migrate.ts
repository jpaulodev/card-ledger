// `npm run db:migrate [migrationsDir]`: applies pending migrations to DATABASE_URL.
import { loadConfig } from '../src/config.ts';
import { migrate } from '../src/db/migrate.ts';
import { createMigrationPool } from '../src/db/pool.ts';

const pool = createMigrationPool(loadConfig().DATABASE_URL);
try {
  const applied = await migrate(pool, process.argv[2]);
  console.log(applied.length > 0 ? `applied: ${applied.join(', ')}` : 'nothing to apply');
} catch (error) {
  console.error('migration failed:', error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
