import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import type { Database, Enums, Tables } from '../../database.types';
import { lifespanFromYears } from '../lib/lifespan';
import { slugRedirectsElsewhere } from './redirected-slug';

export const sourceCollections = ['authors', 'books', 'editions', 'topics'] as const;
export type SourceCollection = (typeof sourceCollections)[number];
export type SourceKind = 'author' | 'book' | 'edition' | 'topic';
export type SourceRecord = Tables<'authors'> | Tables<'books'> | Tables<'editions'> | Tables<'topics'>;

type AdminClient = SupabaseClient<Database>;
type RpcResult = { data: unknown; error: { code?: string; message: string } | null };
type Rpc = (name: string, args: Record<string, unknown>) => PromiseLike<RpcResult>;

export const sourceConfig = {
  authors: { kind: 'author', label: 'Author', plural: 'Authors', description: 'People credited directly or through a book.', publicBase: '/authors' },
  books: { kind: 'book', label: 'Book', plural: 'Books', description: 'Books and ordered author relationships.', publicBase: '/books' },
  editions: { kind: 'edition', label: 'Edition', plural: 'Editions', description: 'Optional publication-specific source details.', publicBase: null },
  topics: { kind: 'topic', label: 'Topic', plural: 'Topics', description: 'Editorial themes used to organise excerpts.', publicBase: '/topics' },
} as const satisfies Record<SourceCollection, { kind: SourceKind; label: string; plural: string; description: string; publicBase: string | null }>;

export function isSourceCollection(value: string): value is SourceCollection {
  return sourceCollections.includes(value as SourceCollection);
}

const withinCodePointLimit = (value: string, maximum: number) => Array.from(value).length <= maximum;
const optionalText = (maximum: number) => z.string().trim().refine((value) => withinCodePointLimit(value, maximum), `Use no more than ${maximum} characters.`).transform((value) => value || null);
const requiredText = (maximum: number) => z.string().trim().min(1).refine((value) => withinCodePointLimit(value, maximum), `Use no more than ${maximum} characters.`);
const optionalYear = z.union([z.literal(''), z.coerce.number().int().min(-10_000).max(9999).refine((year) => year !== 0)]).transform((value) => value === '' ? null : value);
const slug = z.string().trim().max(120).refine((value) => value === '' || /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value), 'Use lowercase letters, numbers and single hyphens.');

const authorSchema = z.object({
  name: requiredText(200), slug, birth_year: optionalYear, death_year: optionalYear,
  biography: optionalText(20_000),
}).superRefine((value, context) => {
  if (value.birth_year !== null && value.death_year !== null && value.death_year < value.birth_year) context.addIssue({ code: 'custom', path: ['death_year'], message: 'Death year cannot be earlier than birth year.' });
});
const bookSchema = z.object({
  title: requiredText(200), slug, original_title: optionalText(200), publication_year: optionalYear,
  date_label: optionalText(200), description: optionalText(20_000), author_ids: z.array(z.uuid()).max(50),
}).superRefine((value, context) => {
  if (new Set(value.author_ids).size !== value.author_ids.length) context.addIssue({ code: 'custom', path: ['author_ids'], message: 'Each author may be selected only once.' });
});
const editionSchema = z.object({
  book_id: z.uuid(), title: optionalText(200), translator: optionalText(200), publisher: optionalText(200),
  publication_year: optionalYear, date_label: optionalText(200), source_url: z.union([z.literal(''), z.url().max(2048).refine((value) => value.startsWith('https://') || value.startsWith('http://'), 'Use an HTTP or HTTPS URL.')]).transform((value) => value || null),
});
const topicSchema = z.object({ name: requiredText(200), slug, description: optionalText(2000) });

export interface SourceListItem {
  id: string; label: string; detail: string | null; slug: string | null; deletedAt: string | null; updatedAt: string; revision: number;
}
export interface SourceListResult {
  items: SourceListItem[]; total: number; page: number; pageCount: number; query: string; sort: string; state: 'active' | 'recycled' | 'all';
}
/**
 * What refers to a record. Nothing here blocks recycling or deleting it: references are released, never deleted.
 * `publicImpact` counts the public excerpts using the record; for an author, only those naming them.
 * `publicThroughBooks`: an author may still be public because a book listing them has public excerpts.
 */
