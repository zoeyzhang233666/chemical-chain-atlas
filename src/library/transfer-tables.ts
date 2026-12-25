import type {PoolClient} from 'pg';
import {createHash} from 'node:crypto';
import {decodeArchive,mergeMaps} from './sheets.js';
import {proposals} from './research.js';
import {tenant} from './anchors.js';

// Only these relations and columns travel. No credentials, conversations, settings,
// global search cache, generated tsvectors, or executable database objects.
const doc='document_id in (select id from documents where source_id=$1)';
const source='source_id=$1';
const event='event_id in (select id from events where source_id=$1)';
const chunk='chunk in (select id from source_chunks where source_id=$1)';
function table(name:string,columns:string,where:string,label:string){
 const fields=columns.split(' ');
 const select=fields.map(f=>f.includes('embedding')?`${f}::text as ${f}`:f).join(',');
 return {name,label,fields,columns:fields.join(', '),sql:`select ${select} from ${name} where ${where} order by ${fields[0]}${name==='atlas_chunk_vectors'?',engine,digest':''}`}
}
export const core=[
 table('sources','id tenant_id name description metadata created_at updated_at archived_at','id=$1','项目'),
 table('documents','id source_id external_id title content status parse_status error metadata created_at updated_at archived_at source_name source_type source_date source_author source_url',source,'文档'),
 table('document_sections','id document_id order_index render_group_index type heading content raw_content image_url metadata token_count created_at',doc,'章节'),
 table('source_chunks','id source_id document_id source_type external_source_id heading content raw_content rank "references" metadata embedding created_at updated_at',source,'切片'),
 table('entity_types','id source_id document_id scope type name description weight similarity_threshold value_constraints is_default is_active created_at updated_at',
  `(source_id=$1 or ${doc} or (source_id is null and document_id is null and id in (select entity_type_id from entities where source_id=$1)))`,'实体类型'),
 table('entities','id source_id entity_type_id type name normalized_name description value_type value_raw int_value numeric_value datetime_value bool_value enum_value value_unit value_confidence embedding metadata created_at updated_at',source,'实体'),
 table('events','id source_id document_id chunk_id source_type external_source_id parent_id level rank title summary content category keywords priority status start_time end_time "references" metadata title_embedding content_embedding deleted_at created_at updated_at',source,'事件'),
 table('event_entities','id event_id entity_id weight description embedding metadata created_at',event,'事件与实体关系'),
 table('atlas_vector_engines','engine model revision probe_embedding',`engine in (select engine from atlas_chunk_vectors where ${chunk})`,'语义索引版本'),
 table('atlas_chunk_vectors','chunk engine digest embedding updated',chunk,'语义索引')
];
export const extra=[
 table('atlas_book_docs','doc book kind updated','doc in (select id from documents where source_id=$1)','文档与原书'),
 table('atlas_anchors','chunk book seq lo hi method digest',chunk,'原文定位'),
 table('atlas_skipped','chunk',chunk,'人工排除'),
 table('atlas_route_claims','id event feed product role process status digest','event in (select id from events where source_id=$1)','事件证据'),
 table('atlas_web_routes','id focus inputs product process role note web status created updated','true','公开资料'),
 table('atlas_saved_chains','focus version data updated','true','已存路线'),
 table('atlas_library_state','key value',"key like 'map28:%'",'产业链图与 Wiki')
];
export type Table=typeof core[number];
export type Progress=(percent:number,message:string)=>void;
export const bundleTables=(full:boolean)=>full?[...core,...extra]:core;
export const checksum=()=>createHash('sha256');
export type Counts=Record<string,number>;
export async function initialize(db:PoolClient,tables:Table[]){
 for(const t of tables)await db.query(`create temporary table incoming_${t.name} on commit drop as ${t.sql.replaceAll('$1','NULL')} with no data`)
}
const links:Record<string,string>={
 source_id:'sources',document_id:'documents',doc:'documents',chunk_id:'source_chunks',chunk:'source_chunks',
 entity_type_id:'entity_types',event:'events',event_id:'events',parent_id:'events',entity_id:'entities'
};
export async function verify(db:PoolClient,tables:Table[],counts:Counts){
 const rows=await db.query("select id,name from incoming_sources where archived_at is null");
 if(counts.sources!==1||rows.rowCount!==1||!rows.rows[0].name?.trim())throw Error('请选择仅含一个有效项目的迁移文件');
 for(const t of tables){
  const from='incoming_'+t.name;
  await db.query(`create unique index on ${from}(${t.fields[0]}${t.name==='atlas_chunk_vectors'?',engine,digest':''})`);
  await db.query('analyze '+from);
  const invalid=t.fields.filter(f=>links[f]).map(f=>`(a.${f} is not null and not exists(select from incoming_${links[f]} b where b.id=a.${f}))`);
  if(t.name==='entity_types')invalid.push("(a.source_id is null and a.document_id is null and a.scope<>'global')");
  if(t.name==='atlas_chunk_vectors')invalid.push('not exists(select from incoming_atlas_vector_engines b where b.engine=a.engine and vector_dims(b.probe_embedding::vector)=vector_dims(a.embedding::vector))');
  if(t.name==='atlas_vector_engines')invalid.push('not exists(select from incoming_atlas_chunk_vectors b where b.engine=a.engine)');
  if(t.name==='atlas_anchors'||t.name==='atlas_book_docs')invalid.push('(a.book is not null and not exists(select from atlas_books b where b.id=a.book))');
  if(invalid.length&&(await db.query(`select from ${from} a where ${invalid.join(' or ')} limit 1`)).rowCount)
   throw Error(t.label+'关联不完整，未写入任何项目。')
 }
 return rows.rows[0] as {id:string;name:string}
}

