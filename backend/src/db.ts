// Kết nối database: Postgres (Supabase) khi có DATABASE_URL, PGlite khi chạy trên máy.
// Khởi động: chạy lần lượt các migration trong backend/supabase/migrations (danh sách bên dưới), rồi seed.sql một lần.
// Thêm migration mới: tạo file 00NN_ten.sql và thêm tên vào danh sách.
import { PGlite } from '@electric-sql/pglite';
import { vector } from '@electric-sql/pglite/vector';
import { btree_gist } from '@electric-sql/pglite/contrib/btree_gist';
import { pgcrypto } from '@electric-sql/pglite/contrib/pgcrypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { readFileSync, rmSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import pg from 'pg';
import { currentTenantContext, runWithTenantContext } from './shared/request-context.js';

const root = process.cwd();
const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const migrationsRoot = path.join(backendRoot, 'supabase', 'migrations');
const seedPath = path.join(backendRoot, 'supabase', 'seed.sql');
// Khoá DB: mỗi thư mục PGlite chỉ cho MỘT tiến trình mở. Hai server cùng mở một DB (vd. còn sót "npm run dev" cũ)
// là cách nhanh nhất làm hỏng DB — server thứ hai sẽ dừng ngay và báo rõ thay vì âm thầm ghi đè.
async function lockDataDir(dataDir: string) {
  const lock = dataDir.replace(/[\\/]+$/, '') + '.lock';
  const createLock = async () => {
    let file: Awaited<ReturnType<typeof fs.open>>;
    try {
      file = await fs.open(lock, 'wx', 0o600);
    } catch (error: any) {
      if (error.code === 'EEXIST') return false;
      throw error;
    }
    try {
      await file.writeFile(String(process.pid));
      await file.sync();
    } catch (error) {
      await fs.rm(lock, { force: true });
      throw error;
    } finally {
      await file.close();
    }
    process.once('exit', () => {
      try {
        if (Number(readFileSync(lock, 'utf8')) === process.pid) rmSync(lock);
      } catch {
        /* lock đã được dọn hoặc không còn thuộc tiến trình này */
      }
    });
    return true;
  };

  if (await createLock()) return;

  let owner = 0;
  try {
    owner = Number(await fs.readFile(lock, 'utf8'));
  } catch (error: any) {
    if (error.code !== 'ENOENT') throw error;
  }
  if (owner === process.pid) return;

  if (owner) {
    let alive = true;
    try {
      process.kill(owner, 0);
    } catch (error: any) {
      alive = error.code === 'EPERM';
    }
    if (alive)
      throw Object.assign(
        new Error(
          `DB ${dataDir} đang được tiến trình ${owner} dùng. Tắt server kia trước (Ctrl+C) rồi chạy lại.`,
        ),
        { code: 'DB_LOCKED' },
      );
  }

  await fs.rm(lock, { force: true });
  if (!(await createLock()))
    throw Object.assign(new Error(`DB ${dataDir} vừa được tiến trình khác mở.`), { code: 'DB_LOCKED' });
}

let local: PGlite | undefined;
let pool: pg.Pool | undefined;
let lockPool: pg.Pool | undefined;
let initialization: Promise<void> | undefined;
let postgresRlsReady = false;