export interface SourceDependencies { total: number; publicImpact: number; labels: string[]; publicThroughBooks?: boolean }
export interface SourceOptions { authors: Array<{ id: string; label: string }>; books: Array<{ id: string; label: string }> }
export interface SaveResult { ok: boolean; id?: string; message?: string; fieldErrors?: Record<string, string[]>; values: Record<string, string | string[]> }

export function recordToFormValues(collection: SourceCollection, record: SourceRecord, authorIds: string[] = []): Record<string, string | string[]> {
  const text = (value: unknown) => typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '';
  if (collection === 'authors' && 'name' in record && 'biography' in record) return { name: record.name, slug: record.slug, birth_year: text(record.birth_year), death_year: text(record.death_year), lifespan_label: text(record.lifespan_label), biography: text(record.biography) };
  if (collection === 'books' && 'work_type' in record) return { title: record.title, slug: record.slug, original_title: text(record.original_title), publication_year: text(record.publication_year), date_label: text(record.date_label), description: text(record.description), author_ids: authorIds };
  if (collection === 'editions' && 'book_id' in record) return { book_id: record.book_id ?? '', title: text(record.title), translator: text(record.translator), publisher: text(record.publisher), publication_year: text(record.publication_year), date_label: text(record.date_label), source_url: text(record.source_url) };
  if (collection === 'topics' && 'name' in record && 'description' in record) return { name: record.name, slug: record.slug, description: text(record.description) };
  return {};
}

export function emptySourceValues(collection: SourceCollection): Record<string, string | string[]> {
  if (collection === 'authors') return { name: '', slug: '', birth_year: '', death_year: '', lifespan_label: '', biography: '' };
  if (collection === 'books') return { title: '', slug: '', original_title: '', publication_year: '', date_label: '', description: '', author_ids: [] };
  if (collection === 'editions') return { book_id: '', title: '', translator: '', publisher: '', publication_year: '', date_label: '', source_url: '' };
  return { name: '', slug: '', description: '' };
}

function cleanQuery(value: string | null): string { return Array.from((value ?? '').trim()).slice(0, 200).join(''); }
function escapeLike(value: string): string { return value.replaceAll('\\','\\\\').replaceAll('%','\\%').replaceAll('_','\\_'); }
function positiveInteger(value: string | null, fallback: number): number { const parsed=Number(value); return Number.isSafeInteger(parsed)&&parsed>0 ? parsed : fallback; }

export async function listSourceRecords(client: AdminClient, collection: SourceCollection, url: URL, size = 20): Promise<SourceListResult> {
  const query=cleanQuery(url.searchParams.get('q'));
  const page=size===20?positiveInteger(url.searchParams.get('page'),1):1;
  const requestedSort=url.searchParams.get('sort') ?? 'updated';
  const sort=['name','updated','created'].includes(requestedSort) ? requestedSort : 'updated';
  const requestedState=url.searchParams.get('state');
  const state=requestedState==='recycled'||requestedState==='all' ? requestedState : 'active';
  const from=(page-1)*size;
  let builder;
  if(collection==='authors') builder=client.from('authors').select('*',{count:'exact'});
  else if(collection==='books') builder=client.from('books').select('*',{count:'exact'});
  else if(collection==='editions') builder=client.from('editions').select('*',{count:'exact'});
  else builder=client.from('topics').select('*',{count:'exact'});
  if(state==='active') builder=builder.is('deleted_at',null); else if(state==='recycled') builder=builder.not('deleted_at','is',null);
  if(query){ const pattern=`%${escapeLike(query)}%`; const fields=collection==='authors'||collection==='topics' ? `name.ilike.${pattern},slug.ilike.${pattern}` : collection==='books' ? `title.ilike.${pattern},slug.ilike.${pattern},original_title.ilike.${pattern}` : `title.ilike.${pattern},translator.ilike.${pattern},publisher.ilike.${pattern}`; builder=builder.or(fields); }
  const nameColumn=collection==='authors'||collection==='topics' ? 'name' : collection==='books' ? 'title' : 'updated_at';
  const orderColumn=sort==='name' ? nameColumn : sort==='created' ? 'created_at' : 'updated_at';
  const {data,error,count}=await builder.order(orderColumn,{ascending:sort==='name'}).range(from,from+size-1);
  if(error) throw new Error(`Unable to load ${collection}: ${error.message}`);
  const rows=data ?? [];
  const items=rows.map((row):SourceListItem=>{
    if('name' in row) return {id:row.id,label:row.name,detail:'biography' in row ? row.lifespan_label ?? lifespanFromYears(row.birth_year,row.death_year) ?? null : row.description,slug:row.slug,deletedAt:row.deleted_at,updatedAt:row.updated_at,revision:row.revision};
    if('work_type' in row) return {id:row.id,label:row.title,detail:row.original_title ?? row.date_label,slug:row.slug,deletedAt:row.deleted_at,updatedAt:row.updated_at,revision:row.revision};
    return {id:row.id,label:row.title ?? row.publisher ?? 'Untitled edition',detail:row.translator,slug:null,deletedAt:row.deleted_at,updatedAt:row.updated_at,revision:row.revision};
  });
  const total=count ?? 0;
  return {items,total,page,pageCount:Math.max(1,Math.ceil(total/size)),query,sort,state};
}

