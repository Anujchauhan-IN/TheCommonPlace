import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const layout=read('src/layouts/AdminLayout.astro');
const publicHeader=read('src/components/SiteHeader.astro');
const floatingCompose=read('src/components/admin/FloatingComposeAction.astro');
const globalStyles=read('src/styles/global.css');
const directory=read('src/components/admin/AdminDirectoryControls.astro');
const sourceIndex=read('src/pages/admin/[collection]/index.astro');
const excerptIndex=read('src/pages/admin/excerpts/index.astro');
const sourceNew=read('src/pages/admin/[collection]/new.astro');
const sourceEdit=read('src/pages/admin/[collection]/[id]/edit.astro');
const sourceDetails=read('src/pages/admin/[collection]/[id].astro');
const sourceForm=read('src/components/admin/SourceRecordForm.astro');
const selector=read('src/components/admin/SearchableSourceSelector.astro');
const editor=read('src/components/admin/ExcerptEditor.astro');
const dashboard=read('src/pages/admin/index.astro');
const dashboardServer=read('src/server/admin-dashboard.ts');
const excerptRecords=read('src/server/excerpt-records.ts');
const plan=read('project-plan.md');

describe('Phase 04.3 administration usability refinement',()=>{
  it('uses one authorized mobile floating Compose action while preserving desktop headers',()=>{
    expect(layout).toContain('<span>The Commonplace</span>');
    expect(layout).toContain('class="admin-compose-link"');
    expect(publicHeader).toContain('class="header-compose"');
    expect(layout).toContain('showFloatingCompose && <FloatingComposeAction />');
    expect(publicHeader).toContain('showCompose && <FloatingComposeAction />');
    expect(publicHeader).toContain("!path.startsWith('/admin/')");
    expect(layout).toContain("const isFormRoute = /\\/(new|edit)\\/?$/.test(path);");
    expect(floatingCompose).toContain('class="floating-compose-action"');
    expect(floatingCompose).toContain('aria-label="Compose excerpt"');
    expect(floatingCompose).toContain('href="/admin/excerpts/new"');
    expect(globalStyles).toMatch(/\.floating-compose-action\s*\{[\s\S]*?position:\s*fixed;[\s\S]*?width:\s*56px;[\s\S]*?height:\s*56px;/);
    expect(globalStyles).toContain('var(--compose-fab-bottom-offset)');
    expect(globalStyles).toContain('env(safe-area-inset-bottom)');
    expect(globalStyles).toContain('body:has(.floating-compose-action)');
    expect(globalStyles).toMatch(/@media \(max-width: 599px\)[\s\S]*?\.header-compose \{ display: none; \}/);
    expect(globalStyles).toMatch(/@media \(max-width: 599px\)[\s\S]*?\.admin-compose-link \{ display: none; \}/);
    expect(globalStyles).toContain('font-size: clamp(1.55rem, 8vw, 2.55rem);');
    expect(layout).not.toContain('Editorial workspace');
    expect(layout).not.toContain('admin-private-label');
  });

  it('reuses compact debounced directory controls with immediate collapsed filters',()=>{
    expect(sourceIndex).toContain('AdminDirectoryControls');
    expect(excerptIndex).toContain('AdminDirectoryControls');
    expect(directory).toContain('data-directory-search');
    expect(directory).toContain('data-directory-immediate');
    expect(directory).toContain('window.setTimeout(submit,280)');
    expect(directory).toContain('form.requestSubmit()');
    expect(directory).toContain('<details class="admin-directory-filters"');
    expect(directory).not.toContain('Apply');
    expect(sourceIndex).toContain('value:\'recycled\'');
  });

  it('redirects standalone source saves to directories and blocks duplicate submissions',()=>{
    expect(sourceNew).toContain(":`/admin/${collection}?saved=created`,303)");
    expect(sourceEdit).toContain(":`/admin/${collection}?saved=updated`,303)");
    expect(sourceDetails).toContain(":`/admin/${collection}?saved=${action==='recycle'?'recycled':'restored'}`,303)");
    expect(sourceIndex).toContain("saved==='created'");
    expect(sourceIndex).toContain("saved==='updated'");
    expect(sourceIndex).toContain("saved==='recycled'");
    expect(sourceForm).toContain("querySelectorAll('[data-source-form],[data-single-submit]')");
    expect(sourceForm).toContain('submitter.disabled=true');
  });

  it('uses searchable source selectors and removable topic selections without a native multi-select',()=>{
    for(const kind of ['author','book','edition','topic'])expect(editor).toContain(`kind="${kind}"`);
    expect(selector).toContain('data-selector-search');
    expect(selector).toContain('data-selected-chips');
    expect(selector).toContain('data-remove-source');
    expect(editor).not.toContain('select name="topic_ids"');
    expect(editor).toContain('selected={selectedTopics} multiple');
    expect(editor).toContain('rows="12"');
    expect(editor).toContain('Save draft');
    expect(editor).toContain('data-inline-create="topic"');
    expect(editor).toContain('href="/admin/excerpts?status=draft"');
    expect(editor).toContain('Return to drafts');
  });

  it('links effective publication counters and provides dedicated recent-draft navigation',()=>{
    expect(layout).toContain("label: 'Drafts', href: '/admin/excerpts?status=draft'");
    for(const state of ['live','draft','scheduled','unpublished'])expect(dashboard).toContain(`/admin/excerpts?status=${state}`);
    expect(dashboard).toContain('/admin/recycle?type=excerpt');
    expect(dashboard).toContain('Recent drafts');
    expect(dashboard).toContain('View all drafts');
    expect(dashboardServer).toContain(".eq('status', 'draft')");
    expect(dashboardServer).toContain('.limit(5)');
    expect(excerptRecords).toContain("status === 'live'");
    expect(excerptRecords).toContain("status === 'scheduled'");
    expect(excerptRecords).toContain("status === 'recycled'");
    expect(excerptRecords).toContain(".in('status', ['published', 'scheduled']).lte('publish_at', timestamp)");
    expect(excerptRecords).toContain(".in('status', ['published', 'scheduled']).gt('publish_at', timestamp)");
  });


  it('records the offline architecture gate without implementing offline behavior',()=>{
    expect(plan).toContain('Before Phase 04.4 begins, agree the architecture for a dedicated offline editorial workspace.');
    for(const requirement of ['device-local drafts','device-local source creation','downloadable reading content','synchronization','conflict handling','backup/recovery'])expect(plan).toContain(requirement);
    expect(plan).toContain('Phase 04.5 --- Publication and scheduling');
    expect(plan).toContain('publication actions from the Drafts directory');
    expect(plan).toContain('Phase 04.7 --- Centralized recycling bin');
    expect(plan).toContain('one authoritative placement system exposed from three locations');
    expect(plan).toContain('Removing a homepage placement must never unpublish or delete its excerpt.');
  });
});
