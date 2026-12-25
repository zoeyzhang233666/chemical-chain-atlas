import {illustrate} from './illustrations.js';
import fs from 'node:fs';
import {promises as f} from 'node:fs';
import path from 'node:path';
import {pipeline} from 'node:stream/promises';
import {createHash,randomUUID} from 'node:crypto';
import {Worker} from 'node:worker_threads';
import {z} from 'zod';
import {type FastifyInstance} from 'fastify';
import {relatedBooks} from './book-search.js';
import {pool} from '../db/pool.js';
import {grams,hits,type Edition} from './epub.js';
import {trace,documents,remap,correct} from './anchors.js';
import {registerRoutes} from './routes.js';
const id=z.string().regex(/^[0-9a-f]{64}$/),seq=z.coerce.number().int().nonnegative(),uuid=z.guid();
const q=z.object({mode:z.enum(['smart','exact']).optional(),balanced:z.boolean().optional(),illustrated:z.boolean().optional(),query:z.string().trim().min(1).max(160),book:id.optional(),offset:seq.default(0),limit:seq.min(1).max(60).default(30)});
const location=z.object({book:id,seq,lo:seq,hi:seq});
const hitCache=new Map<string,ReturnType<typeof hits>>();
let hitCount=0;
function positions(key:string,body:string,q:string){
 const prev=hitCache.get(key);if(prev)return prev;
 const list=hits(body,q);
 if(hitCount+list.length>120000||hitCache.size>1500){hitCache.clear();hitCount=0}
 if(list.length<=120000){hitCount+=list.length;hitCache.set(key,list)}
 return list
}
async function rankedBooks(input:z.infer<typeof q>){
 const {query,book,offset,limit}=input;
 const bounded=await pool.query(`with ranked as (
  select book,seq,title,row_number() over(partition by book order by (strpos(title,$3)>0) desc,seq) as pos
  from atlas_chapters where ($1::text is null or book=$1) and terms @> $2::text[]
 ), picked as (select * from ranked order by (strpos(title,$3)>0) desc,pos,book,seq limit 160)
 select p.book,p.seq,p.title chapter,b.title,c.href,c.body from picked p join atlas_chapters c using(book,seq)
 join atlas_books b on b.id=p.book order by p.pos,p.book,p.seq`,[book||null,grams(query),query]);
 const bins=new Map<string,any[]>(),seen=new Set<string>();
 for(const c of bounded.rows){
  if(/目录|索引|参考文献/.test(c.chapter))continue;
  const found=positions(c.book+':'+c.seq+':'+query,c.body,query);
  let best:any;
  for(const hit of found.slice(0,65)){
   const {from:lo,to:hi}=hit;
   const before=c.body.slice(Math.max(0,lo-52),lo),after=c.body.slice(hi,hi+86);
   const context=before+after;
   const collision=/[聚二三四氯氟甲乙丙丁苯烯基氨羟溴碘过苄羧]$/.test(before)||/^[醛酰基酸酯醇胺盐酮腈醚钙钠镁钾锌铝铵烷酚硫钴钡锡酐锂]/.test(after);
   if(collision)continue;
   const score=Number(c.chapter.includes(query))*5+Number(/用于|合成|应用|原料|生产|工业|制备|下游|加工|用途|产业链/.test(context))*4+Number(context.length>92);
   if(!best||score>best.score)best={score,book:c.book,seq:c.seq,lo,hi,chapter:c.chapter,title:c.title,before:before.replace(/\s+/g,' '),after:after.replace(/\s+/g,' '),match:c.body.slice(lo,hi)}
  }
  if(!best)continue;
  const k=best.before.slice(-24)+best.after.slice(0,36);if(seen.has(k))continue;seen.add(k);
  const bin=bins.get(c.book)||[];bin.push(best);bins.set(c.book,bin)
 }
 const groups=[...bins.values()].map(bin=>bin.sort((a,b)=>b.score-a.score)).sort((a,b)=>b[0].score-a[0].score);
 const rows:any[]=[];
 for(let i=0;groups.some(g=>g[i]);i++)for(const g of groups)if(g[i]){const {score,...item}=g[i];rows.push(item)}
 return {rows:rows.slice(offset,offset+limit),next:rows.length>offset+limit?offset+limit:null,scope:'按章节取代表段落。完整顺序检索请传 balanced=false。'}
}
export async function searchBooks(input:z.infer<typeof q>){
 const {query,book,offset,limit}=input,terms=grams(query);
 const rows:any[]=[];let total=0;
 // Intersect a short character/bigram signature, then verify every hit against original UTF-16 offsets.
 let cursor='',n=-1;
 while(true){
  const result=await pool.query(`select c.book,b.title,c.seq,c.title chapter,c.body,c.href from atlas_chapters c join atlas_books b on b.id=c.book
    where ($1::text is null or c.book=$1) and c.terms @> $2::text[] and (c.book,c.seq)>($3::text,$4::int)
    order by c.book,c.seq limit 24`,[book||null,terms,cursor,n]);
  if(!result.rows.length)break;
  for(const c of result.rows){
   cursor=c.book;n=c.seq;
   for(const hit of positions(c.book+':'+c.seq+':'+query,c.body,query)){
    if(total++<offset)continue;
    const {from:lo,to:hi}=hit;
    rows.push({book:c.book,title:c.title,seq:c.seq,chapter:c.chapter,href:c.href,lo,hi,before:c.body.slice(Math.max(0,lo-88),lo),match:c.body.slice(lo,hi),after:c.body.slice(hi,hi+110)});
    if(rows.length>limit)return {rows:rows.slice(0,limit),next:offset+limit}
   }
  }
  if(result.rows.length<24)break
 }
 return {rows,next:null}
}
export function unpack(file:string,dir:string):Promise<Edition>{
 return new Promise((resolve,reject)=>{
  const worker=new Worker(new URL('./unpack.js',import.meta.url),{workerData:{file,dir},resourceLimits:{maxOldGenerationSizeMb:950}});
  const timer=setTimeout(()=>{void worker.terminate();reject(Error('原书解析超时'))},180000);
  worker.once('message',resolve);worker.once('error',reject);
  worker.once('exit',code=>{clearTimeout(timer);if(code)reject(Error('未能读取本书，可能已损坏、加密或过大'))})
 })
}
let pending=Promise.resolve();
export function serial<T>(fn:()=>Promise<T>):Promise<T>{const next=pending.then(fn);pending=next.then(()=>{},()=>{});return next}
export function bookRoot(){return path.join(process.env.SAG_DESKTOP_MCP_PROFILE!,'originals')}
export async function insertEdition(client:import('pg').PoolClient,book:string,original:string,size:number,data:Edition,added?:string){
 await client.query('insert into atlas_books(id,title,author,original,bytes,chapters,images,toc,added) values($1,$2,$3,$4,$5,$6,$7,$8,coalesce($9::timestamptz,now()))',[book,data.title,data.author,original,size,data.chapters.length,data.images,JSON.stringify(data.toc),added]);
 for(const a of data.chapters){
  await client.query('insert into atlas_chapters(book,seq,href,title,body,tree,terms) values($1,$2,$3,$4,$5,$6,$7)',[book,a.seq,a.href,a.title,a.body,JSON.stringify(a.tree),a.terms])
 }
}
async function ingest(dir:string,book:string,original:string,size:number){
 if((await pool.query('select 1 from atlas_books where id=$1',[book])).rowCount){
  const dest=path.join(bookRoot(),book);
  if(!fs.existsSync(path.join(dest,'original.epub'))){
   await unpack(path.join(dir,'original.epub'),dir);
   await f.mkdir(dest,{recursive:true,mode:0o700});
   for(const file of (await f.readdir(dir)).sort((a,b)=>Number(a==='original.epub')-Number(b==='original.epub'))){
    if(!fs.existsSync(path.join(dest,file)))await f.copyFile(path.join(dir,file),path.join(dest,file),fs.constants.COPYFILE_EXCL)
   }
  }
  return {id:book,duplicate:true};
 }
 const data=await unpack(path.join(dir,'original.epub'),dir);
 const client=await pool.connect(),dest=path.join(bookRoot(),book);
 try{
  await client.query('begin');
  await insertEdition(client,book,original,size,data)
  if(fs.existsSync(dest))await f.rename(dest,dest+'.recovery-'+randomUUID());
  await f.rename(dir,dest);await client.query('commit')
 }catch(e){await client.query('rollback');throw e}finally{client.release()}
 try{return {id:book,title:data.title,...await remap(book)}}catch{return {id:book,title:data.title,warning:'已保存，关联未完成，请重新匹配'}}
}
export function registerBooks(app:FastifyInstance){
 const base='/api/library';
 app.addContentTypeParser('application/epub+zip',(req,stream,done)=>done(null,stream));
 app.post(base+'/import',{bodyLimit:512*1024*1024},async(req,rep)=>{
  const original=z.object({name:z.string().min(1).max(350)}).parse(req.query).name;
  if(!req.headers['content-type']?.startsWith('application/epub+zip'))return rep.code(400).send({message:'请选择 EPUB 文件'});
  await f.mkdir(bookRoot(),{recursive:true,mode:0o700});
  const dir=await f.mkdtemp(path.join(bookRoot(),'.incoming-')),hash=createHash('sha256');let bytes=0;
  try{
   await pipeline(req.body as NodeJS.ReadableStream,async function*(input){for await(const buf of input as AsyncIterable<Buffer>){
    if((bytes+=buf.length)>512*1024*1024)throw Error('单本文件上限 512 MB');hash.update(buf);yield buf
   }},fs.createWriteStream(path.join(dir,'original.epub'),{mode:0o600}));
   return await serial(()=>ingest(dir,hash.digest('hex'),original,bytes))
  }catch(e){return rep.code(422).send({message:(e as Error).message})}finally{await f.rm(dir,{recursive:true,force:true})}
 });
 // Titles are independent of the full-text integrity check. Keep the original API
 // for backup tools and clients which also need verified link counts.
 const listing='select id,title,author,original,chapters,bytes,images,added from atlas_books order by added desc,id';
 app.get(base+'/shelf',async()=>({books:(await pool.query(listing)).rows}));
 app.get(base,async()=>({books:(await pool.query(`select b.*,coalesce(v.linked,0) as linked from (${listing}) b
 left join (select a.book,count(*)::int linked from atlas_anchors a
 join source_chunks c on c.id=a.chunk and a.digest=md5(c.content)
 join documents d on c.document_id=d.id join sources s on d.source_id=s.id
 where d.archived_at is null and s.archived_at is null group by a.book) v on v.book=b.id
 order by b.added desc,b.id`)).rows}));
 app.get(base+'/documents',async()=>({rows:await documents()}));
 app.post(base+'/match',async(req)=>{
  const x=z.object({book:id.optional(),doc:uuid.optional(),force:z.boolean().optional()}).parse(req.body);
  return serial(()=>remap(x.book,x.doc,!!(x.force&&x.doc&&x.book)))
 });
 app.post(base+'/detach',async(req)=>{
  const {doc}=z.object({doc:uuid}).parse(req.body);
  return serial(async()=>{
   await pool.query(`with removed as (delete from atlas_anchors a using source_chunks c where c.id=a.chunk and c.document_id=$1)
    insert into atlas_book_docs(doc,kind) values($1,'off') on conflict(doc) do update set book=null,kind='off'`,[doc]);return {ok:true}
  })
 });
 app.post(base+'/search',async req=>{
  const query=q.parse(req.body);
  const nearby=query.mode==='smart'?await relatedBooks(query):null;
  const result=nearby?.rows.length||nearby&&query.offset?nearby:query.balanced?await rankedBooks(query):await searchBooks(query);
  if(query.illustrated)await illustrate(result.rows);
  return result
 });
 app.post(base+'/trace',async req=>trace(z.object({chunkId:uuid.optional(),eventId:uuid.optional(),entityId:uuid.optional(),entityIds:z.array(uuid).min(1).max(5000).optional(),otherId:uuid.optional(),offset:seq.optional()}).refine(x=>x.chunkId||x.eventId||x.entityId||x.entityIds).parse(req.body)));
 app.post(base+'/correct',async req=>{
  const x=z.object({mode:z.enum(['pin','block','retry']),chunk:uuid,anchor:location.optional()}).refine(x=>x.mode!=='pin'||x.anchor).parse(req.body);
  return serial(async()=>{
   const result=await correct(x.chunk,x.mode,x.anchor);
   if(x.mode==='retry'){const d=(await pool.query('select document_id from source_chunks where id=$1',[x.chunk])).rows[0];if(d?.document_id)await remap(undefined,d.document_id)}
   return result
  })
 });
 app.get(base+'/:book/toc',async req=>{
  const {book}=z.object({book:id}).parse(req.params);
  return {...(await pool.query('select title,author,toc from atlas_books where id=$1',[book])).rows[0],sections:(await pool.query('select seq,title,href from atlas_chapters where book=$1 order by seq',[book])).rows}
 });
 app.get(base+'/:book/section/:seq',async(req,rep)=>{
  const x=z.object({book:id,seq}).parse(req.params);
  const row=(await pool.query('select title,href,seq,tree from atlas_chapters where book=$1 and seq=$2',[x.book,x.seq])).rows[0];
  if(!row)return rep.code(404).send({message:'章节不存在'});return row
 });
 app.post(base+'/passage',async req=>{
  const x=location.extend({context:seq.max(2000).default(300)}).parse(req.body);
  const c=(await pool.query('select title,body,href from atlas_chapters where book=$1 and seq=$2',[x.book,x.seq])).rows[0];
  if(!c||x.lo>=x.hi||x.hi>c.body.length||x.hi-x.lo>3000)throw Error('无效的位置或超过 3000 字符');
  return {...x,chapter:c.title,href:c.href,before:c.body.slice(Math.max(0,x.lo-x.context),x.lo),text:c.body.slice(x.lo,x.hi),after:c.body.slice(x.hi,x.hi+x.context)}
 });
 app.get(base+'/:book/file/:asset',async(req,rep)=>{
  const {book,asset}=z.object({book:id,asset:z.string().regex(/^(original\.epub|[a-f0-9]{64}\.(jpg|png|gif|svg|webp|avif|bmp))$/)}).parse(req.params);
  const file=path.join(bookRoot(),book,asset);
  if(!fs.existsSync(file)||!(await pool.query('select id from atlas_books where id=$1',[book])).rowCount)return rep.code(404).send();
  const ext=asset.split('.').pop()!;
  rep.header('X-Content-Type-Options','nosniff').header('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; sandbox");
  if(ext==='epub')rep.header('Content-Disposition','attachment; filename=original.epub');
  return rep.type(ext==='epub'?'application/epub+zip':'image/'+(ext==='svg'?'svg+xml':ext==='jpg'?'jpeg':ext)).send(fs.createReadStream(file))
 });
 app.delete(base+'/:book',async req=>{
  const {book}=z.object({book:id}).parse(req.params);
  return serial(async()=>{
   const r=await pool.query('delete from atlas_books where id=$1',[book]);
   if(r.rowCount)await f.rm(path.join(bookRoot(),book),{recursive:true,force:true});
   return {ok:true}
  })
 });
 app.post(base+'/locations',async req=>{
  const {after}=z.object({after:uuid.optional()}).parse(req.body);
  const {rows}=await pool.query(`select c.document_id doc,c.id chunk,a.book,a.seq,a.lo,a.hi,a.method,a.digest,(sk.chunk is not null) blocked
    from source_chunks c left join atlas_anchors a on a.chunk=c.id and a.digest=md5(c.content)
    left join atlas_skipped sk on sk.chunk=c.id
    where (a.chunk is not null or sk.chunk is not null) and c.id>$1 order by c.id limit 4000`,[after||'00000000-0000-0000-0000-000000000000']);
  return {rows,next:rows.length===4000?rows.at(-1).chunk:null}
 });
 registerRoutes(app,query=>rankedBooks({query,offset:0,limit:5}))
}