export async function getSourceRecord(client: AdminClient, collection: SourceCollection, id: string): Promise<{ record: SourceRecord; authorIds: string[] } | null> {
  if (!z.uuid().safeParse(id).success) return null;
  let result;
  if(collection==='authors') result=await client.from('authors').select('*').eq('id',id).maybeSingle();
  else if(collection==='books') result=await client.from('books').select('*').eq('id',id).maybeSingle();
  else if(collection==='editions') result=await client.from('editions').select('*').eq('id',id).maybeSingle();
  else result=await client.from('topics').select('*').eq('id',id).maybeSingle();
  if(result.error) throw new Error(result.error.message);
  if(!result.data) return null;
  let authorIds:string[]=[];
  if(collection==='books'){
    const relationships=await client.from('book_authors').select('author_id').eq('book_id',id).order('position');
    if(relationships.error) throw new Error(relationships.error.message);
    authorIds=(relationships.data ?? []).map((item)=>item.author_id);
  }
  return {record:result.data,authorIds};
}

export async function getSourceOptions(client: AdminClient): Promise<SourceOptions> {
  const [authors,books]=await Promise.all([
    client.from('authors').select('id,name').is('deleted_at',null).order('name').limit(500),
    client.from('books').select('id,title').is('deleted_at',null).order('title').limit(500),
  ]);
  if(authors.error||books.error) throw new Error(authors.error?.message ?? books.error?.message ?? 'Unable to load source options.');
  return {authors:(authors.data ?? []).map((row)=>({id:row.id,label:row.name})),books:(books.data ?? []).map((row)=>({id:row.id,label:row.title}))};
}

async function visibleExcerptIds(client:AdminClient, column:'author_id'|'book_id'|'edition_id', ids:string[]):Promise<string[]> {
  if(ids.length===0) return [];
  const {data,error}=await client.from('excerpts').select('id').in(column,ids).is('deleted_at',null).or(`status.eq.published,and(status.eq.scheduled,publish_at.lte.${new Date().toISOString()})`);
  if(error) throw new Error(error.message);
  return (data ?? []).map((row)=>row.id);
}
async function countRows(query:PromiseLike<{count:number|null;error:{message:string}|null}>):Promise<number>{const result=await query;if(result.error)throw new Error(result.error.message);return result.count??0;}

