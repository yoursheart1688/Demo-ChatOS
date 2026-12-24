import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const dbSource = fs.readFileSync(path.join(root, 'backend/src/db.ts'), 'utf8');
const migrationDir = path.join(root, 'backend/supabase/migrations');
const migrationFiles = fs.readdirSync(migrationDir).filter((name) => /^\d{4}_.+\.sql$/.test(name));
const missing = migrationFiles.filter((name) => !dbSource.includes(`'${name}'`));
const requiredFiles = [
  'backend/src/svc/tenant/tenant.ts',
  'backend/src/svc/tenant/routes.ts',
  'backend/src/shared/request-context.ts',
  'backend/src/shared/ai-limits.ts',
  'backend/src/shared/security.ts',
  'backend/src/shared/database-rate-limit.ts',
  'backend/src/svc/shipping/maps.ts',
  'backend/tests/maps.test.ts',
  'backend/src/shared/jobs.ts',
  'backend/src/worker.ts',
  'backend/src/cli/create-platform-admin.ts',
  'backend/src/cli/encrypt-channel-credentials.ts',
  'frontend/platform/index.html',
  'frontend/invite/index.html',
  'frontend/workspace/index.html',
  'frontend/workspace/workspace.js',
  'frontend/workspace/workspace.css',
  'docs/SAAS-OPERATIONS.md',
  'backend/supabase/migrations/0041_saas_security_hardening.sql',
  'backend/supabase/migrations/0042_outbox_dead_letters.sql',
  'backend/supabase/migrations/0043_outbox_lease_owner.sql',
  'backend/supabase/migrations/0044_tenant_rls_ai_delivery.sql',
  'backend/supabase/migrations/0045_fix_recursive_tenant_rls.sql',
  'backend/supabase/migrations/0046_runtime_reliability.sql',
  'backend/supabase/migrations/0047_expire_legacy_media.sql',
  'backend/supabase/migrations/0048_widget_async_actions.sql',
];
const absent = requiredFiles.filter((name) => !fs.existsSync(path.join(root, name)));
const packageJson = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const errors = [];
if (missing.length) errors.push(`Migration not registered in db.ts: ${missing.join(', ')}`);
if (absent.length) errors.push(`Required SaaS file missing: ${absent.join(', ')}`);
const render = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
if (!render.includes('name: chatos-worker') || !render.includes('type: worker')) errors.push('Render worker service is not configured.');
const workflow = fs.readFileSync(path.join(root, '.github/workflows/ci-cd.yml'), 'utf8');
if (!workflow.includes('RENDER_WORKER_DEPLOY_HOOK_URL')) errors.push('CI/CD worker deploy hook is not configured.');
if (!workflow.includes('npm run check:architecture')) errors.push('CI/CD must run the architecture check.');
if (!workflow.includes('npm run check:saas:contract')) errors.push('CI/CD must validate the SaaS API contract.');
if (!dbSource.includes("'0042_outbox_dead_letters.sql'")) errors.push('Outbox dead-letter migration is not registered.');
if (!dbSource.includes("'0043_outbox_lease_owner.sql'")) errors.push('Outbox lease-owner migration is not registered.');
if (!dbSource.includes("'0044_tenant_rls_ai_delivery.sql'")) errors.push('Tenant RLS and AI delivery migration is not registered.');
if (!dbSource.includes("'0045_fix_recursive_tenant_rls.sql'")) errors.push('Recursive tenant RLS repair migration is not registered.');
if (!dbSource.includes("'0046_runtime_reliability.sql'")) errors.push('Runtime reliability migration is not registered.');
if (!dbSource.includes("'0047_expire_legacy_media.sql'")) errors.push('Legacy media expiry migration is not registered.');
if (!dbSource.includes("'0048_widget_async_actions.sql'")) errors.push('Widget action persistence migration is not registered.');
const jobsSource = fs.readFileSync(path.join(root, 'backend/src/shared/jobs.ts'), 'utf8');
if (!jobsSource.includes('locked_by=$2') || !jobsSource.includes('locked_by=$4')) errors.push('Outbox acknowledgement/retry must verify worker lease ownership.');
if (!render.includes('key: CHANNEL_CREDENTIALS_ENCRYPTION_KEY')) errors.push('Render web service must configure the channel encryption key.');
if (!render.includes('key: ALLOWED_ORIGIN')) errors.push('Render web service must declare allowed CORS origins.');
if ((render.match(/plan: starter/g) || []).length < 2) errors.push('Both production web and worker services must use a paid always-on plan.');
const serverSource = fs.readFileSync(path.join(root, 'backend/src/server.ts'), 'utf8');
const tenantSource = fs.readFileSync(path.join(root, 'backend/src/svc/tenant/tenant.ts'), 'utf8');
const authSource = fs.readFileSync(path.join(root, 'backend/src/svc/auth/routes.ts'), 'utf8');
const staffAuthSource = fs.readFileSync(path.join(root, 'backend/src/svc/auth/staff-auth.ts'), 'utf8');
if (!tenantSource.includes('select id,username,email,password_hash,is_demo')) errors.push('Invitation acceptance must load the existing password hash before verifying the current password.');
if (!authSource.includes('subscription_inactive') || !staffAuthSource.includes('subscription_active')) errors.push('Tenant write routes must enforce subscription entitlement from the current organization subscription.');
const normalizedStaffAuth = staffAuthSource.replace(/\s+/g, '');
if (!normalizedStaffAuth.includes('chosen.subscription_status,chosen.subscription_active')) errors.push('Session context must project subscription status and active entitlement from the organization subscription.');
const authTests = fs.readFileSync(path.join(root, 'backend/tests/auth.test.ts'), 'utf8');
if (!authTests.includes('tenant.subscription_active).toBe(true)')) errors.push('Auth regression tests must assert that an active subscription remains writable.');
const tenantRoutesSource = fs.readFileSync(path.join(root, 'backend/src/svc/tenant/routes.ts'), 'utf8');
const tenantServiceSource = fs.readFileSync(path.join(root, 'backend/src/svc/tenant/tenant.ts'), 'utf8');
const migration44 = fs.readFileSync(path.join(root, 'backend/supabase/migrations/0044_tenant_rls_ai_delivery.sql'), 'utf8');
const migration45 = fs.readFileSync(path.join(root, 'backend/supabase/migrations/0045_fix_recursive_tenant_rls.sql'), 'utf8');
const pipelineSource = fs.readFileSync(path.join(root, 'backend/src/svc/inbox/pipeline.ts'), 'utf8');
if (!migration44.includes('FORCE ROW LEVEL SECURITY') || !migration44.includes('CREATE ROLE chatos_app')) errors.push('Tenant database RLS and restricted runtime role are missing.');
if (!migration44.includes('ai_usage_events') || !migration44.includes('ai_budgets')) errors.push('AI usage ledger or per-tenant budget table is missing.');
const organizationPropertiesPolicy = migration45.split('CREATE POLICY chatos_tenant_isolation ON svc_tenant.organization_properties')[1] || '';
if (!organizationPropertiesPolicy || organizationPropertiesPolicy.includes('svc_shop.properties')) errors.push('organization_properties RLS must not query properties (recursive RLS dependency).');
if (!tenantServiceSource.includes("runWithTenantContext({ source: 'widget', widgetKey: key }") || !tenantServiceSource.includes("runWithTenantContext({ source: 'system' }")) errors.push('Widget property lookup must resolve the organization map in a separate trusted context.');
if (!serverSource.includes("runWithTenantContext({ source: 'system' }, () => getPropertyBySlug") && !serverSource.includes("runWithTenantContext({ source: 'system' }, () =>\n    getPropertyBySlug")) errors.push('Server bootstrap property lookup must use trusted system context under RLS.');
if (!serverSource.includes("runWithTenantContext({ source: 'system' }, () => findMedia")) errors.push('Public media capability lookup must explicitly use trusted system context.');
if (!serverSource.includes("runWithTenantContext({ source: 'system' }, () => seedInbox")) errors.push('Development demo seed must use trusted system context.');
if (!serverSource.includes("runWithTenantContext({ source: 'system' }, () => m.runBackfillOnce")) errors.push('Background startup backfill must use trusted system context.');
if (!dbSource.includes('SET LOCAL ROLE chatos_app') || !dbSource.includes("set_config('app.property_id'")) errors.push('PostgreSQL tenant context is not applied at transaction scope.');
if (!pipelineSource.includes('inbox.message.received') || !pipelineSource.includes('inbox.deliver-outbound')) errors.push('Inbound/outbound delivery must use transactional outbox and durable jobs.');
const workerDomainSource = fs.readFileSync(path.join(root, 'backend/src/worker.ts'), 'utf8');
if (!workerDomainSource.includes("onDomainEvent('inbox.message.received'")) errors.push('Inbound outbox event must have a durable consumer.');
if (!workerDomainSource.includes('persistRealtimeEvent') || !workerDomainSource.includes('outbox:${event.id}:message.created')) errors.push('Inbound realtime projection must be persisted idempotently by its outbox consumer.');
if (!workerDomainSource.includes("registerJobHandler('channel.accept-inbound'")) errors.push('Verified channel webhooks must be acknowledged only after a durable inbound job is queued.');
const channelRoutesSource = fs.readFileSync(path.join(root, 'backend/src/svc/channel/routes.ts'), 'utf8');
if (!channelRoutesSource.includes('enqueueInbound(event)') || channelRoutesSource.includes('processInbound(event')) errors.push('Channel webhooks must enqueue normalized inbound events instead of running message/AI work in the HTTP request.');
if (!fs.readFileSync(path.join(root, 'backend/src/shared/jobs.ts'), 'utf8').includes('conversationKey')) errors.push('Inbound webhook acceptance jobs must be serialized per external conversation.');
if (!workerDomainSource.includes("registerJobHandler('inbox.apply-reaction'")) errors.push('Webhook reactions must be processed by a durable job consumer.');
if (!workerDomainSource.includes('purgeExpiredMedia')) errors.push('Expired media cleanup worker is missing.');
const rateLimitSource = fs.readFileSync(path.join(root, 'backend/src/shared/database-rate-limit.ts'), 'utf8');
if (!rateLimitSource.includes('rate_limit_buckets') || !authSource.includes('distributedRateLimit') || !tenantRoutesSource.includes('distributedRateLimit')) errors.push('Distributed database-backed rate limiting is missing from public/auth routes.');
if (!serverSource.includes('isTenantWidgetOrigin') || !fs.readFileSync(path.join(root, 'backend/src/svc/inbox/widget-routes.ts'), 'utf8').includes('allowed_origins')) errors.push('Tenant-specific widget origin CORS enforcement is missing.');
const mediaSource = fs.readFileSync(path.join(root, 'backend/src/svc/inbox/media.ts'), 'utf8');
if (!mediaSource.includes('expires_at>now()') || !mediaSource.includes('revoked_at')) errors.push('Media URL expiry/revocation is missing.');
const legacyMediaMigration = fs.readFileSync(path.join(root, 'backend/supabase/migrations/0047_expire_legacy_media.sql'), 'utf8');
const widgetActionsMigration = fs.readFileSync(path.join(root, 'backend/supabase/migrations/0048_widget_async_actions.sql'), 'utf8');
if (!widgetActionsMigration.includes('assistant_action') || !widgetActionsMigration.includes('assistant_action_at')) errors.push('Widget action persistence migration is incomplete.');
if (!legacyMediaMigration.includes("created_at + interval '365 days'")) errors.push('Legacy media records must receive a finite expiry.');
const zaloSource = fs.readFileSync(path.join(root, 'backend/src/svc/channel/zalo.ts'), 'utf8');
if (!zaloSource.includes('account.app_id') || !zaloSource.includes('maxSkewMs')) errors.push('Zalo webhook app identity and timestamp replay protection are missing.');
if (!pipelineSource.includes("delivery_status='unknown'") || !pipelineSource.includes('outbound_idempotency_key')) errors.push('Ambiguous outbound delivery must be reconciled and idempotent.');
if (!migration44.includes("FOR SELECT") || !migration44.includes("FOR ALL") || !migration44.includes('staff_users.id')) errors.push('Staff identity RLS must separate tenant-scoped reads from system-only writes.');
if (!migration44.includes("'public','svc_shop','svc_order','svc_booking','svc_inbox','svc_customer','svc_channel','svc_ai'")) errors.push('RLS coverage must include legacy public tables and operational schemas.');
if (!pipelineSource.includes('provider-message') || !pipelineSource.includes('inbox.message.received') || !workerDomainSource.includes('inbox.process-inbound')) errors.push('Inbound replay protection must key provider message IDs and persist a transactional outbox hand-off to a durable processing job.');
const transcriptionSource = fs.readFileSync(path.join(root, 'backend/src/svc/inbox/transcribe.ts'), 'utf8');
const aiAgentSource = fs.readFileSync(path.join(root, 'backend/src/svc/ai/agent.ts'), 'utf8');
const aiLimitsSource = fs.readFileSync(path.join(root, 'backend/src/shared/ai-limits.ts'), 'utf8');
const mapSource = fs.readFileSync(path.join(root, 'backend/src/svc/shipping/maps.ts'), 'utf8');
const securitySource = fs.readFileSync(path.join(root, 'backend/src/shared/security.ts'), 'utf8');
const mapTests = fs.readFileSync(path.join(root, 'backend/tests/maps.test.ts'), 'utf8');
if (!transcriptionSource.includes("status: 'unknown'") || !aiAgentSource.includes("status: 'unknown'")) errors.push('Uncertain AI provider outcomes must remain non-retryable and visible in the usage ledger.');
if (!dbSource.includes('postgresRlsReady = !!pool;') || !dbSource.includes("runWithTenantContext({ source: 'system' }")) errors.push('Post-RLS seed/bootstrap must run through the restricted role in trusted system context.');
if (!tenantServiceSource.includes('reserveAiOperationQuota') || !tenantServiceSource.includes('recordAiUsage')) errors.push('AI operation reservation and usage settlement are missing.');
if (!aiLimitsSource.includes('MAX_PROVIDER_ROUNDS_PER_REPLY = 5') || !aiAgentSource.includes('MAX_PROVIDER_ROUNDS_PER_REPLY') || !tenantServiceSource.includes('configuredMax * providerRounds') || !tenantServiceSource.includes("actualCost === null ? 'unknown' : 'settled'") || !tenantServiceSource.includes("typeof value === 'number'") && tenantServiceSource.includes('value >= 0')) errors.push('AI reply budget must reserve the maximum configured tool-call rounds and leave unpriced calls unknown.');
if (!tenantRoutesSource.includes('MAX_PROVIDER_ROUNDS_PER_REPLY')) errors.push('AI budget API must report the full maximum reply reservation.');
if (!zaloSource.includes('timestamp.length === 10 ? timestampValue * 1000')) errors.push('Zalo epoch-second timestamps must be normalized to milliseconds.');
if (!mapSource.includes('isGoogleMapsUrl') || !mapSource.includes('fetchSafeExternalRedirect') || !securitySource.includes('fetchSafeExternalRedirect')) errors.push('Google Maps short-link expansion must validate allowlisted hosts and pin DNS to public IPs.');
if (!mapTests.includes('google.com@127.0.0.1') || !mapTests.includes('google.com.evil.example')) errors.push('Google Maps URL validation needs regression tests for deceptive hostnames.');
if (!tenantRoutesSource.includes('select id from svc_tenant.organizations where id=$1 for update')) errors.push('Owner membership changes must serialize on the organization row.');
if (!tenantRoutesSource.includes("when $3='active' then now()+interval '1 month'")) errors.push('Reactivating a subscription must establish a fresh billing period.');
if (!tenantServiceSource.includes('const existingByEmail =') || !tenantServiceSource.includes('const usernameOwner =')) errors.push('Invitation acceptance must check email and username collisions independently.');
if (!serverSource.includes("app.get('/workspace'")) errors.push('Workspace frontend route is missing.');
for (const script of ['worker', 'admin:create', 'admin:encrypt-channel-credentials', 'typecheck', 'test', 'check:frontend', 'check:architecture', 'check:saas:contract']) {
  if (!packageJson.scripts[script]) errors.push(`Missing npm script: ${script}`);
}
const inboxRoutesSource = fs.readFileSync(path.join(root, 'backend/src/svc/inbox/routes.ts'), 'utf8');
const paymentRoutesSource = fs.readFileSync(path.join(root, 'backend/src/svc/payment/routes.ts'), 'utf8');
const aiRoutesSource = fs.readFileSync(path.join(root, 'backend/src/svc/ai/routes.ts'), 'utf8');
const conversationServiceSource = fs.readFileSync(path.join(root, 'backend/src/svc/inbox/conversation.ts'), 'utf8');
const workerSource = fs.readFileSync(path.join(root, 'backend/src/worker.ts'), 'utf8');
const renderSource = fs.readFileSync(path.join(root, 'render.yaml'), 'utf8');
const composeSource = fs.readFileSync(path.join(root, 'compose.yaml'), 'utf8');
const readRequiredTextFile = (relativePath) => {
  try {
    return fs.readFileSync(path.join(root, relativePath), 'utf8');
  } catch (error) {
    if (error?.code === 'ENOENT') {
      errors.push(`Required configuration example is missing: ${relativePath}. Restore and commit this file at the repository root.`);
      return '';
    }
    throw error;
  }
};
const envExampleSource = readRequiredTextFile('.env.example');
const dockerEnvExampleSource = readRequiredTextFile('.env.docker.example');
if ((renderSource.match(/key: LLM_BACKUP_MODEL/g) || []).length < 2) errors.push('Render web and worker must both receive the AI fallback model configuration.');
if (!composeSource.includes('GCP_API_KEY: ${GCP_API_KEY:-}') || !composeSource.includes('LLM_BACKUP_MODEL: ${LLM_BACKUP_MODEL:-}') || !composeSource.includes('AI_MODEL_PRICING_JSON: ${AI_MODEL_PRICING_JSON:-}')) errors.push('Docker API/worker environment must pass through Google AI key, fallback model and pricing configuration.');
if (envExampleSource && dockerEnvExampleSource && (!envExampleSource.includes('GCP_API_KEY=') || !envExampleSource.includes('LLM_BACKUP_MODEL=') || !dockerEnvExampleSource.includes('GCP_API_KEY=') || !dockerEnvExampleSource.includes('LLM_BACKUP_MODEL='))) errors.push('Environment examples must document Google AI and fallback model configuration.');
if (!inboxRoutesSource.includes('/api/v1/inbox/messages/:id/reconcile')) errors.push('Outbound reconciliation API is missing.');
if (!channelRoutesSource.includes('inboundMessageKey: keys.inboundMessageKey') || !workerSource.includes('legacyInboundIdentity') || !pipelineSource.includes('options.inboundMessageKey')) errors.push('Inbound jobs must persist and reuse one stable message idempotency key across worker retries.');
if (!workerSource.includes('Reservation expired during cleanup')) errors.push('Stale AI reservation cleanup is missing.');

