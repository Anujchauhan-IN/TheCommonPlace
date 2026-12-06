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

const PRIVATE_TABLES = ['abuse_limits', 'admin_activity', 'admin_sessions', 'admin_users', 'content_reports', 'content_revisions', 'excerpt_working_drafts', 'submissions'];
const PUBLIC_TABLES = ['authors', 'book_authors', 'books', 'editions', 'excerpt_search', 'excerpt_topics', 'excerpts', 'homepage_sections', 'homepage_selections', 'navigation_items', 'pages', 'redirects', 'site_settings', 'topics'];
// One required column set to null: a row-level policy refuses first, and if it did not, the constraint still stores nothing.
const NULL_INSERTS = { authors: 'name', books: 'title', editions: 'book_id', excerpts: 'body', topics: 'name', redirects: 'old_path', pages: 'slug', content_revisions: 'entity_type', admin_activity: 'action', admin_users: 'user_id', excerpt_working_drafts: 'excerpt_id', homepage_selections: 'section_id', excerpt_topics: 'topic_id', book_authors: 'book_id' };

const nil = impossibleId;
const excerptFields = { p_author_id: null, p_body: '', p_book_id: null, p_chapter: null, p_context: null, p_edition_id: null, p_id: nil, p_page_reference: null, p_seo_description: null, p_seo_title: null, p_slug: null, p_source_url: null, p_title: null, p_topic_ids: [] };
const classification = { p_classification: null, p_source_date_label: null, p_source_title: null };
// Every administrative function, with arguments that name no record and could create none.
const ADMIN_RPCS = {
  admin_bulk_purge: { p_confirmation: '', p_items: [], p_operation_id: nil },
  admin_bulk_recycle: { p_items: [], p_operation_id: nil },
  admin_bulk_restore: { p_items: [], p_operation_id: nil },
  admin_commit_working_draft: { ...excerptFields, ...classification, p_base_revision: 0, p_draft_revision: 0, p_mutation_id: nil },
  admin_delete_new_draft: { p_draft_revision: 0, p_id: nil },
  admin_discard_working_draft: { p_draft_revision: 0, p_id: nil },
  admin_export_content: {},
  admin_publish_excerpt: { p_action: '', p_base_revision: 0, p_draft_revision: 0, p_expected_state: '', p_id: nil, p_operation_id: nil, p_publish_at: null, p_slug: null },
  admin_purge_recycled: { p_confirmation: '', p_entity_type: 'topic', p_expected_revision: 0, p_id: nil, p_operation_id: nil },
  admin_recycle_excerpt: { p_expected_revision: 0, p_expected_state: '', p_id: nil, p_operation_id: nil },
  admin_recycle_excerpt_draft: { p_draft_revision: 0, p_id: nil, p_revision: 0 },
  admin_restore_excerpt: { p_expected_revision: 0, p_id: nil, p_operation_id: nil },
  admin_restore_excerpt_revision: { p_base_revision: 0, p_draft_revision: 0, p_id: nil, p_operation_id: nil, p_revision: 0 },
  admin_save_author: { p_biography: null, p_birth_year: null, p_death_year: null, p_expected_revision: 0, p_id: nil, p_lifespan_label: null, p_name: '', p_slug: '' },
  admin_save_book: { p_author_ids: [], p_date_label: null, p_description: null, p_expected_revision: 0, p_id: nil, p_original_title: null, p_publication_year: null, p_slug: '', p_title: '', p_work_type: 'book' },
  admin_save_edition: { p_book_id: nil, p_date_label: null, p_expected_revision: 0, p_id: nil, p_publication_year: null, p_publisher: null, p_source_url: null, p_title: null, p_translator: null },
  admin_save_excerpt: { ...excerptFields, p_expected_revision: 0 },
  admin_save_excerpt_v2: { ...excerptFields, ...classification, p_expected_revision: 0 },
  admin_save_homepage: { p_sections: [] },
  admin_save_topic: { p_description: null, p_expected_revision: 0, p_id: nil, p_name: '', p_slug: '' },
  admin_save_working_draft: { p_base_revision: 0, p_draft_revision: 0, p_id: nil, p_mutation_id: nil, p_snapshot: {} },
  admin_set_excerpt_state: { p_action: '', p_base_revision: 0, p_expected_state: '', p_id: nil, p_operation_id: nil, p_publish_at: null },
  admin_set_source_recycled: { p_entity_type: 'topic', p_expected_revision: 0, p_id: nil, p_recycled: true },
};
// Read-only helpers: either refused or empty for anyone who is not a fully authorized administrator.
const ADMIN_READS = { admin_recycle_bin: { p_query: '', p_type: '', p_limit: 20, p_offset: 0 }, admin_count_excerpt_duplicates: { p_body: 'zz-no-such-body' } };

