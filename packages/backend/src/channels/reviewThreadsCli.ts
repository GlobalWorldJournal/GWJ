import { connectDb, disconnectDb, getDb } from '../db/client';
import { sql } from 'drizzle-orm';
import { loadEnv } from '../env';
import { ReviewInput, reviewThreads } from './reviewThreads';

async function main() {
  const [action, language, articleId, job, db, ...extra] = process.argv.slice(2);
  if (
    extra.length ||
    !job ||
    !/^\d+$/.test(job) ||
    db !== '--target-database=gwj' ||
    (action !== 'inspect' && action !== 'resume-rejected-400')
  )
    throw new Error('Invalid review arguments');
  const input = ReviewInput.parse({
    mode: action === 'inspect' ? 'inspect' : 'resume',
    language,
    articleId,
    jobId: Number(job),
  });
  const env = loadEnv();
  await connectDb(env.DATABASE_URL);
  try {
    const [row] = await getDb().execute(sql`select current_database() as db`);
    if (row?.db !== 'gwj') throw new Error('Unexpected database');
    const result = await reviewThreads(env, input);
    process.stdout.write(`Threads review: ${JSON.stringify(result)}\n`);
  } finally {
    await disconnectDb();
  }
}
main().catch(() => {
  process.stderr.write(
    'Threads review stopped. Check the arguments, service and profile before proceeding.\n',
  );
  process.exitCode = 1;
});