async function applyPostgresContext(client: pg.PoolClient) {
  if (!postgresRlsReady) return;
  const context = currentTenantContext();
  await client.query('SET LOCAL ROLE chatos_app');
  await client.query(
    `select set_config('app.property_id',$1,true),
            set_config('app.organization_id',$2,true),
            set_config('app.user_id',$3,true),
            set_config('app.is_platform_admin',$4,true),
            set_config('app.is_system',$5,true),
            set_config('app.widget_key',$6,true),
            set_config('app.role',$7,true)`,
    [context?.propertyId || '', context?.organizationId || '', context?.userId || '',
      context?.isPlatformAdmin ? 'true' : 'false', context?.source === 'system' ? 'true' : 'false', context?.widgetKey || '', context?.role || ''],
  );
}
export function usesPostgres() {
  return !!pool;
}
export function databaseSslOptions(connectionString: string) {
  const url = new URL(connectionString);
  const hostname = url.hostname.replace(/^\[|\]$/g, '');
  if (['localhost', '127.0.0.1', '::1'].includes(hostname)) return undefined;

  const caFile = process.env.DATABASE_SSL_CA_FILE;
  const caBase64 = String(process.env.DATABASE_SSL_CA_BASE64 || '').replace(/\s+/g, '');
  if (caFile && caBase64)
    throw new Error('Chỉ cấu hình một trong DATABASE_SSL_CA_FILE hoặc DATABASE_SSL_CA_BASE64.');

  let ca: string | undefined;
  if (caFile) {
    ca = readFileSync(caFile, 'utf8');
  } else if (caBase64) {
    const bytes = Buffer.from(caBase64, 'base64');
    ca = bytes.toString('utf8');
    if (bytes.toString('base64') !== caBase64 || !ca.includes('-----BEGIN CERTIFICATE-----'))
      throw new Error('DATABASE_SSL_CA_BASE64 phải là chứng chỉ CA PEM được mã hóa Base64 hợp lệ.');
  }

  // Mặc định xác minh CA + hostname bằng trust store của Node; có thể bổ sung CA riêng của Supabase.
  return { rejectUnauthorized: true, ...(ca ? { ca } : {}) };
}
function openPool(connectionString: string) {
  // Trả số và ngày giống hệt PGlite (pg mặc định trả bigint dạng chữ, ngày theo giờ máy)
  pg.types.setTypeParser(20, Number);
  pg.types.setTypeParser(1082, (v) => new Date(v + 'T00:00:00Z'));
  const url = new URL(connectionString);
  // SSL do databaseSslOptions quản lý; không để chuỗi kết nối ghi đè cấu hình xác minh chứng chỉ.
  url.searchParams.delete('sslmode');
  url.searchParams.delete('sslrootcert');
  // Supabase Free giới hạn số kết nối nên giữ pool nhỏ.
  const p = new pg.Pool({
    connectionString: url.toString(),
    max: 5,
    ssl: databaseSslOptions(connectionString),
  });
  p.on('error', (error) => console.error('Mất một kết nối Postgres (sẽ tự nối lại):', error.message)); // không có dòng này thì web sập khi DB ngắt kết nối
  return p;
}
function openConversationLockPool(connectionString: string) {
  const url = new URL(connectionString);
  url.searchParams.delete('sslmode');
  url.searchParams.delete('sslrootcert');
  const p = new pg.Pool({ connectionString: url.toString(), max: 2, ssl: databaseSslOptions(connectionString) });
  p.on('error', (error) => console.error('Conversation lock connection error:', error.message));
  return p;
}
export async function initDb(options: { memory?: boolean } = {}) {
  if (initialization) return initialization;
  if (local || pool) return;

  initialization = (async () => {
    let migrationLock: pg.PoolClient | null = null;
    let migrationSucceeded = false;
    try {
    if (process.env.DATABASE_URL && !options.memory) {
      pool = openPool(process.env.DATABASE_URL);
      lockPool = openConversationLockPool(process.env.DATABASE_URL);
      migrationLock = await pool.connect();
      await migrationLock.query('begin');
      await migrationLock.query('select pg_advisory_xact_lock(120032, 1)');
    } else {
      if (options.memory || process.env.PGLITE_MEMORY === '1')
        local = new PGlite({ extensions: { vector, btree_gist, pgcrypto } });
      else {
        const dataDir = process.env.PGLITE_DATA_DIR || path.join(root, '.data', 'pglite');
        await fs.mkdir(dataDir, { recursive: true });
        await lockDataDir(dataDir);
        local = new PGlite(dataDir, { extensions: { vector, btree_gist, pgcrypto } });
      }
    }
    // Supabase có sẵn auth.* và không cho sửa → chỉ tạo khi chưa có
    if (!(await query("select to_regclass('auth.users') as t")).rows[0].t)
      await query(
        `create schema if not exists auth; create table if not exists auth.users(id uuid primary key); create or replace function auth.uid() returns uuid language sql stable as $$ select null::uuid $$;`,
      );
    if (!(await query("select 1 from pg_roles where rolname='authenticated'")).rows.length)
      await query('create role authenticated');
    await query(
      'create table if not exists public.hostia_migrations(name text primary key, applied_at timestamptz not null default now())',
    );
    for (const name of [
      '0001_init.sql',
      '0002_phase1.sql',
      '0003_inbox.sql',
      '0004_inbox_actions.sql',
      '0005_integration.sql',
      '0006_agreement_audit.sql',
      '0007_deposit_send.sql',
      '0008_conversation_summaries.sql',
      '0009_deposit_send_repair.sql',
      '0010_payment_card_images.sql',
      '0011_media_files.sql',
      '0012_profile_stay_dates.sql',
      '0013_room_guests_companions.sql',
      '0014_review_and_owner_questions.sql',
      '0015_message_translation.sql',
      '0016_quick_replies.sql',
      '0017_voice_transcript.sql',
      '0018_profile_notes.sql',
      '0019_profile_integrated.sql',
      '0020_profile_integrated_backfill.sql',
      '0021_fnb.sql',
      '0022_needs_staff.sql',
      '0023_staff_notes.sql',
      '0024_shop_bank_mb.sql',
      '0025_shop_address_hcm.sql',
      '0026_order_delivery_km.sql',
      '0027_default_ship_fee.sql',
      '0028_rename_chatos.sql',
      '0029_message_actions.sql',
      '0030_files_in_db.sql',
      '0031_total_food_only.sql',
      '0032_ai_resume.sql',
      '0033_ai_shorthand.sql',
      '0034_staff_accounts.sql',
      '0035_shop_name.sql',
      '0036_service_schemas.sql',
      '0037_message_reactions.sql',
      '0038_guest_reactions.sql',
      '0039_staff_usernames.sql',
      '0040_saas_platform.sql',
      '0041_saas_security_hardening.sql',
      '0042_outbox_dead_letters.sql',
      '0043_outbox_lease_owner.sql',
      '0044_tenant_rls_ai_delivery.sql',
      '0045_fix_recursive_tenant_rls.sql',
      '0046_runtime_reliability.sql',
      '0047_expire_legacy_media.sql',
      '0048_widget_async_actions.sql',
    ]) {
      const exists = await query('select 1 from public.hostia_migrations where name=$1', [name]);
      if (!exists.rows.length) {
        await query(await fs.readFile(path.join(migrationsRoot, name), 'utf8'));
        await query('insert into public.hostia_migrations(name) values($1)', [name]);
      }
    }
    // Migration registry is an unscoped bootstrap table. All application seed data after
    // migrations 0044–0046 must run through the restricted role and trusted system context because
    // FORCE RLS is already active on tenant tables.
    postgresRlsReady = !!pool;
    const seedExists = await runWithTenantContext({ source: 'system' }, () =>
      query("select 1 from public.hostia_migrations where name='seed.sql'"),
    );
    if (!seedExists.rows.length) {
      await runWithTenantContext({ source: 'system' }, async () => {
        await query(await fs.readFile(seedPath, 'utf8'));
        await query("insert into public.hostia_migrations(name) values('seed.sql')");
      });
    }
    migrationSucceeded = true;
    } finally {
      if (migrationLock) {
        try {
          await migrationLock.query(migrationSucceeded ? 'commit' : 'rollback');
        } finally {
          migrationLock.release();
        }
      }
    }
  })();
  try {
    await initialization;
  } catch (error) {
    await closeDb().catch(() => {});
    throw error;
  } finally {
    initialization = undefined;
  }
}

