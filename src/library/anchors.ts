import {pool} from '../db/pool.js';
import {config} from '../config/env.js';
import {fold} from './epub.js';
import {setImmediate} from 'node:timers/promises';
export const tenant=config.DEFAULT_TENANT_ID;
export const active='s.tenant_id=$1 and s.archived_at is null and d.archived_at is null';
export const titleKey=(s:string)=>fold(s||'').replace(/\.epub$/i,'').replace(/[\s《》【】·:：]/gu,'');
type Chapter={seq:number;title:string;body:string;href:string};
export function normalize(body:string){
 let key='',pos:number[]=[];
 for(let at=0;at<body.length;){
  const c=String.fromCodePoint(body.codePointAt(at)!);
  const symbol=(c==='_'||c==='^')&&/[a-zA-Z0-9λμσ]/.test(body[at-1]||'')&&/[a-zA-Z0-9+-]/.test(body[at+1]||'')?'':c;
  const token=fold(symbol).replace(/[\s\u00ad\u200b\ufeff]/gu,'').replace(/[‐‑–]/gu,'-').replace(/[“”]/gu,'"').replace(/[‘’]/gu,"'");
  for(let i=0;i<token.length;i++)pos.push(at);
  key+=token;at+=c.length
 }
 return {key,pos}
}
export function clean(s:string){return normalize(s.replace(/\[IMG:[^\]]+\]|\[图[：:]\s*(?:[a-z0-9._/-]{1,160}\.(?:jpe?g|png|gif|webp|svg|bmp|avif))\s*\]/gi,'')).key}
export function entryBody(raw:string,title:string){
 const label=clean(title);
 if(label.length<5)return '';
 const key=clean(raw);
 if(!key.startsWith(label+':'))return '';
 const rest=key.slice(label.length+1);
 return /^【[^】]{1,22}】.{5,}/u.test(rest)?rest:''
}
export function verifies(raw:string,title:string,slice:string){
 const text=clean(slice);
 return text.length>0&&(text===clean(raw)||text===entryBody(raw,title))
}
export function locator(chaps:Chapter[],book:string){
 const sections=chaps.map(ch=>({...ch,...normalize(ch.body)}));
 const entries=new Map<string,typeof sections>();
 for(const c of sections){
  const k=clean(c.title);
  if(k.length>=5&&c.key.startsWith(k))entries.set(k,[...(entries.get(k)||[]),c])
 }
 return (raw:string,heading:string,ref?:any)=>{
  const key=clean(raw);
  if(!key)return null;
  if(ref?.book){
   if(ref.book!==book)return null;
   const ch=sections.find(c=>c.seq===ref.seq);
   if(ch&&Number.isInteger(ref.lo)&&Number.isInteger(ref.hi)&&ref.lo>=0&&ref.hi>ref.lo&&ref.hi<=ch.body.length&&verifies(raw,ch.title,ch.body.slice(ref.lo,ref.hi)))
    return {seq:ch.seq,lo:ref.lo,hi:ref.hi,method:'anchor'};
   return null
  }
  const prefix=key.split(':【',1)[0],match=entries.get(prefix);
  if(match?.length===1){
   const c=match[0],fragment=entryBody(raw,c.title);
   if(fragment){
    const at=c.key.indexOf(fragment);
    if(at>=prefix.length&&c.key.indexOf(fragment,at+1)===-1){
     const lo=c.pos[at],last=c.pos[at+fragment.length-1],hi=last+String.fromCodePoint(c.body.codePointAt(last)!).length;
     if(clean(c.body.slice(lo,hi))===fragment)return {seq:c.seq,lo,hi,method:'entry'}
    }
   }
  }
  if(key.length<14||key.length>24000||key.replace(/[^\p{L}\p{N}]/gu,'').length<10)return null;
  const found=[];
  for(const c of sections){
   let start=0;
   while(start<c.key.length){
    const at=c.key.indexOf(key,start);if(at<0)break;
    const lo=c.pos[at], last=c.pos[at+key.length-1],hi=last+String.fromCodePoint(c.body.codePointAt(last)!).length;
    if(clean(c.body.slice(lo,hi))===key)found.push({seq:c.seq,lo,hi,method:'exact',title:c.title});
    if(found.length>30)return null;
    start=at+1;
   }
  }
  if(found.length===1)return found[0];
  const narrowed=found.filter(x=>titleKey(x.title).length>=5&&titleKey(heading).includes(titleKey(x.title)));
  return narrowed.length===1?{...narrowed[0],method:'chapter'}:null
 }
}
export async function documents(doc?:string,brief=false){
 return (await pool.query(`select d.id,d.title,d.source_name as source,s.name project,m.book,m.kind,
 case when not $3 then (select count(*)::int from source_chunks c where c.document_id=d.id) end chunks,
 (select array_agg(distinct c.metadata->'epub'->>'book') from source_chunks c where c.document_id=d.id and c.metadata->'epub'->>'book' is not null) hints,
 case when not $3 then (select count(*)::int from source_chunks c join atlas_anchors a on a.chunk=c.id and a.digest=md5(c.content) where c.document_id=d.id) end linked
 from documents d join sources s on s.id=d.source_id left join atlas_book_docs m on m.doc=d.id
 where ${active} and ($2::uuid is null or d.id=$2) order by d.title,s.name`,[tenant,doc||null,brief])).rows;
}
export async function remap(book?:string,doc?:string,force=false){
 const books=(await pool.query('select id,title,original from atlas_books')).rows;
 const target=books.find(b=>b.id===book);
 if(!books.length)return {mapped:0,scanned:0};
 const names=(b:any)=>[titleKey(b.title),titleKey(b.original)].filter(x=>x.length>=3);
 let mapped=0,scanned=0;
 const docs=await documents(doc,true);
 const cache=new Map<string,ReturnType<typeof locator>>();
 for(const d of docs){
  if(doc&&doc!==d.id)continue;
  const candidates=d.hints?.length?books.filter(b=>d.hints.length===1&&b.id===d.hints[0]):books.filter(b=>names(b).some(k=>[titleKey(d.title),titleKey(d.source)].includes(k)));
  if(book&&d.book!==book&&!candidates.some(b=>b.id===book)&&!doc)continue;
  const binding=d.kind==='manual'||d.kind==='off';
  const chosen=force&&target?book:binding?d.book:candidates.length===1?candidates[0].id:null;
  if(!chosen){
   if(d.kind==='auto'&&d.book){
    await pool.query("delete from atlas_anchors a using source_chunks c where a.chunk=c.id and c.document_id=$1 and a.method not in ('manual','anchor')",[d.id]);
    await pool.query("delete from atlas_book_docs where doc=$1 and kind='auto'",[d.id]);
   }
   continue
  }
  if(!force&&!doc&&book&&book!==chosen)continue;
  const client=await pool.connect();
  try{
   await client.query('begin');
   await client.query('select pg_advisory_xact_lock(hashtext($1))',[d.id]);
   if(force)await client.query('delete from atlas_anchors a using source_chunks c where a.chunk=c.id and c.document_id=$1 and a.book<>$2',[d.id,chosen]);
   await client.query(`insert into atlas_book_docs(doc,book,kind) values($1,$2,$3) on conflict(doc) do update set book=excluded.book,kind=excluded.kind,updated=now()`,[d.id,chosen,force||binding?'manual':'auto']);
   const chunks=(await client.query(`select c.id,c.content,c.heading,md5(c.content) digest,c.metadata->'epub' as ref from source_chunks c
    left join atlas_anchors a on a.chunk=c.id left join atlas_skipped r on r.chunk=c.id
    where c.document_id=$1 and r.chunk is null and (a.chunk is null or a.digest<>md5(c.content) or ($2 and a.method not in ('manual','anchor')))`,[d.id,force])).rows;
   if(chunks.length){
    if(!cache.has(chosen)){
     if(cache.size>1)cache.clear();
     const chapters=await client.query('select seq,title,href,body from atlas_chapters where book=$1 order by seq',[chosen]);
     cache.set(chosen,locator(chapters.rows,chosen))
    }
    const find=cache.get(chosen)!;
    const links=[];
    for(const c of chunks){
     const a=find(c.content,c.heading||'',c.ref);
     if(a)links.push({chunk:c.id,...a,digest:c.digest});
     if(++scanned%60===0)await setImmediate()
    }
    await client.query(`insert into atlas_anchors(chunk,book,seq,lo,hi,method,digest)
     select chunk,$1,seq,lo,hi,method,digest from jsonb_to_recordset($2) as v(chunk uuid,seq int,lo int,hi int,method text,digest text)
     on conflict(chunk) do update set book=excluded.book,seq=excluded.seq,lo=excluded.lo,hi=excluded.hi,method=excluded.method,digest=excluded.digest`,[chosen,JSON.stringify(links)]);
    mapped+=links.length
   }
   await client.query('commit')
  }catch(e){await client.query('rollback');throw e}finally{client.release()}
 }
 return {mapped,scanned}
}
export type TraceInput={chunkId?:string;eventId?:string;entityIds?:string[];entityId?:string;otherId?:string;offset?:number};
export async function trace(t:TraceInput){
 const ids=t.entityIds|| (t.entityId?[t.entityId]:null);
 const args=[tenant,t.chunkId||null,t.eventId||null,ids,t.otherId||null,t.offset||0];
 const {rows}=await pool.query(`with evidence as (
  select distinct on(c.id) c.id as chunk,c.document_id doc,d.title as document,c.heading,left(c.content,400) as excerpt,e.id as event,e.title as fact,
  a.seq,a.book,a.lo,a.hi,a.method,ab.title as title,ch.title as chapter,
  exists(select 1 from atlas_skipped sk where sk.chunk=c.id) as ignored
  from source_chunks c join documents d on d.id=c.document_id join sources s on s.id=d.source_id
  left join events e on e.chunk_id=c.id and e.document_id=d.id and e.deleted_at is null
  left join atlas_anchors a on a.chunk=c.id and a.digest=md5(c.content)
  left join atlas_books ab on ab.id=a.book left join atlas_chapters ch on ch.book=a.book and ch.seq=a.seq
  where ${active} and ($2::uuid is null or c.id=$2) and ($3::uuid is null or e.id=$3)
  and ($4::uuid[] is null or exists(select 1 from event_entities ee where ee.event_id=e.id and ee.entity_id=any($4)))
  and ($5::uuid is null or exists(select 1 from event_entities ee where ee.event_id=e.id and ee.entity_id=$5))
  order by c.id,e.id)
 select *,count(*) over()::int as total from evidence order by book nulls last,seq,lo,document,chunk limit 30 offset $6`,args);
 return {rows,total:rows[0]?.total||0}
}
export async function correct(chunk:string,mode:string,a?:{book:string;seq:number;lo:number;hi:number}){
 const client=await pool.connect();
 try{
  await client.query('begin');
  const r=await client.query(`select c.id,c.document_id,md5(c.content) digest from source_chunks c join documents d on c.document_id=d.id join sources s on d.source_id=s.id where ${active} and c.id=$2 for update of c`,[tenant,chunk]);
  if(!r.rowCount)throw Error('切片不可用');
  await client.query('delete from atlas_anchors where chunk=$1',[chunk]);
  await client.query('delete from atlas_skipped where chunk=$1',[chunk]);
  if(mode==='block')await client.query('insert into atlas_skipped values($1)',[chunk]);
  if(mode==='pin'&&a){
   const c=(await client.query('select body from atlas_chapters where book=$1 and seq=$2',[a.book,a.seq])).rows[0];
   if(!c||a.lo<0||a.hi<=a.lo||a.hi>c.body.length)throw Error('无效的文字范围');
   await client.query("insert into atlas_anchors values($1,$2,$3,$4,$5,'manual',$6)",[chunk,a.book,a.seq,a.lo,a.hi,r.rows[0].digest]);
  }
  await client.query('commit');return {ok:true}
 }catch(e){await client.query('rollback');throw e}finally{client.release()}
}
