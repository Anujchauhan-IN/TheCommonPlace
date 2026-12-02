import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { applyAuthorFormAction } from '../src/server/source-records';

const read=(path:string)=>readFileSync(new URL(`../${path}`,import.meta.url),'utf8');
const A='1a1a1a1a-2b2b-4c3c-8d4d-5e5e5e5e5e5e',B='7b9e2c10-4d3f-4a6b-8c1e-2f5a6b7c8d9e',C='c3d4e5f6-a7b8-4c9d-8e0f-1a2b3c4d5e6f';
const available=[A,B,C];
// Body captured from Chromium submitting the rendered book form with JavaScript disabled.
const capturedNoScriptAdd=`csrf=x&action=save&title=T&original_title=&work_type=book&publication_year=&date_label=&author_ids=${A}&author_to_add=${B}&author_action=add&description=&slug=`;
const form=(body:string)=>{const data=new FormData();for(const [key,value] of new URLSearchParams(body))data.append(key,value);return data;};
const authorForm=(ids:string[],action:string,toAdd='')=>{const data=new FormData();data.set('title','A book');for(const id of ids)data.append('author_ids',id);data.set('author_to_add',toAdd);data.set('author_action',action);return data;};

describe('Phase 04.3 Android verification corrections',()=>{
  it('keeps directory creation actions visible on mobile instead of hiding them with shared CSS',()=>{
    const css=read('src/styles/phase04-source-records.css');
    expect(css).not.toMatch(/\.admin-header-action\{display:none\}/);
    expect(read('src/pages/admin/[collection]/index.astro')).toContain('slot="header-action" class="admin-primary-action admin-header-action" href={`/admin/${collection}/new`}');
    expect(read('src/components/admin/FloatingComposeAction.astro')).toContain('href="/admin/excerpts/new"');
  });

  it('closes directory filters on outside taps and Escape while ignoring interaction inside the panel',()=>{
    const directory=read('src/components/admin/AdminDirectoryControls.astro');
    expect(directory).toContain('data-directory-filters');
    expect(directory).toContain("document.addEventListener('pointerdown'");
    expect(directory).toContain('!filters.contains(event.target)');
    expect(directory).toContain("event.key === 'Escape' && filters.open");
    expect(directory).toContain("control.addEventListener('change',submit)");
  });

  it('applies the captured no-JavaScript Add author submission without saving',()=>{
    const result=applyAuthorFormAction(form(capturedNoScriptAdd),available);
    expect(result?.changed).toBe(true);
    expect(result?.values.author_ids).toEqual([A,B]);
    expect(result?.values).not.toHaveProperty('author_action');
    expect(result?.values).not.toHaveProperty('author_to_add');
    expect(result?.values.title).toBe('T');
  });

  it('preserves ordered author reordering and removal in the fallback path',()=>{
    expect(applyAuthorFormAction(authorForm([A,B,C],`up:${C}`),available)?.values.author_ids).toEqual([A,C,B]);
    expect(applyAuthorFormAction(authorForm([A,B,C],`down:${A}`),available)?.values.author_ids).toEqual([B,A,C]);
    expect(applyAuthorFormAction(authorForm([A,B,C],`remove:${B}`),available)?.values.author_ids).toEqual([A,C]);
    expect(applyAuthorFormAction(authorForm([A,B],`up:${A}`),available)?.changed).toBe(false);
    expect(applyAuthorFormAction(authorForm([A,B],`down:${B}`),available)?.changed).toBe(false);
  });

  it('rejects empty, duplicate, unknown and malformed author additions with feedback',()=>{
    expect(applyAuthorFormAction(authorForm([A],'add',''),available)?.message).toContain('Select an author');
    expect(applyAuthorFormAction(authorForm([A],'add',A),available)?.message).toContain('already associated');
    const unknown=applyAuthorFormAction(authorForm([A],'add','11111111-1111-4111-8111-111111111111'),available);
    expect(unknown?.changed).toBe(false);expect(unknown?.values.author_ids).toEqual([A]);
    expect(applyAuthorFormAction(authorForm([A],'add','not-a-uuid'),['not-a-uuid'])?.changed).toBe(false);
  });

  it('treats ordinary saves as saves',()=>{
    expect(applyAuthorFormAction(form(capturedNoScriptAdd.replace('&author_action=add','')),available)).toBeNull();
  });

  it('wires author controls as progressively enhanced submit buttons with a default Save button first',()=>{
    const sourceForm=read('src/components/admin/SourceRecordForm.astro');
    const newRoute=read('src/pages/admin/[collection]/new.astro');
    const editRoute=read('src/pages/admin/[collection]/[id]/edit.astro');
    expect(sourceForm).toContain('name="author_to_add" options={options.authors}');
    expect(sourceForm).toContain('name="author_action" value="add" formnovalidate data-author-add');
    expect(sourceForm.indexOf('class="sr-only" type="submit"')).toBeLessThan(sourceForm.indexOf('data-author-order'));
    expect(sourceForm).not.toContain('add.disabled=!select.value');
    expect(sourceForm).toContain("announce('Select an author before choosing Add author.')");
    expect(sourceForm.match(/event\.preventDefault\(\);/g)?.length).toBeGreaterThanOrEqual(2);
    for(const route of [newRoute,editRoute]){expect(route).toContain("collection==='books'&&form.has('author_action')");expect(route).toContain('handleAuthorFormAction(supabase,form)');expect(route).toContain('authorMessage={authorMessage}');}
    expect(editRoute.indexOf("form.has('author_action')")).toBeGreaterThan(editRoute.indexOf('verifyCsrfToken'));
    expect(newRoute.indexOf("form.has('author_action')")).toBeGreaterThan(newRoute.indexOf('verifyCsrfToken'));
  });

  it('assigns distinct administration navigation icons and reserves trash and homepage icons',()=>{
    const layout=read('src/layouts/AdminLayout.astro');
    const expected={Dashboard:'dashboard',Drafts:'drafts',Excerpts:'quote',Authors:'people',Books:'book',Editions:'library',Topics:'tags'};
    const icons=Object.entries(expected).map(([label,icon])=>{expect(layout).toMatch(new RegExp(`label: '${label}'[^}]*icon: '${icon}' as const`));return icon;});
    expect(new Set(icons).size).toBe(icons.length);
    // The trash icon was reserved for the Phase 04.7 recycle bin and is used only there.
    expect(layout).not.toMatch(/icon: '(homepage|layout)'/);
    expect(layout.match(/icon: 'trash'/g)?.length).toBe(1);
    expect(layout).toMatch(/label: 'Recycle bin'[^}]*icon: 'trash' as const/);
    const iconSource=read('src/components/Icon.astro');
    for(const icon of ['drafts','quote','people','library','tags'])expect(iconSource).toContain(`  ${icon}: '`);
  });

  it('distinguishes empty administration directories from unsuccessful searches without duplicating creation actions',()=>{
    const sources=read('src/pages/admin/[collection]/index.astro');
    expect(sources).toContain('No matching {config.plural.toLowerCase()}');
    expect(sources).toContain('No {config.plural.toLowerCase()} yet');
    expect(sources).toContain('No recycled {config.plural.toLowerCase()}');
    expect(sources).toContain('Clear search');
    expect(sources.match(/\/new`\}/g)).toHaveLength(1); // heading action only
    const excerpts=read('src/pages/admin/excerpts/index.astro');
    for(const text of ['No excerpts yet','No drafts','No matching {draftsDirectory','Clear search','View all excerpts'])expect(excerpts).toContain(text);
  });
});
