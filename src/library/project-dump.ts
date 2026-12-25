import pg,{type PoolClient} from 'pg';
import copy from 'pg-copy-streams';
import {randomUUID} from 'node:crypto';
import {spawn} from 'node:child_process';
import {pipeline} from 'node:stream/promises';
import {Readable,PassThrough} from 'node:stream';
import path from 'node:path';
import {promises as fs} from 'node:fs';
import {config} from '../config/env.js';
import {core,bundleTables,initialize,type Table,type Counts,type Progress,checksum} from './transfer-tables.js';

// Native Postgres custom archive, independent of pgvector and App schema.
export const schema='sag_project';
const manifest='manifest';
const signature='chemical-chain-atlas/sag/1';
const metaColumns='format, project_id, records, hashes';
export function rows(db:PoolClient,t:Table,id:string){
 if(!/^[a-f0-9-]{36}$/.test(id))throw Error('项目编号无效');
 return db.query(copy.to(`copy (${t.sql.replaceAll('$1',`'${id}'::uuid`)}) to stdout`))
}
export const header=(name:string,columns:string)=>`COPY ${schema}.${name} (${columns}) FROM stdin;`;
export type Info={format:string;project_id:string;records:Counts;hashes:Record<string,string>};
export const info=(id:string):Info=>({format:signature,project_id:id,records:{},hashes:{}});
function binary(name:string,args:string[],signal:AbortSignal,address?:URL,input?:number,cwd?:string){
 const dir=process.env.SAG_PG_BIN;
 if(!dir)throw Error('请在桌面应用中使用 PostgreSQL 迁移功能。');
 const env:NodeJS.ProcessEnv={...process.env,PGCLIENTENCODING:'UTF8'};
 for(const key in env)if(/^PG(?!CLIENTENCODING)|^DATABASE_URL$|^SAG_DESKTOP_ACCESS_TOKEN$/.test(key))delete env[key];
 env.PGTZ='UTC';
 // Match the source session and prevent a concurrent scan from choosing
 // a different starting block for the typed staging table.
 env.PGOPTIONS='-c timezone=UTC -c DateStyle=ISO,MDY -c synchronize_seqscans=off';
 if(address){
  env.PGHOST=address.searchParams.get('host')||address.hostname;
  env.PGPORT=address.port;
  env.PGUSER=decodeURIComponent(address.username);
  env.PGPASSWORD=decodeURIComponent(address.password)
 }
 const child=spawn(path.join(dir,name+(process.platform==='win32'?'.exe':'')),args,{env,cwd,windowsHide:true,stdio:[input??'ignore','pipe','pipe'],signal});
 child.stderr!.resume();
 const done=new Promise<void>((ok,fail)=>{
  child.once('error',()=>fail(Error('无法启动内置 '+name)));
  child.once('close',code=>code===0?ok():fail(Error(name==='pg_dump'?'写入 PostgreSQL 文件失败，请检查目标磁盘空间。':'无法解读此 DUMP，请使用 App 导出的 PostgreSQL 16 项目文件。')))
 });
 void done.catch(()=>{});
 return {child,done}
}