export async function query<T extends pg.QueryResultRow = any>(
  sql: string,
  params: any[] = [],
): Promise<{ rows: T[]; rowCount: number }> {
  if (local) {
    if (!params.length && (sql.match(/;/g)?.length || 0) > 1) {
      const results = await local.exec(sql);
      const r = results.at(-1);
      return { rows: (r?.rows ?? []) as T[], rowCount: r?.affectedRows ?? 0 };
    }
    const r = await local.query<T>(sql, params);
    return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
  }
  if (pool) {
    if (!postgresRlsReady) {
      const r = await pool.query<T>(sql, params);
      return { rows: r.rows, rowCount: r.rowCount ?? 0 };
    }
    const client = await pool.connect();
    try {
      await client.query('begin');
      await applyPostgresContext(client);
      const r = await client.query<T>(sql, params);
      await client.query('commit');
      return { rows: r.rows, rowCount: r.rowCount ?? 0 };
    } catch (error) {
      try { await client.query('rollback'); } catch { /* giữ lỗi gốc */ }
      throw error;
    } finally {
      client.release();
    }
  }
  throw new Error('Database not initialized');
}

// Serialize state transitions and side effects for one conversation across API/worker processes.
// PostgreSQL uses a session advisory lock held on a dedicated pool client; PGlite uses a
// process-local keyed mutex (single-process development/test mode only).
const localConversationLocks = new Map<string, Promise<void>>();
export async function withConversationLock<T>(conversationId: string | number, fn: () => Promise<T>): Promise<T> {
  const key = `chatos:conversation:${String(conversationId)}`;
  if (pool) {
    if (!lockPool) throw new Error('Conversation lock pool is not initialized');
    const client = await lockPool.connect();
    let acquired = false;
    let destroyClient = false;
    try {
      await client.query('select pg_advisory_lock(hashtextextended($1, 0))', [key]);
      acquired = true;
      return await fn();
    } finally {
      if (acquired) {
        try { await client.query('select pg_advisory_unlock(hashtextextended($1, 0))', [key]); }
        catch (error) { console.error('Failed to release conversation advisory lock', error); destroyClient = true; }
      }
      client.release(destroyClient);
    }
  }
  if (!local) throw new Error('Database not initialized');
  const previous = localConversationLocks.get(key) || Promise.resolve();
  let release!: () => void;
  const current = new Promise<void>((resolve) => { release = resolve; });
  const queued = previous.then(() => current);
  localConversationLocks.set(key, queued);
  await previous;
  try { return await fn(); }
  finally {
    release();
    if (localConversationLocks.get(key) === queued) localConversationLocks.delete(key);
  }
}