async function applyLibrary(db:PoolClient,copy:boolean){
 const rows=(await db.query("select value from incoming_atlas_library_state order by key")).rows;
 const topics=rows.map(r=>JSON.parse(r.value));
 const archive={format:'chemical-chain-atlas/maps',version:1,topics};
 let entries=decodeArchive(archive);
 if(copy){
  const events=[...new Set(entries.flatMap(e=>e.revisions.flatMap(m=>m.references?.flatMap(r=>r.event?[r.event]:[])||[])))];
  if(events.length){
   const mapping=await db.query('select id,pg_temp.moved(id) new_id from incoming_events where id=any($1::uuid[])',[events]);
   const moved=new Map(mapping.rows.map(r=>[r.id,r.new_id]));
   for(const t of topics)for(const rev of t.revisions)for(const ref of rev.references||[])if(moved.has(ref.event))ref.event=moved.get(ref.event);
   entries=decodeArchive(archive)
  }
 }
 const merged=await mergeMaps(db,entries);
 for(const row of (await db.query('select * from incoming_atlas_web_routes')).rows)
  proposals.parse({query:row.focus,routes:[row]});
 for(const name of ['atlas_web_routes','atlas_saved_chains']){
  const columns=extra.find(t=>t.name===name)!.columns;
  await db.query(`insert into ${name}(${columns}) select ${columns} from incoming_${name} on conflict do nothing`)
 }
 return merged
}