export async function makeDump(db:PoolClient,project:string,file:string,progress:Progress,signal:AbortSignal){
 // A separate scratch database keeps application tables, credentials, other
 // projects, and extension objects out of the database supplied to pg_dump.
 const tmp='sag_move_'+randomUUID().replaceAll('-','');
 const url=new URL(config.DATABASE_URL);url.pathname='/'+tmp;
 const admin=new pg.Client({connectionString:config.DATABASE_URL});
 const stage=new pg.Client({connectionString:url.href});
 const meta=info(project);
 await admin.connect();
 try{
  await admin.query(`create database ${tmp} template template0 encoding 'UTF8'`);
  try{
   await stage.connect();
   await stage.query("set timezone='UTC'; set datestyle='ISO, MDY'; create schema sag_project");
   for(const [i,t] of core.entries()){
    signal.throwIfAborted();
    progress(4+Math.floor(i*80/core.length),'整理'+t.label);
    // Types originate from the app schema. Vectors use their lossless text form.
    const types=await db.query("select attname,format_type(atttypid,atttypmod) t from pg_attribute where attrelid=$1::regclass and attnum>0 and not attisdropped",[t.name]);
    const defs=t.fields.map(f=>{
     const typ=f.includes('embedding')?'text':types.rows.find(r=>r.attname===f.replaceAll('"',''))?.t;
     if(!/^(text|uuid|uuid\[\]|text\[\]|integer|bigint|boolean|numeric\(\d+,\d+\)|timestamp with time zone)$/.test(typ)&&typ!=='jsonb')throw Error('不支持的 SAG 字段 '+f);
     return f+' '+typ
    });
    await stage.query(`create table sag_project.${t.name}(${defs.join(',')})`);
    const out=stage.query(copy.from('copy sag_project.'+t.name+' from stdin'));
    const hash=checksum();
    await pipeline(rows(db,t,project),async function*(src:AsyncIterable<Buffer>){for await(const part of src){hash.update(part);yield part}},out,{signal});
    meta.records[t.name]=out.rowCount;meta.hashes[t.name]=hash.digest('hex')
   }
   await stage.query('create table sag_project.manifest(format text,project_id uuid,records jsonb,hashes jsonb)');
   await stage.query('insert into sag_project.manifest values ($1,$2,$3,$4)',[signature,project,meta.records,meta.hashes]);
   progress(86,'写入 PostgreSQL 自定义格式');
   const {done}=binary('pg_dump',['-Fc','-Z0','--no-owner','--no-acl','--no-password','-n',schema,'-f',path.basename(file),tmp],signal,url,undefined,path.dirname(file));
   await done;
   return meta.records
  }finally{
   await stage.end().catch(()=>{});
   await admin.query(`drop database ${tmp} with (force)`)
  }
 }finally{await admin.end()}
}

