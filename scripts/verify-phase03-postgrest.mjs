const required = (name) => {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing required environment variable: ${name}`);
  return value;
};

const projectUrl = required('PUBLIC_SUPABASE_URL').replace(/\/$/, '');
const publishableKey = required('PUBLIC_SUPABASE_PUBLISHABLE_KEY');
const impossibleId = '00000000-0000-0000-0000-000000000000';

function headers(token, extra = {}) {
  const result = { apikey: publishableKey, Accept: 'application/json', ...extra };
  const bearer = token ?? (publishableKey.startsWith('eyJ') ? publishableKey : null);
  if (bearer) result.Authorization = `Bearer ${bearer}`;
  return result;
}

async function request(path, { token, method = 'GET', body } = {}) {
  try {
    return await fetch(`${projectUrl}/rest/v1/${path}`, {
      method,
      headers: headers(token, body === undefined ? {} : { 'Content-Type': 'application/json', Prefer: 'return=representation' }),
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    throw new Error('PostgREST transport failed');
  }
}

async function jsonArray(response, label) {
  if (!response.ok) throw new Error(`${label}: expected success, received HTTP ${response.status}`);
  const value = await response.json().catch(() => null);
  if (!Array.isArray(value)) throw new Error(`${label}: expected a JSON array`);
  return value;
}

function expectStatus(response, allowed, label) {
  if (!allowed.includes(response.status)) throw new Error(`${label}: received HTTP ${response.status}`);
}

async function verifyAnon() {
  await jsonArray(await request('excerpts?select=id&limit=1'), 'anon public read');
  expectStatus(await request('admin_users?select=user_id&limit=1'), [401, 403], 'anon private read');
  expectStatus(await request(`authors?id=eq.${impossibleId}`, {
    method: 'PATCH',
    body: { name: 'Phase 03 denied write probe' },
  }), [401, 403], 'anon denied write');
  console.log('PASS anon: public read allowed; private read and impossible-ID write denied');
}

async function verifyAuthenticated(label, envName, expectedAal, expectAuthorized) {
  const token = process.env[envName]?.trim();
  if (!token) {
    console.log(`SKIP ${label}: ${envName} is not set`);
    return false;
  }
  const payloadPart = token.split('.')[1];
  if (!payloadPart) throw new Error(`${label}: malformed access token`);
  let payload;
  try {
    payload = JSON.parse(Buffer.from(payloadPart, 'base64url').toString('utf8'));
  } catch {
    throw new Error(`${label}: malformed access token payload`);
  }
  if (expectedAal && payload.aal !== expectedAal) throw new Error(`${label}: token does not have expected AAL`);

  await jsonArray(await request('excerpts?select=id&limit=1', { token }), `${label} public read`);
  const memberships = await jsonArray(await request('admin_users?select=user_id,enabled&limit=2', { token }), `${label} admin membership read`);
  const sessions = await jsonArray(await request('admin_sessions?select=session_id,user_id&limit=2', { token }), `${label} admin session read`);
  if (expectAuthorized) {
    if (memberships.length < 1 || sessions.length < 1) throw new Error(`${label}: expected authorized administrator rows`);
  } else if (memberships.length !== 0 || sessions.length !== 0) {
    throw new Error(`${label}: private administrator rows were visible`);
  }
  console.log(`PASS ${label}: expected read permissions observed`);
  return true;
}

await verifyAnon();
const results = await Promise.all([
  verifyAuthenticated('non-admin', 'PHASE03_NON_ADMIN_JWT', null, false),
  verifyAuthenticated('administrator AAL1', 'PHASE03_ADMIN_AAL1_JWT', 'aal1', false),
  verifyAuthenticated('administrator AAL2', 'PHASE03_ADMIN_AAL2_JWT', 'aal2', true),
]);
if (process.env.PHASE03_REQUIRE_ALL === '1' && results.some((completed) => !completed)) {
  throw new Error('One or more required authenticated PostgREST checks were skipped');
}
