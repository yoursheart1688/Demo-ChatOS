// One-time operational task: encrypt legacy plaintext channel credentials at rest.
// Run with a backup in place and CHANNEL_CREDENTIALS_ENCRYPTION_KEY configured.
import { closeDb, initDb, query, transaction } from '../db.js';
import { encryptSecret } from '../shared/secrets.js';
import { runWithTenantContext } from '../shared/request-context.js';

try { process.loadEnvFile(); } catch { /* environment can be supplied by the shell or secret manager */ }

async function main() {
  if (!process.env.DATABASE_URL && process.env.NODE_ENV === 'production')
    throw new Error('DATABASE_URL is required for production credential migration.');
  if (!process.env.CHANNEL_CREDENTIALS_ENCRYPTION_KEY)
    throw new Error('Set CHANNEL_CREDENTIALS_ENCRYPTION_KEY before encrypting channel credentials.');
  // Validate key size/encoding before selecting or changing any row.
  encryptSecret('preflight');
  await initDb();
  const rows = (await query<any>(
    `select id,access_token,app_secret,verify_token from svc_channel.channel_accounts
      where (access_token is not null and access_token not like 'enc:v1:%')
         or (app_secret is not null and app_secret not like 'enc:v1:%')
         or (verify_token is not null and verify_token not like 'enc:v1:%')`,
  )).rows;
  let changed = 0;
  const encryptLegacy = (value: unknown) =>
    value == null || String(value).startsWith('enc:v1:') ? value : encryptSecret(value);
  await transaction(async (run) => {
    for (const row of rows) {
      await run(
        `update svc_channel.channel_accounts
            set access_token=$2,app_secret=$3,verify_token=$4
          where id=$1`,
        [row.id, encryptLegacy(row.access_token), encryptLegacy(row.app_secret), encryptLegacy(row.verify_token)],
      );
      changed += 1;
    }
  });
  console.info(`Encrypted legacy credentials for ${changed} channel account(s). No credential values were printed.`);
}

runWithTenantContext({ source: 'system' }, () => main()).catch((error) => { console.error(error); process.exitCode = 1; }).finally(async () => { await closeDb().catch(() => {}); });
