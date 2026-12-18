import { sql } from 'drizzle-orm';
import { connectDb, disconnectDb, getDb } from '../db/client';
import { loadEnv } from '../env';
import { StoryInput, storyLaunch } from './storyLaunch';

async function main() {
  const [mode, language, articleId, revision, db, ...extra] = process.argv.slice(2);
  if (extra.length || db !== '--target-database=gwj') throw new Error('Invalid Story arguments');
  const input = StoryInput.parse({ mode, language, articleId, revision });
  const env = loadEnv();
  await connectDb(env.DATABASE_URL);
  try {
    const [row] = await getDb().execute(sql`select current_database() as db`);
    if (row?.db !== 'gwj') throw new Error('Unexpected database');
    const result = await storyLaunch(env, input);
    process.stdout.write(`GWJ Story ${input.language} ${input.mode} ${JSON.stringify(result)}\n`);
  } finally {
    await disconnectDb();
  }
}
main().catch(() => {
  process.stderr.write('GWJ Story check stopped. Check arguments and service availability.\n');
  process.exitCode = 1;
});
