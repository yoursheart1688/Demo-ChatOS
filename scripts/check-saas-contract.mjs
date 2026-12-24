import fs from 'node:fs';

const routesFile = 'backend/src/svc/tenant/routes.ts';
const openApiFile = 'docs/openapi.yaml';
const routesSource = fs.readFileSync(routesFile, 'utf8');
const openApi = fs.readFileSync(openApiFile, 'utf8');
const pattern = /app\.(get|post|put|patch|delete)\('([^']+)'/g;
const missing = [];
let match;
let count = 0;
while ((match = pattern.exec(routesSource))) {
  const method = match[1];
  const codePath = match[2];
  const apiPath = codePath.replace(/:([A-Za-z0-9_]+)/g, '{$1}');
  const start = openApi.indexOf(`  ${apiPath}:`);
  if (start < 0) {
    missing.push(`${method.toUpperCase()} ${apiPath}: path missing from OpenAPI`);
    continue;
  }
  const nextPath = openApi.indexOf('\n  /', start + 1);
  const block = openApi.slice(start, nextPath < 0 ? openApi.length : nextPath);
  if (!new RegExp(`^    ${method}:`, 'm').test(block)) {
    missing.push(`${method.toUpperCase()} ${apiPath}: method missing from OpenAPI`);
    continue;
  }
  count += 1;
}
const acceptStart = openApi.indexOf('  /api/v1/invitations/accept:');
const nextPath = acceptStart < 0 ? -1 : openApi.indexOf('\n  /', acceptStart + 1);
const acceptBlock = acceptStart < 0 ? '' : openApi.slice(acceptStart, nextPath < 0 ? openApi.length : nextPath);
if (!/^      security: \[\]$/m.test(acceptBlock)) {
  missing.push('Public invitation-accept endpoint must be documented without staff-token authentication.');
}

const inboxOpenApiPath = openApi.indexOf('  /api/v1/inbox/messages/{messageId}/reconcile:');
if (inboxOpenApiPath < 0 || !openApi.slice(inboxOpenApiPath, openApi.indexOf('\n  /', inboxOpenApiPath + 1) < 0 ? openApi.length : openApi.indexOf('\n  /', inboxOpenApiPath + 1)).includes('    post:')) {
  missing.push('POST /api/v1/inbox/messages/{messageId}/reconcile: path/method missing from OpenAPI');
}
if (missing.length) {
  console.error(missing.join('\n'));
  process.exit(1);
}
console.log(`SaaS API contract check passed: ${count} tenant/platform route operations documented.`);