export async function restoreTables(db:PoolClient,full:boolean,counts:Counts,fingerprint:string,notify:Progress,signal:AbortSignal){
 const tables=bundleTables(full);
 const project=await verify(db,tables,counts);
 const ledger='move37:'+fingerprint;
 await db.query("select pg_advisory_xact_lock(818327,37)");
 const prior=(await db.query('select s.id,s.name,s.archived_at from atlas_library_state l join sources s on s.id::text=l.value where l.key=$1 and s.tenant_id=$2',[ledger,tenant])).rows[0];
 const occupied=await db.query('select id from sources where id=$1 or (tenant_id=$2 and name=$3)',[project.id,tenant,project.name]);
 const copy=!!occupied.rows.find(x=>x.id===project.id)&&prior?.id!==project.id;
 // The same source UUID with a different snapshot is restored as a separate
 // project. Rewrite object IDs and foreign keys consistently, including arrays.
 const seed=prior?.id||(await db.query('select gen_random_uuid() id')).rows[0].id;
 if(![seed,project.id].every(v=>/^[0-9a-f-]{36}$/.test(v)))throw Error('项目标识无效');
 await db.query(`create or replace function pg_temp.moved(x uuid) returns uuid language sql immutable strict as
  'select ${copy?`case when x=''${project.id}'' then ''${seed}''::uuid else overlay(overlay(md5(''${seed}'' || x::text) placing ''4'' from 13) placing ''a'' from 17)::uuid end`:'x'}'`);
 const id=prior?.id||(await db.query('select pg_temp.moved($1) id',[project.id])).rows[0].id;
 let name=prior?.name||project.name;
 if(!prior&&occupied.rowCount){
  for(let n=1;;n++){
   name=project.name.slice(0,95).replace(/[\uD800-\uDBFF]$/,'')+'（迁入'+(n===1?'':' '+n)+'）';
   if(!(await db.query('select id from sources where tenant_id=$1 and name=$2',[tenant,name])).rowCount)break
  }
 }
 if(!prior){
  await db.query('insert into sources(id,tenant_id,name,description,metadata,created_at,updated_at) select $1,$2,$3,description,metadata,created_at,updated_at from incoming_sources',[id,tenant,name]);
  const sets=tables.filter(t=>!['sources','atlas_saved_chains','atlas_web_routes','atlas_library_state'].includes(t.name));
  const total=sets.reduce((s,t)=>s+counts[t.name],0);
  let done=0;
  for(const t of sets){
   signal.throwIfAborted();
   const from='incoming_'+t.name;
   notify(62+Math.floor(34*done/Math.max(total,1)),'写入'+t.label+' · '+counts[t.name].toLocaleString()+' 条');
   if(t.name==='atlas_vector_engines'){
    // Shared model revisions are immutable even when restoring another project.
    await db.query('insert into atlas_vector_engines select engine,model,revision,probe_embedding::vector from incoming_atlas_vector_engines on conflict do nothing');
    if((await db.query(`select 1 from incoming_atlas_vector_engines a join atlas_vector_engines b using(engine)
      where a.model<>b.model or a.revision<>b.revision or case when vector_dims(a.probe_embedding::vector)<>vector_dims(b.probe_embedding)
      then true else not ((a.probe_embedding::vector <=> b.probe_embedding)<0.0001) end limit 1`)).rowCount)
     throw Error('迁移文件的向量模型版本与本机冲突，原有数据已保留。');
    done+=counts[t.name];continue
   }
   const scope=t.name==='entity_types';
   if(scope){
    // Common type definitions are shared with existing projects.
    await db.query(`create temporary table moved_types on commit drop as
     select a.id,coalesce(b.id,pg_temp.moved(a.id)) new_id,b.id is not null reused
     from incoming_entity_types a left join entity_types b on a.source_id is null and a.document_id is null and
     b.source_id is null and b.document_id is null and a.scope=b.scope and a.type=b.type`);
    await db.query('create unique index on moved_types(id)')
   }
   const expr=t.fields.map(f=>{
    if(scope&&f==='id')return 'mt.new_id';
    if(f==='entity_type_id')return 'mt.new_id';
    if(f.includes('embedding'))return 'a.'+f+'::vector';
    if(copy&&f==='external_source_id')return "case when a.external_source_id=a.document_id::text then pg_temp.moved(a.document_id)::text else a.external_source_id end";
    if(copy&&f==='"references"')return 'array(select pg_temp.moved(v) from unnest(a."references") v)';
    if(copy&&f==='id'&&t.name==='atlas_route_claims')return "('U'||left(md5(a.id||pg_temp.moved(a.event)::text),20))";
    if(copy&&(links[f]||f==='id'))return 'pg_temp.moved(a.'+f+')';
    return 'a.'+f
   });
   const join=scope?' join moved_types mt on mt.id=a.id where not mt.reused':t.name==='entities'?' join moved_types mt on mt.id=a.entity_type_id':'';
   await db.query(`insert into ${t.name}(${t.columns}) select ${expr.join(',')} from ${from} a${join}`);
   done+=counts[t.name]
  }
  await db.query('insert into atlas_library_state(key,value) values($1,$2) on conflict(key) do update set value=excluded.value',[ledger,id])
 }
 notify(96,'核对产业链、深研专题和版本');
 const maps=full?await applyLibrary(db,copy):undefined;
 return {id,name,counts,maps,duplicate:!!prior,archived:!!prior?.archived_at,renamed:name!==project.name}
}
