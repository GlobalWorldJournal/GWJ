import { sql } from 'drizzle-orm';
import { buildApp } from '../app';
import { connectDb, disconnectDb, getDb } from '../db/client';
import { loadEnv } from '../env';
import { ConflictError, NotFoundError } from '../errors';
import { articleService } from '../services/articleService';
import {
  planReview,
  reviewCommand,
  ReviewError,
  reviewFile,
  reviewPackage,
  selectReview,
  type Review,
} from './review';

export async function assertReviewDatabase() {
  const [row] = await getDb().execute(sql`select current_database() as db`);
  if (row?.db !== 'gwj') throw new ReviewError('Unexpected database');
}

async function check(row: Review) {
  try {
    const patch = planReview(row, await articleService.getById(row.id));
    const action = patch.correction ? 'correct' : 'register existing correction';
    process.stdout.write(`${row.id} ${row.language} checked, would ${action}\n`);
  } catch (error) {
    if (!(error instanceof ReviewError || error instanceof NotFoundError)) throw error;
    process.stderr.write(`${row.id} ${error.message}\n`);
    process.exitCode = 1;
  }
}

async function main() {
  const command = reviewCommand(process.argv.slice(2));
  const file = command.stdin ? Bun.stdin : Bun.file(reviewFile);
  const rows = reviewPackage.parse(await file.json());
  const selected = command.id ? selectReview(rows, command.id) : undefined;
  const env = loadEnv();
  await connectDb(env.DATABASE_URL);
  try {
    await assertReviewDatabase();
    if (command.mode === 'check') {
      for (const row of selected ? [selected] : rows) await check(row);
      return;
    }
    if (!selected) throw new ReviewError('One article ID is required');
    // Register the same distribution planner as the server. Only the server
    // starts the HTTP listener, delivery workers and scheduler.
    const { stopChannels } = buildApp(env);
    try {
      const current = await articleService.getById(selected.id);
      const patch = planReview(selected, current);
      const saved = await articleService.update(selected.id, patch, 'editorial-review');
      process.stdout.write(`${saved.id} ${saved.language} saved ${saved.updatedAt}\n`);
    } finally {
      stopChannels();
    }
  } finally {
    await disconnectDb();
  }
}

if (import.meta.main) {
  main().catch((error: unknown) => {
    const reason =
      error instanceof ReviewError ||
      error instanceof ConflictError ||
      error instanceof NotFoundError
        ? error.message
        : 'Check the package, configuration and service availability.';
    process.stderr.write(`Editorial review stopped. ${reason}\n`);
    process.exitCode = 1;
  });
}
