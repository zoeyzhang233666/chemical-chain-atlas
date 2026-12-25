import {promises as fs,createReadStream,createWriteStream} from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {Readable,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {createGzip,createGunzip} from 'node:zlib';
import type {PoolClient} from 'pg';
import {z} from 'zod';
import {pool} from '../db/pool.js';
import {tenant} from './anchors.js';
import {serial,bookRoot,unpack,insertEdition} from './books.js';
import {core,extra,checksum,restoreTables,type Progress} from './transfer-tables.js';
import {info,rows,header,footer,readTables,readDump,makeDump} from './project-dump.js';

const magic=Buffer.from('CHEMATLAS-PACK-1\n');
const id=z.string().regex(/^[a-f0-9]{64}$/);
const booksSchema=z.array(z.object({
 id,original:z.string().min(1).max(350),bytes:z.number().int().positive().max(512*1024*1024),
 added:z.iso.datetime(),layout:z.string().regex(/^[0-9a-f]{32}$/)
})).max(50000);
const layoutSql="select md5(string_agg(md5(body),'' order by seq)) as layout from atlas_chapters where book=";
const corrupted='迁移包损坏或不完整，请重新复制。';
const check=(v:unknown)=>{if(!v)throw Error(corrupted)};
export type Transfer={action:'save'|'load';format:'pack'|'dump';file:string;project?:string};
type File=Awaited<ReturnType<typeof fs.open>>;
async function readExact(input:File,n:number){
 const buffer=Buffer.alloc(n);
 for(let i=0;i<n;){
  const {bytesRead}=await input.read(buffer,i,n-i,null);
  check(bytesRead>0);i+=bytesRead
 }
 return buffer
}
function hashing(hash:ReturnType<typeof checksum>){
 return new Transform({transform(data,enc,next){hash.update(data);next(null,data)}})
}
async function* tableBytes(db:PoolClient,project:string,notify:Progress,signal:AbortSignal){
 const meta=info(project);
 const all=[...core,...extra];
 for(const [i,t] of all.entries()){
  signal.throwIfAborted();
  notify(36+Math.floor(i*62/all.length),'导出'+t.label);
  yield Buffer.from(header(t.name,t.columns)+'\n');
  const stream=rows(db,t,project),hash=checksum();
  let count=0;
  for await(const chunk of stream as AsyncIterable<Buffer>){
   signal.throwIfAborted();
   hash.update(chunk);
   for(let ix=chunk.indexOf(10);ix!==-1;ix=chunk.indexOf(10,ix+1))count++;
   yield chunk
  }
  meta.hashes[t.name]=hash.digest('hex');meta.records[t.name]=count;
  yield Buffer.from('\\.\n')
 }
 yield footer(meta);
 return meta.records
}

async function makePack(db:PoolClient,project:string,file:string,notify:Progress,signal:AbortSignal){
 const listed=await db.query(`select id,original,bytes::float8,added,(${layoutSql}b.id) from atlas_books b order by id`);
 const books=booksSchema.parse(JSON.parse(JSON.stringify(listed.rows)));
 const index=Buffer.from(JSON.stringify(books));
 if(index.length>32*1024*1024)throw Error('原书清单超过 32 MB');
 const size=Buffer.alloc(4);size.writeUInt32BE(index.length);
 const digest=checksum();
 const counts:Record<string,number>={};
 async function* content(){
  yield magic;yield size;yield index;
  for(const [i,b] of books.entries()){
   signal.throwIfAborted();
   notify(2+Math.floor(34*i/books.length),'写入 EPUB · '+(i+1)+' / '+books.length);
   const hash=checksum();let n=0;
   const file=path.join(bookRoot(),b.id,'original.epub');
   if(!(await fs.lstat(file)).isFile())throw Error('原书文件无效，请补齐后导出。');
   for await(const block of createReadStream(file,{signal,highWaterMark:1024*1024})){
    hash.update(block);n+=block.length;yield block
   }
   if(n!==b.bytes||hash.digest('hex')!==b.id)throw Error('原书文件校验失败：'+b.original)
  }
  const gzip=createGzip({level:2});
  const writing=pipeline(async function*(){
   const iter=tableBytes(db,project,notify,signal);
   for(;;){
    const part=await iter.next();
    if(part.done){Object.assign(counts,part.value);return}
    yield part.value
   }
  },gzip,{signal});
  void writing.catch(()=>{});
  yield* gzip;
  await writing
 }
 await pipeline(content(),hashing(digest),createWriteStream(file,{flags:'wx',mode:0o600}),{signal});
 await fs.appendFile(file,digest.digest());
 return {...counts,books:books.length}
}

type Staged={src:string;target:string;backup?:string;moved?:boolean};
async function loadPack(db:PoolClient,file:string,stage:string,pending:Staged[],notify:Progress,signal:AbortSignal){
 const input=await fs.open(file,'r');
 const digest=checksum();
 const read=async(n:number)=>{const b=await readExact(input,n);digest.update(b);return b};
 try{
  const {size}=await input.stat();
  check((await read(magic.length)).equals(magic));
  const n=(await read(4)).readUInt32BE();
  check(n>0&&n<=32*1024*1024);
  const books=booksSchema.parse(JSON.parse((await read(n)).toString()));
  const start=magic.length+4+n+books.reduce((s,b)=>s+b.bytes,0);
  check(start+32<size&&new Set(books.map(b=>b.id)).size===books.length);
  let reused=0;
  for(const [i,b] of books.entries()){
   signal.throwIfAborted();
   notify(2+Math.floor(38*i/books.length),'恢复原书与索引 · '+(i+1)+' / '+books.length);
   const src=path.join(stage,b.id),target=path.join(bookRoot(),b.id);
   const exists=!!(await db.query('select id from atlas_books where id=$1',[b.id])).rowCount;
   let reuse=exists;
   if(exists){
    const local=checksum();
    try{
     for await(const block of createReadStream(path.join(target,'original.epub'),{signal}))local.update(block);
     reuse=local.digest('hex')===b.id
    }catch{signal.throwIfAborted();reuse=false}
   }
   const hash=checksum();
   const original=path.join(src,'original.epub');
   async function* blocks(){
    for(let left=b.bytes;left>0;){
     signal.throwIfAborted();
     const block=await read(Math.min(1024*1024,left));left-=block.length;hash.update(block);yield block
    }
   }
   if(!reuse){
    await fs.mkdir(src,{mode:0o700});
    await pipeline(blocks(),createWriteStream(original,{flags:'wx',mode:0o600}),{signal})
   }else{for await(const _ of blocks()){ /* validate even a duplicate */ }reused++}
   check(hash.digest('hex')===b.id);
   if(!reuse){
    const data=await unpack(original,src);
    signal.throwIfAborted();
    if(!exists)await insertEdition(db,b.id,b.original,b.bytes,data,b.added);
    pending.push({src,target})
   }
   const layout=(await db.query(layoutSql+'$1',[b.id])).rows[0]?.layout;
   if(layout!==b.layout)throw Error('原书正文与定位版本不一致，已停止导入。请使用相同或兼容的应用版本。')
  }
  const gz=createGunzip();
  const pumping=pipeline(input.createReadStream({start,end:size-33,autoClose:false}),hashing(digest),gz,{signal});
  void pumping.catch(()=>{});
  let result;
  try{result=await readTables(db,gz,true,notify,signal);await pumping}finally{gz.destroy()}
  const stamp=Buffer.alloc(32);
  check((await input.read(stamp,0,32,size-32)).bytesRead===32&&digest.digest().equals(stamp));
  return {...result,books:books.length,reused}
 }finally{await input.close()}
}

async function transfer(request:Transfer,progress:Progress,signal:AbortSignal){
 const {file,action,project,format}=request;
 const full=format==='pack';
 if(!path.isAbsolute(file)||!file.toLowerCase().endsWith(full?'.sagpack':'.dump'))throw Error('文件类型不正确');
 const load=action==='load';
 const db=await pool.connect();
 const pending:Staged[]=[];
 let stage='',finished=false,releaseError=false;
 const stop=()=>{void pool.query('select pg_cancel_backend($1)',[(db as any).processID]).catch(()=>{})};
 signal.addEventListener('abort',stop,{once:true});
 try{
  signal.throwIfAborted();
  progress(1,'检查项目与迁移文件');
  await db.query(load?'begin':'begin isolation level repeatable read read only');
  await db.query("set local timezone to 'UTC'; set local datestyle='ISO, MDY'");
  if(!load){
   const key=z.guid().parse(project);
   const projectRow=(await db.query('select name from sources where id=$1 and tenant_id=$2 and archived_at is null',[key,tenant])).rows[0];
   if(!projectRow)throw Error('请先选择未归档项目。');
   stage=await fs.mkdtemp(path.join(path.dirname(file),'.atlas-out-'));
   const filename=path.join(stage,'project');
   const counts=await (full?makePack:makeDump)(db,key,filename,progress,signal);
   signal.throwIfAborted();
   await fs.chmod(filename,0o600);
   const bytes=(await fs.stat(filename)).size;
   await db.query('commit');
   await fs.rename(filename,file);
   finished=true;
   return {id:key,name:projectRow.name,counts,file,bytes}
  }
  if(!(await fs.lstat(file)).isFile())throw Error('请选择本机的普通文件。');
  if(full){
   await fs.mkdir(bookRoot(),{recursive:true,mode:0o700});
   stage=await fs.mkdtemp(path.join(bookRoot(),'.atlas-in-'))
  }
  const input=full?await loadPack(db,file,stage,pending,progress,signal):await readDump(db,file,progress,signal);
  signal.throwIfAborted();
  progress(60,'检查项目范围与证据关联');
  const result=await restoreTables(db,full,input.counts,input.fingerprint,progress,signal);
  signal.throwIfAborted();
  progress(98,'完成原书与项目入库');
  for(const item of pending){
   const exists=await fs.lstat(item.target).catch(e=>{if(e.code==='ENOENT')return;throw e});
   if(exists){
    const backup=item.target+'.recovery-'+randomUUID();
    await fs.rename(item.target,backup);item.backup=backup
   }
   await fs.rename(item.src,item.target);item.moved=true
  }
  signal.throwIfAborted();
  signal.removeEventListener('abort',stop);
  await db.query('commit');finished=true;
  return {...result,books:'books' in input?input.books:0,reused:'reused' in input?input.reused:0}
 }catch(err){
  releaseError=true;
  if(load)await db.query('rollback').catch(()=>{});
  const e=err as NodeJS.ErrnoException;
  if(signal.aborted||e.code==='57014')throw Error('已取消迁移。');
  if(['53100','ENOSPC','EFBIG'].includes(e.code||''))throw Error('磁盘空间不足或文件超过磁盘限制。请选择有足够空间的磁盘。');
  if(e.code==='ENOENT')throw Error('缺少迁移文件、原书或内置数据库工具。请检查文件是否完整。');
  if(e.code==='42501')throw Error('当前数据库账号没有临时导出数据库的创建权限。');
  if(e.code==='EACCES'||e.code==='EPERM')throw Error('无法访问该位置，请选择其他目录。');
  if(err instanceof z.ZodError||err instanceof SyntaxError)throw Error('迁移清单或图文内容不符合当前格式。');
  if(e.code)throw Error('迁移未完成（'+e.code+'），请检查文件和可用磁盘空间。');
  throw err
 }finally{
  signal.removeEventListener('abort',stop);
  db.release(releaseError);
  if(!finished)for(const item of pending.reverse()){
   if(item.moved)await fs.rename(item.target,item.src).catch(()=>{});
   if(item.backup)await fs.rename(item.backup,item.target).catch(()=>{})
  }
  if(stage)await fs.rm(stage,{recursive:true,force:true}).catch(()=>{})
 }
}
export function transferProject(job:Transfer,progress:Progress,signal:AbortSignal){
 return serial(()=>transfer(job,progress,signal))
}