const widgetSource = fs.readFileSync(path.join(root, 'frontend/widget/widget.ts'), 'utf8');
if (!widgetSource.includes('hostia_conversation:${key}') || !widgetSource.includes('hostia_external:${key}')) errors.push('Widget browser state must be isolated per public property key.');
if (!widgetSource.includes('hostia_pending:${key}') || !widgetSource.includes('PENDING_TTL_MS') || !widgetSource.includes('queueSend(message, externalMessageId, mine)')) errors.push('Widget must persist unacknowledged messages and replay them with the same idempotency key in send order.');
const widgetBundle = fs.readFileSync(path.join(root, 'frontend/public/widget.js'), 'utf8');
if (!widgetBundle.includes('hostia_pending:${key}') || !widgetBundle.includes('PENDING_TTL_MS') || !widgetBundle.includes('queueSend(message, externalMessageId, mine)')) errors.push('Built public widget bundle is stale relative to the TypeScript source pending-message outbox.');
if (!pipelineSource.includes('askMeteredModelJson') || !pipelineSource.includes("'contact_facts'") || !pipelineSource.includes("'cart_draft'") || !pipelineSource.includes('providerRounds: 3')) errors.push('Staff AI extraction/cart drafting must reserve and settle metered AI usage.');
if (!tenantServiceSource.includes('reserve_provider_rounds: providerRounds')) errors.push('AI usage reservations must persist the number of reserved provider rounds.');
if (!tenantServiceSource.includes("const hasExternalProvider = configuredProvider !== 'none' && configuredProvider !== 'mock'") || !tenantServiceSource.includes("row.hard_limit && hasExternalProvider")) errors.push('No-provider mock fallback must consume AI credits without reserving an external USD cost.');
const translationSource = fs.readFileSync(path.join(root, 'backend/src/svc/inbox/translation.ts'), 'utf8');
if (!(translationSource.indexOf('set translation_vi=$2') < translationSource.indexOf('inputTokens: Math.ceil(source.length / 4)'))) errors.push('Translation results must be persisted before usage settlement to avoid losing output on worker restart.');
if (!transcriptionSource.includes('jsonb_set(attachments') || !transcriptionSource.includes('persistUncertainTranscript')) errors.push('Audio transcription must persist per-attachment progress and surface uncertain partial results.');
const conversationSource = fs.readFileSync(path.join(root, 'backend/src/svc/inbox/conversation.ts'), 'utf8');
if (!pipelineSource.includes("error: 'transcription_uncertain'") || !pipelineSource.includes('Không thể xác nhận đầy đủ lời chép') || !conversationSource.includes("case when transcript like '%Không thể xác nhận đầy đủ lời chép%' then null")) errors.push('Uncertain partial voice transcripts must be escalated to staff and excluded from AI chat history.');
if (!widgetSource.includes('now - Number(item.createdAt) >= 0')) errors.push('Widget pending outbox must reject future-dated localStorage entries.');
if (!pipelineSource.includes('actionUpdated: false') || pipelineSource.includes("export async function sendStaffAttachment") && pipelineSource.slice(pipelineSource.indexOf('export async function sendStaffAttachment'), pipelineSource.indexOf('// AI tự học')).includes("set mode='ai'")) errors.push('Staff attachment delivery must not reference an undefined action flag or resume AI mode implicitly.');
if (!jobsSource.includes('outbound-lease-expired:') || !jobsSource.includes("then 'unknown' else 'failed'")) errors.push('Expired final outbound leases must transition sending messages to an explicit unknown state.');
if (!workerDomainSource.includes('claimJobs(id, 1, 60_000)') || !workerDomainSource.includes('claimOutbox(id, 1)')) errors.push('Worker must not pre-claim more jobs than it can lease/heartbeat with the configured small DB pool.');