export async function getSourceDependencies(client:AdminClient, collection:SourceCollection, id:string):Promise<SourceDependencies>{
  if(collection==='authors'){
    const [direct,relations]=await Promise.all([
      countRows(client.from('excerpts').select('*',{count:'exact',head:true}).eq('author_id',id)),
      client.from('book_authors').select('book_id').eq('author_id',id),
    ]);
    if(relations.error) throw new Error(relations.error.message);
    const bookIds=(relations.data ?? []).map((row)=>row.book_id);
    const bookExcerpts=bookIds.length ? await countRows(client.from('excerpts').select('*',{count:'exact',head:true}).in('book_id',bookIds)) : 0;
    const [directPublic,throughBooks]=await Promise.all([visibleExcerptIds(client,'author_id',[id]),visibleExcerptIds(client,'book_id',bookIds)]);
    const relationshipCount=bookIds.length;
    return {total:direct+bookExcerpts+relationshipCount,publicImpact:directPublic.length,publicThroughBooks:throughBooks.length>0,labels:[`${direct} direct excerpt${direct===1?'':'s'}`,`${relationshipCount} book relationship${relationshipCount===1?'':'s'}`,`${bookExcerpts} excerpt${bookExcerpts===1?'':'s'} through books`]};
  }
  if(collection==='books'){
    const [excerpts,editions,visible]=await Promise.all([
      countRows(client.from('excerpts').select('*',{count:'exact',head:true}).eq('book_id',id)),
      countRows(client.from('editions').select('*',{count:'exact',head:true}).eq('book_id',id)),
      visibleExcerptIds(client,'book_id',[id]),
    ]);
    return {total:excerpts+editions,publicImpact:visible.length,labels:[`${excerpts} excerpt${excerpts===1?'':'s'}`,`${editions} edition${editions===1?'':'s'}`]};
  }
  if(collection==='editions'){
    const [excerpts,visible]=await Promise.all([countRows(client.from('excerpts').select('*',{count:'exact',head:true}).eq('edition_id',id)),visibleExcerptIds(client,'edition_id',[id])]);
    return {total:excerpts,publicImpact:visible.length,labels:[`${excerpts} excerpt${excerpts===1?'':'s'}`]};
  }
  const links=await client.from('excerpt_topics').select('excerpt_id').eq('topic_id',id);
  if(links.error) throw new Error(links.error.message);
  const excerptIds=(links.data ?? []).map((row)=>row.excerpt_id);
  let publicImpact=0;
  if(excerptIds.length){ const result=await client.from('excerpts').select('id').in('id',excerptIds).is('deleted_at',null).or(`status.eq.published,and(status.eq.scheduled,publish_at.lte.${new Date().toISOString()})`); if(result.error)throw new Error(result.error.message); publicImpact=result.data.length; }
  return {total:excerptIds.length,publicImpact,labels:[`${excerptIds.length} excerpt relationship${excerptIds.length===1?'':'s'}`]};
}