export async function closeDb() {
  const localDb = local;
  const postgresPool = pool;
  const postgresLockPool = lockPool;
  local = undefined;
  pool = undefined;
  lockPool = undefined;
  postgresRlsReady = false;

  const errors: unknown[] = [];
  try {
    await localDb?.close();
  } catch (error) {
    errors.push(error);
  }
  try {
    await postgresPool?.end();
  } catch (error) {
    errors.push(error);
  }
  try {
    await postgresLockPool?.end();
  } catch (error) {
    errors.push(error);
  }
  if (errors.length) throw new AggregateError(errors, 'Failed to close database connections');
}
export async function transaction<T>(
  fn: (
    run: <R extends pg.QueryResultRow = any>(
      sql: string,
      params?: any[],
    ) => Promise<{ rows: R[]; rowCount: number }>,
  ) => Promise<T>,
): Promise<T> {
  if (local) {
    return local.transaction(async (tx) =>
      fn(async <T2 extends pg.QueryResultRow = any>(sql: string, params: any[] = []): Promise<any> => {
        const r = await tx.query<T2>(sql, params);
        return { rows: r.rows, rowCount: r.affectedRows ?? r.rows.length };
      }),
    );
  }
  if (pool) {
    const client = await pool.connect();
    try {
      await client.query('begin');
      await applyPostgresContext(client);
      const result = await fn(
        async <T2 extends pg.QueryResultRow = any>(sql: string, params: any[] = []) =>
          (await client.query<T2>(sql, params)) as any,
      );
      await client.query('commit');
      return result;
    } catch (error) {
      try {
        await client.query('rollback');
      } catch {
        // Giữ lỗi gốc của transaction; lỗi rollback không được che mất nguyên nhân thực sự.
      }
      throw error;
    } finally {
      client.release();
    }
  }
  throw new Error('Database not initialized');
}

export function isDbInitialized() { return !!(local || pool); }
