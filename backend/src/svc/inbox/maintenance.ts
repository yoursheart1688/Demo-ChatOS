// Inbox-service: việc dọn dữ liệu chạy 1 lần sau khi cập nhật (sửa SĐT AI đọc sai, làm lại tóm tắt).
import { query } from '../../db.js';
import { fixAiPhones } from '../customer/index.js';
import { listConversationIds } from './conversation.js';
import { refreshSummary } from './summary.js';

// One-off clean-up so every existing conversation gets the same behaviour as new ones:
//  1. phones the AI extracted with the old regex (e.g. dates like "2026-12-20" -> "+20261220") are re-checked;
//     invalid AI-filled phones are cleared so staff/AI can fill a real one (staff-entered phones are never touched);
//  2. every conversation summary is rebuilt with the current Vietnamese summary rules.
// Runs once per version key (tracked in hostia_migrations), in the background, without blocking start-up.
const KEY = 'backfill-2026-11-28-v1';

export async function runBackfillOnce(log: (msg: string) => void = console.log) {
  const done = await query('select 1 from public.hostia_migrations where name=$1', [KEY]);
  if (done.rows.length) return { skipped: true };

  const phonesCleared = await fixAiPhones();

  let summaries = 0,
    failed = 0;
  for (const id of await listConversationIds()) {
    try {
      await refreshSummary(id);
      summaries += 1;
    } catch {
      failed += 1;
    }
  }

  await query('insert into public.hostia_migrations(name) values($1) on conflict do nothing', [KEY]);
  log(
    `Backfill ${KEY}: ${phonesCleared} AI phone(s) fixed, ${summaries} summaries rebuilt, ${failed} failed`,
  );
  return { phonesCleared, summaries, failed };
}