// Parse only text COPY blocks. No SQL, functions, ownership, \commands or
// restore connection from the input is ever passed to the app database.
async function* lines(input:Readable,signal:AbortSignal){
 let parts:Buffer[]=[];let length=0;
 for await(const chunk of input as AsyncIterable<Buffer>){
  signal.throwIfAborted();
  let start=0;
  while(start<chunk.length){
   const end=chunk.indexOf(10,start);
   const part=chunk.subarray(start,end<0?chunk.length:end);
   length+=part.length;
   if(length>128*1024*1024)throw Error('迁移文件的单条记录过长。');
   if(end<0){parts.push(part);break}
   const row=parts.length?Buffer.concat([...parts,part],length):part;
   yield row.at(-1)===13?row.subarray(0,-1):row;
   parts=[];length=0;start=end+1
  }
 }
 if(length)throw Error('迁移文件末尾不完整。')
}
const lf=Buffer.from('\n');
export async function readTables(db:PoolClient,input:Readable,full:boolean,progress:Progress,signal:AbortSignal){
 const tables=bundleTables(full);
 const data=lines(input,signal);
 const hashes=new Map<string,string>();
 const counts:Counts={};
 let meta:Info|undefined;
 await initialize(db,tables);
 try{
  for(;;){
   const line=await data.next();if(line.done)break;
   const s=line.value.toString();
   if(!s||s.startsWith('--')||s.startsWith('SET ')||s.startsWith('SELECT pg_catalog.set_config(')||s.startsWith('\\restrict ')||s.startsWith('\\unrestrict '))continue;
   if(s===header(manifest,metaColumns)&&!meta){
    const rec=await data.next();
    if(rec.done)throw Error('缺少项目清单');
    const [version,id,records,digests]=rec.value.toString().split('\t');
    if(version!==signature||(await data.next()).value?.toString()!=='\\.')throw Error('SAG 文件版本或项目清单不匹配');
    meta={format:version,project_id:id,records:JSON.parse(records),hashes:JSON.parse(digests)};
    continue
   }
   const t=tables.find(a=>s===header(a.name,a.columns));
   if(!t||hashes.has(t.name))throw Error('文件包含不支持的表或字段，请使用 App 导出的项目文件。');
   progress((full?40:8)+Math.floor((full?19:50)*hashes.size/tables.length),'读取'+t.label);
   const hash=checksum();
   const stream=db.query(copy.from(`copy incoming_${t.name} (${t.columns}) from stdin`));
   async function* records(){
    let buffers:Buffer[]=[];let bytes=0;
    while(true){
     const row=await data.next();
     if(row.done)throw Error('文件不完整，缺少表结束标记。');
     const b=row.value;
     if(b.length===2&&b[0]===92&&b[1]===46)break;
     buffers.push(b,lf);bytes+=b.length+1;
     if(bytes>256*1024){const batch=Buffer.concat(buffers,bytes);hash.update(batch);yield batch;buffers=[];bytes=0}
    }
    if(bytes){const batch=Buffer.concat(buffers,bytes);hash.update(batch);yield batch}
   }
   await pipeline(records(),stream,{signal});
   counts[t.name]=stream.rowCount;
   hashes.set(t.name,hash.digest('hex'))
  }
 }finally{await data.return(undefined)}
 const kind=full?'项目整包':'DUMP';
 if(!meta?.records||!meta.hashes)throw Error(kind+' 缺少项目清单，请重新导出并完整复制。');
 for(const t of tables){
  if(!hashes.has(t.name))throw Error(kind+' 缺少数据表 · '+t.label);
  if(meta.records[t.name]!==counts[t.name])throw Error(kind+' 记录数不一致 · '+t.label+' · 实际 '+counts[t.name]+' 条');
  if(meta.hashes[t.name]===hashes.get(t.name))continue;
  // A PostgreSQL custom archive contains typed rows. A re-dump can change
  // physical order or timestamp spelling. Check the same SHA-256 against
  // deterministic, UTC COPY bytes from the typed temporary table. Never
  // accept altered content merely because the number of rows matches.
  if(!full){
   const key=t.name==='atlas_chunk_vectors'?'chunk,engine,digest':t.fields[0];
   const canonical=checksum();
   const stream=db.query(copy.to(`copy (select ${t.columns} from incoming_${t.name} order by ${key}) to stdout`));
   for await(const part of stream as AsyncIterable<Buffer>){signal.throwIfAborted();canonical.update(part)}
   const hex=canonical.digest('hex');
   if(meta.hashes[t.name]===hex){hashes.set(t.name,hex);continue}
  }
  throw Error(kind+' 内容校验未通过 · '+t.label+'，请重新导出并完整复制。')
 }
 if((await db.query('select id from incoming_sources')).rows[0]?.id!==meta.project_id)throw Error('迁移文件的项目编号不匹配。');
 const fingerprint=checksum().update(tables.filter(t=>!['atlas_library_state','atlas_saved_chains','atlas_web_routes'].includes(t.name)).map(t=>hashes.get(t.name)).join('|')).digest('hex');
 return {counts,fingerprint}
}
export const footer=(m:Info)=>Buffer.from(`${header(manifest,metaColumns)}\n${signature}\t${m.project_id}\t${JSON.stringify(m.records)}\t${JSON.stringify(m.hashes)}\n\\.\n`);
export async function readDump(db:PoolClient,file:string,notify:Progress,signal:AbortSignal){
 // Open the selected path using Node's native Unicode file API. Restore
 // from stdin, including on Windows systems with a different code page.
 const source=await fs.open(file,'r');
 try{
  return await restoreFromFd(db,source.fd,notify,signal)
 }finally{await source.close()}
}
async function restoreFromFd(db:PoolClient,fd:number,notify:Progress,signal:AbortSignal){
 const {child,done}=binary('pg_restore',['--no-owner','--no-acl','--data-only','--schema='+schema,'--file=-'],signal,undefined,fd);
 // Bind immediately so a small archive cannot exit and drain stdout while
 // the temporary tables are still being prepared.
 const input=new PassThrough();
 const piping=pipeline(child.stdout!,input,{signal});
 void piping.catch(()=>{});
 try{
  const data=await readTables(db,input,false,notify,signal);
  await Promise.all([piping,done]);return data
 }catch(e){
  if(input.readableEnded&&!signal.aborted)await done;
  throw e
 }finally{input.destroy();if(child.exitCode===null)child.kill()}
}