if (!transcriptionSource.includes("direction='in' and role='guest'")) errors.push('Automatic transcription must only process incoming guest audio, not staff-sent audio.');
if (!aiAgentSource.includes('conversationStillAiControlled') || !aiAgentSource.includes("'learn_shorthand', 'book_table', 'create_order', 'handoff_to_human'")) errors.push('AI side-effect tools must verify that the conversation is still AI-controlled.');
if (!aiAgentSource.includes('if (i === MAX_PROVIDER_ROUNDS_PER_REPLY - 1) return stopBeforeToolLimit();') || !aiAgentSource.includes('const stopBeforeToolLimit = async () =>')) errors.push('AI tool execution must reserve the final provider round for a user-facing answer and avoid side effects at the tool limit.');
if (!pipelineSource.includes('row.staff_replied_after') || !pipelineSource.includes('AI reply cancelled because staff took over') || !pipelineSource.includes('sourceMessageId || null')) errors.push('Outbound delivery must cancel stale AI replies after staff takeover or a newer staff response.');
if (!aiAgentSource.includes('staff_replied_after') || !aiAgentSource.includes('ctx.messageId || null')) errors.push('AI side-effect tools must stop when staff has replied after the triggering guest message.');
if (!paymentRoutesSource.includes('withConversationLock(c.id') || !aiRoutesSource.includes('withConversationLock(c.id') || !conversationServiceSource.includes('return withConversationLock(c.id')) errors.push('Payment, knowledge-answer and web-channel staff sends must serialize against AI actions.');
if (!dbSource.includes('export async function withConversationLock') || !dbSource.includes('pg_advisory_lock(hashtextextended')) errors.push('Conversation state transitions must use a cross-process PostgreSQL advisory lock.');
if (!aiAgentSource.includes('withConversationLock(ctx?.conversation_id') || !inboxRoutesSource.includes('withConversationLock(req.params.id') || !inboxRoutesSource.includes('withConversationLock(conversation.id') || !pipelineSource.includes('withConversationLock(input.conversationId,') || !pipelineSource.includes('withConversationLock(conv.id,')) errors.push('AI tools, staff takeover/send, AI final enqueue and provider delivery must share the same conversation lock.');
const fnbTests = fs.readFileSync(path.join(root, 'backend/tests/fnb.test.ts'), 'utf8');
const channelTests = fs.readFileSync(path.join(root, 'backend/tests/channels.test.ts'), 'utf8');
if (!fnbTests.includes('không cho AI tạo đơn hoặc giữ bàn sau khi nhân viên tiếp quản hội thoại')) errors.push('AI handoff business-side-effect regression test is missing.');
if (!channelTests.includes('keeps the same durable key across worker retries but does not collapse separate identical messages')) errors.push('Inbound idempotency regression coverage for missing provider IDs/timestamps is missing.');
if (!channelTests.includes('payload.inboundMessageKey') || !channelTests.includes('inboundMessageKey: job.payload.inboundMessageKey')) errors.push('Webhook regression tests must assert the persisted inbound key is passed unchanged to the worker consumer.');
if (!channelTests.includes('AI handoff delivery race')) errors.push('Queued AI delivery handoff regression test is missing.');

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`Architecture checks passed: ${migrationFiles.length} migrations registered; tenant RLS, shared rate limits, tenant widget origins, media expiry, transactional webhook outbox, realtime and AI controls present.`);
