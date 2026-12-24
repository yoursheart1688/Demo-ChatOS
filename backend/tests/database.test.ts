import { beforeAll, afterAll, it, expect } from 'vitest';
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs/promises';
let db: PGlite;
const query = (sql: string, params: any[] = []) => (db as any).query(sql, params);
beforeAll(async () => {
  db = new PGlite({ extensions: { vector, btree_gist, pgcrypto } });
  await db.exec(
    'create schema auth; create table auth.users(id uuid primary key); create function auth.uid() returns uuid language sql as $$ select null::uuid $$; create role authenticated;',
  );
  for (const f of (await fs.readdir('backend/supabase/migrations')).sort())
    await db.exec(await fs.readFile(`backend/supabase/migrations/${f}`, 'utf8'));
  await db.exec(await fs.readFile('backend/supabase/seed.sql', 'utf8'));
});
afterAll(async () => db.close());
it('chạy được mọi migration và dữ liệu mẫu; quán mẫu có tên', async () => {
  const shop = (await query('select name from svc_shop.properties limit 1')).rows[0];
  expect(shop?.name).toBeTruthy();
});