function valuesFromForm(form:FormData):Record<string,string|string[]>{
  const values:Record<string,string|string[]>={};
  for(const [key,value] of form.entries()){if(typeof value!=='string'||key==='csrf'||key==='action'||key==='author_action'||key==='author_to_add'||key.startsWith('inline_'))continue;if(key==='author_ids'){const current=values[key];values[key]=Array.isArray(current)?[...current,value]:[value];}else values[key]=value;}
  if(!values.author_ids) values.author_ids=[];
  return values;
}
export function inlineAuthorPayload(form:FormData):FormData{
  const read=(name:string)=>{const value=form.get(name);return typeof value==='string'?value:'';};
  const payload=new FormData();
  for(const [key,value] of Object.entries({name:read('inline_author_name'),slug:'',birth_year:read('inline_author_birth_year'),death_year:read('inline_author_death_year'),biography:read('inline_author_biography')}))payload.set(key,value);
  return payload;
}
export type InlineAuthorValues = { name: string; birth_year: string; death_year: string; biography: string };
/** Handles every ordered-author control, including saving a new author and associating it, without saving the book. */
export async function handleAuthorFormAction(client:AdminClient,form:FormData):Promise<(AuthorFormActionResult&{inline?:InlineAuthorValues})|null>{
  if(form.get('author_action')!=='create'){
    let available:string[]=[];
    try{available=(await getSourceOptions(client)).authors.map((author)=>author.id);}catch{/* additions are rejected; the page reports the load failure */}
    return applyAuthorFormAction(form,available);
  }
  const values=valuesFromForm(form);
  const ids=Array.isArray(values.author_ids)?values.author_ids:[];
  const payload=inlineAuthorPayload(form);
  const read=(name:string)=>{const value=payload.get(name);return typeof value==='string'?value:'';};
  const inline={name:read('name'),birth_year:read('birth_year'),death_year:read('death_year'),biography:read('biography')};
  if(ids.length>=50)return {values,changed:false,inline,message:'A book may list at most 50 authors.'};
  const result=await saveSourceRecord(client,'authors',payload,null,null);
  if(!result.ok||!result.id){const years=result.fieldErrors?.birth_year||result.fieldErrors?.death_year;const detail=result.fieldErrors?.name?'Enter the new author’s name (200 characters or fewer).':years?'Check the birth and death years. The death year cannot be earlier than the birth year.':result.message??'Check the new author fields and try again.';return {values,changed:false,inline,message:detail};}
  values.author_ids=[...ids,result.id];
  return {values,changed:true,message:'Author created and added. Save the book to keep the association.'};
}
export type AuthorFormActionResult = { values: Record<string,string|string[]>; message: string; changed: boolean };
/** Applies a no-JavaScript ordered-author control submission without saving the record. Returns null for ordinary saves. */
export function applyAuthorFormAction(form:FormData, availableAuthorIds:readonly string[]):AuthorFormActionResult|null{
  const action=form.get('author_action');
  if(typeof action!=='string'||action==='')return null;
  const values=valuesFromForm(form);
  const ids=Array.isArray(values.author_ids)?[...values.author_ids]:[];
  const [verb,target='']=action.split(':',2);
  const index=ids.indexOf(target);
  let message='The author list was not changed.';let changed=false;
  if(verb==='add'){
    const id=form.get('author_to_add');
    if(typeof id!=='string'||id==='')message='Select an author before choosing Add author.';
    else if(!z.uuid().safeParse(id).success||!availableAuthorIds.includes(id))message='That author is unavailable. Choose another author.';
    else if(ids.includes(id))message='That author is already associated with this book.';
    else if(ids.length>=50)message='A book may list at most 50 authors.';
    else{ids.push(id);message='Author added. Save the book to keep this change.';changed=true;}
  }else if(index>=0&&verb==='remove'){ids.splice(index,1);message='Author removed. Save the book to keep this change.';changed=true;}
  else if(index>0&&verb==='up'){[ids[index-1],ids[index]]=[ids[index]!,ids[index-1]!];message='Author moved earlier. Save the book to keep this change.';changed=true;}
  else if(index>=0&&index<ids.length-1&&verb==='down'){[ids[index],ids[index+1]]=[ids[index+1]!,ids[index]!];message='Author moved later. Save the book to keep this change.';changed=true;}
  values.author_ids=ids;
  return {values,message,changed};
}
function slugify(value:string):string{return value.normalize('NFKD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,110)||'record';}
async function availableSlug(client:AdminClient,collection:'authors'|'books'|'topics',requested:string,label:string,id:string|null):Promise<string>{
  const base=requested||slugify(label);
  for(let suffix=1;suffix<1000;suffix++){
    const candidate=suffix===1?base:`${base}-${suffix}`;
    let query=client.from(collection).select('id').eq('slug',candidate); if(id)query=query.neq('id',id);
    const {data,error}=await query.limit(1); if(error)throw new Error(error.message); if(!data.length&&!await slugRedirectsElsewhere(client,collection,candidate,id))return candidate;
    if(requested) throw new Error('slug_conflict');
  }
  throw new Error('slug_conflict');
}
function rpcErrorMessage(error:{code?:string;message:string}):string{
  if(error.code==='40001')return 'This record changed in another session. Reload before saving your work.';
  if(error.code==='23505')return 'That slug or relationship already exists. Choose a unique value.';
  if(error.code==='P0002')return 'The record no longer exists.';
  return 'The change could not be saved. No content was modified.';
}
function firstRecord(data:unknown):Record<string,unknown>|null{if(Array.isArray(data))return (data[0] as Record<string,unknown>|undefined)??null;return data&&typeof data==='object'?data as Record<string,unknown>:null;}

export async function saveSourceRecord(client:AdminClient,collection:SourceCollection,form:FormData,id:string|null,currentRevision:number|null):Promise<SaveResult>{
  const values=valuesFromForm(form);
  try{
    let parsed:Record<string,unknown>; let rpcName:string; let args:Record<string,unknown>;
    if(collection==='authors'){
      const result=authorSchema.safeParse({...values,birth_year:values.birth_year??'',death_year:values.death_year??''});
      if(!result.success)return {ok:false,fieldErrors:z.flattenError(result.error).fieldErrors,values};
      parsed=result.data; if(id&&parsed.slug==='')return {ok:false,fieldErrors:{slug:['Enter a slug for an existing record.']},values}; const finalSlug=await availableSlug(client,'authors',parsed.slug as string,parsed.name as string,id); values.slug=finalSlug;
      let label=lifespanFromYears(result.data.birth_year,result.data.death_year)??null;
      // A label written by hand for a record that never had years is not erased by an unrelated edit.
      if(id&&!label){
        const stored=await client.from('authors').select('birth_year,death_year,lifespan_label').eq('id',id).maybeSingle();
        if(stored.error||!stored.data)return {ok:false,message:'The record could not be read. No content was modified.',values};
        if(stored.data.birth_year===null&&stored.data.death_year===null)label=stored.data.lifespan_label;
      }
      rpcName='admin_save_author'; args={p_id:id,p_expected_revision:currentRevision,p_name:parsed.name,p_slug:finalSlug,p_birth_year:parsed.birth_year,p_death_year:parsed.death_year,p_lifespan_label:label,p_biography:parsed.biography};
    }else if(collection==='books'){
      const result=bookSchema.safeParse({...values,publication_year:values.publication_year??'',author_ids:Array.isArray(values.author_ids)?values.author_ids:[]});
      if(!result.success)return {ok:false,fieldErrors:z.flattenError(result.error).fieldErrors,values};
      parsed=result.data; if(id&&parsed.slug==='')return {ok:false,fieldErrors:{slug:['Enter a slug for an existing record.']},values}; const finalSlug=await availableSlug(client,'books',parsed.slug as string,parsed.title as string,id); values.slug=finalSlug;
      // New records are books. Existing records keep their stored type so legacy rows are never rewritten.
      let workType:Enums<'work_type'>='book';
      if(id){const stored=await client.from('books').select('work_type').eq('id',id).maybeSingle();if(stored.error||!stored.data)return {ok:false,message:'The record could not be read. No content was modified.',values};workType=stored.data.work_type;}
      rpcName='admin_save_book'; args={p_id:id,p_expected_revision:currentRevision,p_title:parsed.title,p_slug:finalSlug,p_original_title:parsed.original_title,p_work_type:workType,p_publication_year:parsed.publication_year,p_date_label:parsed.date_label,p_description:parsed.description,p_author_ids:parsed.author_ids};
    }else if(collection==='editions'){
      const result=editionSchema.safeParse({...values,publication_year:values.publication_year??''});
      if(!result.success)return {ok:false,fieldErrors:z.flattenError(result.error).fieldErrors,values};
      parsed=result.data; rpcName='admin_save_edition'; args={p_id:id,p_expected_revision:currentRevision,p_book_id:parsed.book_id,p_title:parsed.title,p_translator:parsed.translator,p_publisher:parsed.publisher,p_publication_year:parsed.publication_year,p_date_label:parsed.date_label,p_source_url:parsed.source_url};
    }else{
      const result=topicSchema.safeParse(values);
      if(!result.success)return {ok:false,fieldErrors:z.flattenError(result.error).fieldErrors,values};
      parsed=result.data; if(id&&parsed.slug==='')return {ok:false,fieldErrors:{slug:['Enter a slug for an existing record.']},values}; const finalSlug=await availableSlug(client,'topics',parsed.slug as string,parsed.name as string,id); values.slug=finalSlug;
      rpcName='admin_save_topic'; args={p_id:id,p_expected_revision:currentRevision,p_name:parsed.name,p_slug:finalSlug,p_description:parsed.description};
    }
    const {data,error}=await (client.rpc as unknown as Rpc)(rpcName,args);
    if(error)return {ok:false,message:rpcErrorMessage(error),values};
    const record=firstRecord(data); const savedId=record?.id;
    return typeof savedId==='string'?{ok:true,id:savedId,values}:{ok:false,message:'The database returned no saved record.',values};
  }catch(error){
    if(error instanceof Error&&error.message==='slug_conflict')return {ok:false,fieldErrors:{slug:['That slug is already in use.']},values};
    return {ok:false,message:'The change could not be saved. Confirm the Phase 04.2 migration is applied and try again.',values};
  }
}

export async function setSourceRecycled(client:AdminClient,collection:SourceCollection,id:string,revision:number,recycled:boolean):Promise<{ok:boolean;message?:string}>{
  const {error}=await (client.rpc as unknown as Rpc)('admin_set_source_recycled',{p_entity_type:sourceConfig[collection].kind,p_id:id,p_expected_revision:revision,p_recycled:recycled});
  return error?{ok:false,message:rpcErrorMessage(error)}:{ok:true};
}