/** Collects every failing probe so one run reports them all. */
async function probeDenials(label, token) {
  const problems = [];
  const call = async (name, args) => {
    const response = await request(`rpc/${name}`, { token, method: 'POST', body: args });
    return { status: response.status, value: await response.json().catch(() => null) };
  };
  // 42501 is the only acceptable refusal: a missing function or a validation error would prove nothing about authorization.
  const rpcs = token ? { ...ADMIN_RPCS, establish_admin_session: {} } : { ...ADMIN_RPCS, ...ADMIN_READS, establish_admin_session: {}, touch_admin_session: {}, revoke_admin_session: {} };
  for (const [name, args] of Object.entries(rpcs)) {
    const { status, value } = await call(name, args);
    if (value?.code !== '42501') problems.push(`rpc ${name}: HTTP ${status} ${value?.code ?? 'accepted'}`);
  }
  if (token) {
    for (const [name, args] of Object.entries(ADMIN_READS)) {
      const { status, value } = await call(name, args);
      if (value?.code !== '42501' && !(status === 200 && (value === 0 || (Array.isArray(value) && value.length === 0)))) problems.push(`rpc ${name}: HTTP ${status} ${value?.code ?? 'returned data'}`);
    }
    for (const table of PRIVATE_TABLES) {
      const response = await request(`${table}?select=*&limit=1`, { token });
      const value = await response.json().catch(() => null);
      if (!([401, 403].includes(response.status) || (response.ok && Array.isArray(value) && value.length === 0))) problems.push(`read ${table}: HTTP ${response.status}, rows visible`);
    }
  }
  for (const [table, column] of Object.entries(NULL_INSERTS)) {
    const response = await request(table, { token, method: 'POST', body: { [column]: null } });
    const value = await response.json().catch(() => null);
    if (value?.code !== '42501') problems.push(`insert ${table}: HTTP ${response.status} ${value?.code ?? 'accepted'}`);
  }
  if (problems.length) throw new Error(`${label}: ${problems.join('; ')}`);
  console.log(`PASS ${label}: ${Object.keys(rpcs).length} functions and ${Object.keys(NULL_INSERTS).length} inserts refused`);
}

/** Anonymous visibility: nothing private, and no source or search row without a visible excerpt behind it. */
async function verifyVisibility() {
  const all = async (path) => jsonArray(await request(`${path}&limit=1000`), `anon ${path.split('?')[0]}`);
  for (const table of PUBLIC_TABLES) await jsonArray(await request(`${table}?select=*&limit=1`), `anon read ${table}`);
  for (const table of PRIVATE_TABLES) expectStatus(await request(`${table}?select=*&limit=1`), [401, 403], `anon read ${table}`);
  for (const table of PUBLIC_TABLES) expectStatus(await request(`${table}?${table === 'site_settings' ? 'id=eq.0' : table === 'excerpt_search' ? `excerpt_id=eq.${impossibleId}` : table === 'book_authors' ? `book_id=eq.${impossibleId}` : table === 'excerpt_topics' ? `topic_id=eq.${impossibleId}` : table === 'homepage_selections' ? `section_id=eq.${impossibleId}` : `id=eq.${impossibleId}`}`, { method: 'DELETE' }), [401, 403], `anon delete ${table}`);

  const excerpts = await all('excerpts?select=id,slug,status,publish_at,deleted_at,book_id,edition_id,author_id');
  const visible = new Set(excerpts.map((row) => row.id));
  const now = Date.now() + 5 * 60_000;
  const hidden = excerpts.filter((row) => row.deleted_at !== null || !['published', 'scheduled'].includes(row.status) || !row.publish_at || Date.parse(row.publish_at) > now);
  if (hidden.length) throw new Error(`anon: ${hidden.length} nonpublic excerpts visible`);
  const links = await all('excerpt_topics?select=excerpt_id,topic_id');
  const search = await all('excerpt_search?select=excerpt_id');
  const bookAuthors = await all('book_authors?select=book_id,author_id');
  const books = new Set(excerpts.map((row) => row.book_id).filter(Boolean));
  const editions = new Set(excerpts.map((row) => row.edition_id).filter(Boolean));
  const authors = new Set([...excerpts.map((row) => row.author_id), ...bookAuthors.filter((row) => books.has(row.book_id)).map((row) => row.author_id)].filter(Boolean));
  const topics = new Set(links.map((row) => row.topic_id));
  const orphans = [
    ['excerpt_topics', links.filter((row) => !visible.has(row.excerpt_id))],
    ['excerpt_search', search.filter((row) => !visible.has(row.excerpt_id))],
    ['book_authors', bookAuthors.filter((row) => !books.has(row.book_id))],
    ['books', (await all('books?select=id')).filter((row) => !books.has(row.id))],
    ['editions', (await all('editions?select=id')).filter((row) => !editions.has(row.id))],
    ['authors', (await all('authors?select=id')).filter((row) => !authors.has(row.id))],
    ['topics', (await all('topics?select=id')).filter((row) => !topics.has(row.id))],
  ].filter(([, rows]) => rows.length);
  if (orphans.length) throw new Error(`anon: rows without a visible excerpt in ${orphans.map(([name]) => name).join(', ')}`);
  const found = await request('rpc/search_excerpts', { method: 'POST', body: { p_size: 50 } });
  expectStatus(found, [200], 'anon search_excerpts');
  expectStatus(await request('rpc/search_directory', { method: 'POST', body: { p_kind: 'authors' } }), [200], 'anon search_directory');
  expectStatus(await request('rpc/random_excerpt', { method: 'POST', body: {} }), [200], 'anon random_excerpt');
  console.log(`PASS anon visibility: ${visible.size} visible excerpts; private tables, deletes and orphan sources refused or absent`);
}

async function verifyAnon() {
  await jsonArray(await request('excerpts?select=id&limit=1'), 'anon public read');
  expectStatus(await request('admin_users?select=user_id&limit=1'), [401, 403], 'anon private read');
  expectStatus(await request(`authors?id=eq.${impossibleId}`, {
    method: 'PATCH',
    body: { name: 'Phase 03 denied write probe' },
  }), [401, 403], 'anon denied write');
  console.log('PASS anon: public read allowed; private read and impossible-ID write denied');
  await verifyVisibility();
  await probeDenials('anon writes', undefined);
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
  // A fully authorized token is never used for write probes.
  if (!expectAuthorized) await probeDenials(`${label} writes`, token);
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
