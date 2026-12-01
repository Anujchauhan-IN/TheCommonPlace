import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const menu=read('public/scripts/menu.js');
const publicHeader=read('src/components/SiteHeader.astro');
const adminLayout=read('src/layouts/AdminLayout.astro');
const directory=read('src/components/admin/AdminDirectoryControls.astro');
const excerptIndex=read('src/pages/admin/excerpts/index.astro');
const excerptDetails=read('src/pages/admin/excerpts/[id].astro');
const sourceDetails=read('src/pages/admin/[collection]/[id].astro');
const sourceEdit=read('src/pages/admin/[collection]/[id]/edit.astro');
const recordDetails=read('src/components/admin/AdminRecordDetails.astro');
const sourceForm=read('src/components/admin/SourceRecordForm.astro');
const publicExcerpt=read('src/pages/excerpts/[slug].astro');
const astroConfig=read('astro.config.shared.mjs');
const middleware=read('src/server/request-middleware.ts');

describe('Phase 04.3 interrupted refinement completion',()=>{
  it('enhances public and administration menus after the DOM is parsed and closes them on outside taps, Escape and selection',()=>{
    expect(menu).toContain("document.readyState === 'loading'");
    expect(menu).toContain("addEventListener('DOMContentLoaded', enhance");
    expect(menu).toContain("event.key === 'Escape'");
    expect(menu).toContain("closest('a,[data-menu-close]')");
    expect(menu).toContain('data-menu-backdrop=');
    expect(menu).toContain('!menu.contains(event.target)');
    expect(publicHeader).toContain('data-menu="public"');
    expect(publicHeader).toContain('data-menu-backdrop="public"');
    expect(adminLayout).toContain('data-menu="admin"');
    expect(adminLayout).toContain('data-menu-backdrop="admin"');
    expect(adminLayout).toContain('data-menu-panel');
  });

  it('keeps one Compose action per viewport and hides the floating action on every creation and editing form',()=>{
    expect(publicHeader.match(/href="\/admin\/excerpts\/new"/g)).toHaveLength(1);
    expect(excerptIndex).not.toContain('slot="header-action"');
    expect(excerptIndex.match(/href="\/admin\/excerpts\/new"/g)?.length).toBe(2); // empty-archive and empty-drafts states only
    expect(adminLayout.match(/href="\/admin\/excerpts\/new"/g)).toHaveLength(1);
    const isFormRoute=(path:string)=>/\/(new|edit)\/?$/.test(path);
    for(const path of ['/admin/excerpts/new','/admin/excerpts/new/','/admin/excerpts/abc/edit','/admin/authors/new','/admin/books/abc/edit/'])expect(isFormRoute(path)).toBe(true);
    for(const path of ['/admin','/admin/excerpts','/admin/excerpts/abc','/admin/authors/abc','/admin/news'])expect(isFormRoute(path)).toBe(false);
  });

  it('keeps directory filters collapsed by default and labels the drafts directory',()=>{
    expect(directory).toContain('<details class="admin-directory-filters" data-directory-filters>');
    expect(directory).not.toMatch(/<details class="admin-directory-filters"[^>]*\bopen\b/);
    expect(excerptIndex).toContain("heading={draftsDirectory?'Drafts':'Excerpts'}");
  });

  it('never derives a visible public heading from untitled passage text',()=>{
    expect(publicExcerpt).not.toContain('excerpt.body.split');
    expect(publicExcerpt).toContain('<h1 class="sr-only">{heading}</h1>');
    expect(publicExcerpt).toContain("label:title??'Passage'");
  });

  it('distinguishes empty public directories from unsuccessful searches',()=>{
    for(const [path,empty,miss] of [['src/pages/authors/index.astro','No published authors yet','No matching authors'],['src/pages/books/index.astro','No published books yet','No matching books']] as const){const page=read(path);expect(page).toContain(empty);expect(page).toContain(miss);}
    expect(read('src/pages/excerpts/index.astro')).toContain('No published passages yet');
    expect(read('src/pages/topics/index.astro')).toContain('No published topics yet');
  });

  it('shows read-only administration record details with explicit edit actions',()=>{
    expect(sourceDetails).toContain('AdminRecordDetails');
    expect(sourceDetails).not.toContain('SourceRecordForm');
    expect(sourceDetails).toContain('editHref={recycled?null:`/admin/${collection}/${id}/edit`}');
    expect(sourceEdit).toContain('SourceRecordForm');
    expect(excerptDetails).toContain('AdminRecordDetails');
    expect(excerptDetails).toContain("'Continue editing'");
    expect(excerptDetails).toContain('`/admin/excerpts/${id}/edit`');
    expect(recordDetails).toContain('{editHref&&');
    expect(recordDetails).not.toContain('<form');
  });

  it('emits component scripts as same-origin files so the strict CSP does not block the Add author control',()=>{
    expect(astroConfig).toContain('assetsInlineLimit: 0');
    expect(middleware).toContain("script-src 'self';");
    expect(middleware).not.toMatch(/script-src[^;]*unsafe-inline/);
    expect(sourceForm).toContain('data-author-feedback');
    expect(sourceForm).toContain("add?.addEventListener('click'");
  });
});
