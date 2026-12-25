import {studyDepth,researchTerms} from './depth.js';
import {randomUUID} from 'node:crypto';
import {checkScope,studyRoutes,studyTree} from './study.js';
import {bindShelf,shelf,centered,readingList,officialNotes} from './focus.js';
import {z} from 'zod';
import curated from './domestic.json' with {type:'json'};
import titles from './profession.json' with {type:'json'};
import {atlasMatch,branchReading,entriesByKey} from './handbook.js';
import {pool} from '../db/pool.js';
import {sha} from './epub.js';
import type {FastifyInstance} from 'fastify';
import {builtins,findMap,markdown,norm,head,identity,vector,type Sheet,type Citation} from './presentation.js';

const clean=(n:number,min=1)=>z.string().trim().min(min).max(n).refine(s=>!/[<>\x00-\x1f]|!\[|\]\(|\[\[|`/.test(s));
const title=clean(48).refine(s=>!/[~]/.test(s));
const label=clean(35).refine(s=>/^.{1,20}(~[^~]{1,14})?$/.test(s)&&!/[→⇒]|^待核|^未知$|^其他$/.test(s)&&s.split('~').length<3);
const route=z.array(label).min(1).max(8);
const study=z.object({owner:clean(120),path:z.array(title).min(1).max(160),focus:title,mode:z.literal('selection').optional(),branches:z.array(z.array(title).min(1).max(9)).max(32).optional()}).optional();
const explanation=z.object({from:title,to:title,description:clean(160,4)});
const comparison=z.object({columns:z.array(clean(28)).min(2).max(4),rows:z.array(z.array(clean(90))).min(2).max(8)})
 .refine(t=>t.rows.every(r=>r.length===t.columns.length));
const sheet=z.object({
 subtitle:clean(60),summary:clean(450,32),
 up:z.array(route).max(18),down:z.array(route).max(48),
 sections:z.array(z.object({title:clean(50),body:clean(780,40),see:z.array(clean(176)).max(4).optional()})).min(3).max(7),
 comparison:comparison.optional(),
 relations:z.array(explanation).max(64).optional()
});
const professional=new Set(builtins.flatMap(m=>m.references?.map(c=>c.url).filter(Boolean)||[]));
for(const {url} of curated)professional.add(url);
for(const [,url] of Object.values(titles))professional.add(url);
export function trustedCitation(v:string){
 if(professional.has(v))return true;
 if(/[<>\\\[\]\s]/.test(v))return false;
 try{
  const u=new URL(v);
  if(u.protocol!=='https:'||u.port||u.username||u.password)return false;
  if(/(^|\.)(gov\.cn|edu\.cn|cas\.cn|ac\.cn|cninfo\.com\.cn|sse\.com\.cn|szse\.cn|sinopec\.com|petrochina\.com\.cn|cpcif\.org\.cn|gov|europa\.eu|org\.uk|basf\.com|wacker\.com|dow\.com|arkema\.com)$/i.test(u.hostname))return true;
  return (u.hostname==='europepmc.org'&&/^\/article\/(?:MED\/\d+|PMC\/PMC\d+)$/.test(u.pathname))||
   (u.hostname==='openalex.org'&&/^\/W\d+$/i.test(u.pathname))||
   (u.hostname==='doi.org'&&/^\/10\.\d{4,9}\/[-a-z0-9._;()/:]+$/i.test(u.pathname))||
   (['zh.wikipedia.org','en.wikipedia.org'].includes(u.hostname)&&u.pathname.startsWith('/wiki/'))||
   (u.hostname==='pubchem.ncbi.nlm.nih.gov'&&/^\/compound\/\d+$/.test(u.pathname));
 }catch{return false}
}
const citation=z.object({
 asset:z.string().regex(/^[a-f0-9]{64}\.[a-z0-9]{2,6}$/).optional(),
 match:z.string().max(60).optional(),
 title:clean(176),
 event:z.guid().optional(),
 url:z.string().url().max(900).refine(trustedCitation).optional(),
 at:z.object({book:z.string().regex(/^[a-f0-9]{64}$/),seq:z.number().int().nonnegative(),lo:z.number().int().nonnegative(),hi:z.number().int().positive()}).optional()
});
const input=z.object({study,references:z.array(citation).max(25).default([]),topic:title,data:sheet,model:z.string().regex(/^[A-Za-z0-9_:+/.-]{1,96}$/),sources:z.array(clean(220)).max(12).default([])});
export function validateMap(value:unknown,generated=false){
 const {topic,model,data,sources,references,study:segment}=input.parse(value);
 if(segment&&generated){
  // The two selected sides may be short or share the same first process.
  // Only restore paths with labels that meet our rendering constraints.
  const anchors={...segment,branches:segment.branches?.filter(r=>r.every(v=>label.safeParse(v).success))};
  if(segment.mode||segment.path.every(v=>label.safeParse(v).success)){
   const paths=studyRoutes(anchors,data);
   data.up=z.array(route).max(18).parse(paths.up);
   data.down=z.array(route).max(48).parse(paths.down)
  }
 }
 const original=findMap(topic);
 const main=original?.topic||identity(topic);
 // A grade (重质纯碱) may resolve to a family for lookup but remains a valid branch.
 const lookupOnly=new Set(['糊树脂','重质纯碱','轻质纯碱','重碱','轻碱','液碱','片碱','海水','盐湖','卤水','醚后碳四','醚后C4','电镍','石油苯','加氢苯','涤纶','PP粉','PVC糊','PVC粉','聚氯乙烯糊树脂','聚酯切片','异构级二甲苯','溶剂二甲苯']);
 const aliases=[segment?.focus||main,...(original?.aliases||[]).filter(x=>!lookupOnly.has(x))].map(norm);
 for(const rows of [data.up,data.down]){
  const seen=new Set<string>();
  for(const row of rows){
   const names=row.map(s=>norm(head(s)));
   if(names.some(n=>!n||aliases.includes(n))||new Set(names).size!==names.length||seen.has(names.join('/')))throw Error('模型返回的路径重复或自循环，请补充工艺范围后重试');
   seen.add(names.join('/'))
  }
 }
 if(!segment&&(!data.up.length||data.down.length<4||data.down.filter(r=>r.length>1).length<3||new Set(data.down.map(r=>head(r[0]))).size<2))throw Error('衍生品或终端路径不足，请补充产品类别后重试');
 const focus=segment?.focus||main;
 const rows=[...data.up.map(path=>[...path,focus]),...data.down.map(path=>[focus,...path])];
 if(segment){
  if(norm(segment.owner)===norm(main))throw Error('深研专题与原图需要不同的名称');
  checkScope(segment,rows,norm([data.summary,...data.sections.flatMap(x=>[x.title,x.body])].join(' ')))
 }
 if(data.relations){
  const key=(a:string,b:string)=>JSON.stringify([norm(head(a)),norm(head(b))]);
  const adjacent=new Map<string,string[]>();
  for(const row of rows)for(let i=1;i<row.length;i++)adjacent.set(key(row[i-1],row[i]),[head(row[i-1]),head(row[i])]);
  data.relations=data.relations.flatMap(r=>{
   const id=key(r.from,r.to),pair=adjacent.get(id);
   if(!pair)return [];
   adjacent.delete(id);
   return [{from:pair[0],to:pair[1],description:r.description}]
  })
 }
 const d:Sheet={topic:main,model,references,aliases:original?.aliases||[topic].filter(n=>n!==main),family:segment?'链段深研':original?.family||'自建专题',...(segment?{study:segment}:{}),...data,sources:['根据模型知识和本次提供的参考资料编写，未逐条验证。',...sources]};
 return d
}
const stateKey=(topic:string)=>'map28:'+sha(norm(topic));
type Store={active:string|null;revisions:Sheet[]};
async function log(name:string):Promise<Store>{
 const row=(await pool.query('select value from atlas_library_state where key=$1',[stateKey(name)])).rows[0];
 return row?JSON.parse(row.value):{active:'',revisions:[]}
}
export async function collection(availableOnly=true){
 const rows=(await pool.query("select (value::jsonb)->'revisions'->((value::jsonb)->>'active')::int as current from atlas_library_state where key like 'map28:%' order by key")).rows;
 const maps:Sheet[]=rows.map(r=>r.current).filter(Boolean).map((m:Sheet)=>{
  const original=findMap(m.topic);
  return original?{...m,aliases:[...new Set([...m.aliases,...original.aliases])]}:m
 });
 const all=maps.length?[...maps,...builtins.filter(b=>!maps.some(m=>norm(m.topic)===norm(b.topic)))]:builtins;
 if(!availableOnly)return all;
 const books=new Set((await pool.query('select id from atlas_books')).rows.map(v=>v.id));
 return bindShelf(all.map(m=>{
  const refs=m.references?.filter(c=>!c.at||books.has(c.at.book))||[];
  const seen=new Set(refs.map(c=>c.asset||c.url||JSON.stringify(c.at)));
  // A study title is rarely a phrase in an EPUB. Prefer one passage per
  // selected branch, excluding generic process figures from other industries.
  const local=m.study?researchTerms(m.study).filter(t=>t!==m.study!.focus).slice(0,4)
   .flatMap(t=>readingList([t],books).filter(r=>!r.asset).slice(0,1)):readingList([m.topic],books);
  const extra:Citation[]=[...local,...officialNotes(m.topic).map(({title,url})=>({title,url}))];
  const additions=extra.filter(c=>{
   const key=c.asset||c.url||JSON.stringify(c.at);
   if(seen.has(key))return false;
   seen.add(key);return true
  });
  return {...m,references:[...refs,...additions]}
 }),[...books])
}
export async function presentation(query:string,node?:string){
 return renderedPage(await collection(),query,node)
}
function renderedPage(maps:Sheet[],query:string,node?:string){
 const match=atlasMatch(query,node,maps);
 const direct=match.mode==='product'?match.sheet:centered(match,maps);
 const owner=direct||(match.choice&&branchReading(match,match.choice.sheet));
 if(!owner)return;
 return {map:owner,topic:owner.topic,source:owner.model?'ai':'editorial',inside:!direct,version:sha(JSON.stringify(owner)).slice(0,12),wiki:markdown(owner,maps)}
}
const format='chemical-chain-atlas/maps';
const archive=z.object({
 format:z.literal(format),version:z.literal(1),
 topics:z.array(z.object({
  active:z.string().regex(/^(0|[1-9][0-9]*)$/).nullable(),
  revisions:z.array(z.object({study,topic:title,model:input.shape.model,created:z.iso.datetime(),
   family:z.string().max(80).optional(),aliases:z.array(z.string().max(120)).max(64).optional(),
   references:input.shape.references,sources:z.array(clean(220)).min(1).max(13)}).extend(sheet.shape)).min(1)
 }))
});
// Recreate canonical keys and digests. Imported metadata never selects a database row.
export function decodeArchive(value:unknown){
 const legacy=z.object({map:z.object({topic:title}),history:z.object({revisions:z.array(z.unknown()).min(1)}).passthrough()}).safeParse(value);
 const data=archive.parse(legacy.success?{format,version:1,topics:[legacy.data.history]}:value);
 const keys=new Set<string>();
 return data.topics.map(({active,revisions})=>{
  const items=revisions.map(r=>{
   const d=validateMap({study:r.study,topic:r.topic,model:r.model,references:r.references,sources:r.sources.slice(1),data:r});
   // Preserve the digest of a personal edition when the app has since added a standard one.
   if(r.family==='自建专题'&&!r.aliases?.length){d.family='自建专题';d.aliases=[]}
   d.revision=sha(JSON.stringify(d)).slice(0,16);d.created=r.created;
   return d
  });
  const name=items[0].topic,key=stateKey(name);
  if(keys.has(key)||items.some(m=>m.topic!==name)||active!==null&&!items[Number(active)]||
    active===null&&!(findMap(name)||centered(atlasMatch(name))))throw Error('专题或当前版本无效');
  keys.add(key);
  return {key,active,revisions:items}
 }).sort((a,b)=>a.key.localeCompare(b.key))
}
export async function backupMaps(){
 const {rows}=await pool.query("select value from atlas_library_state where key like 'map28:%' order by key");
 return {format,version:1,topics:rows.map(row=>JSON.parse(row.value))}
}
export async function importMaps(body:unknown){
 const entries=decodeArchive(body);
 const client=await pool.connect();
 try{
  await client.query('begin');
  const summary=await mergeMaps(client,entries);
  await client.query('commit');
  return summary
 }catch(e){await client.query('rollback');throw e}finally{client.release()}
}
export async function mergeMaps(client:import('pg').PoolClient,entries:ReturnType<typeof decodeArchive>){
 let added=0,versions=0,conflicts=0;
 for(const {key,active,revisions} of entries){
   const ins=await client.query('insert into atlas_library_state(key,value) values($1,$2) on conflict(key) do nothing',
    [key,JSON.stringify({active,revisions})]);
   if(ins.rowCount){added++;versions+=revisions.length;continue}
   const result=await client.query('select value from atlas_library_state where key=$1 for update',[key]);
   const state:Store=JSON.parse(result.rows[0].value);
   const seen=new Set(state.revisions.map(m=>m.revision));
   const fresh=revisions.filter(m=>{
    if(seen.has(m.revision))return false;
    seen.add(m.revision);return true
   });
   if(!fresh.length)continue;
   versions+=fresh.length;conflicts++;
   state.revisions.push(...fresh);
   await client.query('update atlas_library_state set value=$2 where key=$1',[key,JSON.stringify(state)])
  }
 return {topics:entries.length,added,versions,conflicts}
}

type StoredItem={key:string;value:string};
type Removed={id:string;topic:string;owner:string;removed:string;count:number;items:StoredItem[]};
const bin='removed-study:';
const original=(s:string)=>builtins.some(x=>norm(x.topic)===norm(s));
async function changeStudies<T>(action:(db:import('pg').PoolClient)=>Promise<T>){
 const db=await pool.connect();
 try{
  await db.query('begin');
  // Include children created concurrently or reject the stale confirmation.
  await db.query('lock table atlas_library_state in share row exclusive mode');
  const result=await action(db);
  await db.query('commit');
  return result
 }catch(e){await db.query('rollback');throw e}
 finally{db.release()}
}
function current(item:StoredItem){
 const entry:Store=JSON.parse(item.value);
 return entry.active==null?undefined:entry.revisions[Number(entry.active)]
}
export function registerMaps(app:FastifyInstance){
 const base='/api/library/maps';
 app.get(base+'/backup',backupMaps);
 app.get(base+'/removed',async()=>{
  const {rows}=await pool.query("select value::jsonb-'items' as summary from atlas_library_state where key like 'removed-study:%' order by value::jsonb->>'removed' desc");
  return {items:rows.map(r=>r.summary)}
 });
 app.post(base+'/remove-study',async(req,reply)=>{
  const {topic,versions}=z.object({topic:title,versions:z.array(z.string().regex(/^[0-9a-f]{16}$/)).min(1)}).parse(req.body);
  const result=await changeStudies(async db=>{
   const {rows}=await db.query<StoredItem>("select key,value from atlas_library_state where key like 'map28:%'");
   const index=new Map(rows.map(x=>[x.key,x]));
   const maps=rows.map(current).filter((d):d is Sheet=>!!d);
   const root=maps.find(d=>norm(d.topic)===norm(topic));
   if(!root?.study||!root.model||original(root.topic))return;
   const group=studyTree(root,maps);
   if(group.some(d=>!d.model||!d.study||original(d.topic))||
      JSON.stringify(group.map(d=>d.revision).sort())!==JSON.stringify(versions.sort()))return;
   const items=group.map(d=>index.get(stateKey(d.topic))!);
   if(items.some(row=>!row||(JSON.parse(row.value) as Store).revisions.some(v=>!v.study)))return;
   const record:Removed={topic:root.topic,owner:root.study.owner,id:randomUUID(),removed:new Date().toISOString(),count:items.length,items};
   await db.query('insert into atlas_library_state(key,value) values($1,$2)',[bin+record.id,JSON.stringify(record)]);
   await db.query('delete from atlas_library_state where key=any($1::text[])',[items.map(x=>x.key)]);
   return {id:record.id,count:record.count}
  });
  return result||reply.code(409).send({message:'只能移除当前版本的个人深研。专题或下级已变化时，请重新打开再试。'})
 });
 app.post(base+'/recover-study',async(req,reply)=>{
  const {id}=z.object({id:z.uuid()}).parse(req.body);
  const result=await changeStudies(async db=>{
   const row=(await db.query('select value from atlas_library_state where key=$1',[bin+id])).rows[0];
   if(!row)return;
   const group:Removed=JSON.parse(row.value);
   const keys=group.items.map(i=>i.key);
   if((await db.query('select 1 from atlas_library_state where key=any($1::text[])',[keys])).rowCount)return;
   const trash=await db.query("select value from atlas_library_state where key like 'removed-study:%' and key<>$1",[bin+id]);
   if(trash.rows.some(r=>(JSON.parse(r.value) as Removed).items.some(i=>i.key===stateKey(group.owner)))&&
      !(await db.query('select 1 from atlas_library_state where key=$1',[stateKey(group.owner)])).rowCount)return;
   for(const item of group.items)await db.query('insert into atlas_library_state(key,value) values($1,$2)',[item.key,item.value]);
   await db.query('delete from atlas_library_state where key=$1',[bin+id]);
   return {topic:group.topic,count:group.count}
  });
  return result||reply.code(409).send({message:'请先恢复上级深研，并确认没有同名专题。现有版本不会被覆盖。'})
 });
 app.post(base+'/import',{bodyLimit:64*1024*1024},async(req,reply)=>{
  try{return await importMaps(req.body)}
  catch{return reply.code(422).send({message:'未导入任何版本。请使用本应用导出的完整图文迁移文件，或含生成历史的单专题 JSON。'})}
 });
 app.get(base,async()=>{const maps=await collection();return {maps,shelf:shelf(maps)}});
 // Bounded batches keep whole-library export independent of renderer memory.
 const directory=[...entriesByKey.values()];
 app.get(base+'/directory-export',async req=>{
  const {offset}=z.object({offset:z.coerce.number().int().min(0).max(directory.length)}).parse(req.query);
  const maps=await collection();
  const rows=directory.slice(offset,offset+48).map(p=>{
   const data=renderedPage(maps,p.term,p.key);
   if(!data)throw Error('未找到目录专题 '+p.key);
   return {node:p.key,label:p.title,...data,svg:vector(data.map)}
  });
  return {rows,next:offset+rows.length<directory.length?offset+rows.length:null}
 });
 app.get(base+'/export',async req=>{
  const {topic,node}=z.object({topic:z.string().min(1).max(240),node:z.string().regex(/^[as]\d+(\.\d+)*$/).max(70).optional()}).parse(req.query);
  const p=await presentation(topic,node);if(!p)throw Error('未找到专题');
  return {...p,svg:vector(p.map),history:await log(p.topic)}
 });
 app.post(base+'/history',async req=>{
  const {topic}=z.object({topic:title}).parse(req.body);
  return log(topic)
 });
 app.post(base+'/preview',async(req,reply)=>{
  try{const map=validateMap(req.body,true);return {map,depth:studyDepth(map)}}
  catch(e){return reply.code(422).send({message:e instanceof z.ZodError?'请按要求检查字段格式和长度（'+e.issues.slice(0,4).map(x=>x.path.join('.')+' '+x.code).join('、')+'）':(e as Error).message})}
 });
 app.post(base,async(req,reply)=>{
  let d:Sheet;
  try{d=validateMap(req.body,true)}
  catch(e){return reply.code(422).send({message:e instanceof z.ZodError?'模型返回的图文不完整或格式不符。请重试或更换模型，原图未变。':(e as Error).message})}
  const depth=studyDepth(d);
  if(depth?.issue)return reply.code(422).send({message:'这份草稿还需展开。'+depth.issue});
  if(d.study&&z.object({createStudy:z.literal(true)}).safeParse(req.body).success){
   const parent=z.object({parentRevision:z.string().optional()}).parse(req.body).parentRevision;
   const added=await changeStudies(async db=>{
    if(parent){
     const owner=await db.query<StoredItem>('select key,value from atlas_library_state where key=$1',[stateKey(d.study!.owner)]);
     if(!owner.rows.length||current(owner.rows[0])?.revision!==parent)return
    }
    const records=await db.query<{key:string}>("select key from atlas_library_state where key like 'map28:%'");
    const taken=new Set(records.rows.map(x=>x.key));
    // Repeating a selection must leave the old, removed branch recoverable.
    const trash=await db.query("select jsonb_array_elements(value::jsonb->'items')->>'key' as key from atlas_library_state where key like 'removed-study:%'");
    for(const item of trash.rows)taken.add(item.key);
    const base=d.topic;
    for(let i=2;taken.has(stateKey(d.topic))||original(d.topic);i++){
     const suffix=' '+i;
     d.topic=base.slice(0,48-suffix.length).replace(/[\uD800-\uDBFF]$/,'')+suffix
    }
    d.revision=sha(JSON.stringify(d)).slice(0,16);
    d.created=new Date().toISOString();
    await db.query('insert into atlas_library_state(key,value) values($1,$2)',[stateKey(d.topic),JSON.stringify({active:'0',revisions:[d]})]);
    return {topic:d.topic,map:d}
   });
   return added||reply.code(409).send({message:'上级专题已经变化，请先恢复原版本后再保存。'})
  }
  d.revision=sha(JSON.stringify(d)).slice(0,16);
  d.created=new Date().toISOString();
  // Upsert holds the row lock and appends atomically. Older revisions remain recoverable.
  await pool.query(`insert into atlas_library_state(key,value) values($1,$2)
    on conflict(key) do update set value=jsonb_build_object('active','0','revisions',
    (excluded.value::jsonb->'revisions') || (atlas_library_state.value::jsonb->'revisions'))::text
    where (atlas_library_state.value::jsonb->'revisions'->0->>'revision') is distinct from $3
    or (atlas_library_state.value::jsonb->>'active') is distinct from '0'`,[stateKey(d.topic),JSON.stringify({active:'0',revisions:[d]}),d.revision]);
  return {topic:d.topic}
 });
 app.post(base+'/restore',async(req,reply)=>{
  const {topic,revision}=z.object({topic:title,revision:z.string().max(16)}).parse(req.body);
  const state=await log(topic);
  const i=state.revisions.findIndex(s=>s.revision===revision);
  if(i<0&&!(revision===''&&(findMap(topic)||centered(atlasMatch(topic)))))return reply.code(400).send({message:'未找到该版本'});
  const selected=i<0?null:String(i);
  const r=await pool.query(`update atlas_library_state set value=jsonb_set(value::jsonb,'{active}',$2::jsonb)::text where key=$1
   and ($3='' or value::jsonb->'revisions'->$4::int->>'revision'=$3)`,[stateKey(topic),JSON.stringify(selected),revision,i]);
  if(!r.rowCount)return reply.code(409).send({message:'版本已变化，请重新打开专题'});
  return {topic}
 })
}
