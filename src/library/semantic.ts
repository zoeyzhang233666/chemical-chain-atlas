import {z} from 'zod';
import {setTimeout as delay} from 'node:timers/promises';
import {createHash} from 'node:crypto';
import {pool} from '../db/pool.js';
import {tenant} from './anchors.js';

// The legacy embedding column has no guaranteed model identity. Never mix its
// vectors with a user-selected model, even if both have 1024 dimensions.
const options=z.object({
 base:z.string().trim().min(1).max(512),
 model:z.string().trim().min(1).max(160).regex(/^[\w.:/@+-]+$/),
 revision:z.string().trim().min(1).max(64).regex(/^[\p{L}\p{N}._-]+$/u).default('v1'),
 key:z.string().max(4096).regex(/^[\x21-\x7E]*$/).default(''),
 mcp:z.boolean().default(false)
});
export function configOf(value:unknown){
 const c=options.parse(value);
 const url=new URL(c.base);
 const local=['localhost','127.0.0.1','[::1]'].includes(url.hostname);
 if(url.search||url.hash||url.username||url.password||!(url.protocol==='https:'||(local&&url.protocol==='http:')))
  throw Error('请使用 HTTPS 服务地址。本机 localhost 或 127.0.0.1 可使用 HTTP。');
 c.base=url.href.replace(/\/+$/,'').replace(/\/embeddings$/,'');
 const engine=createHash('sha256').update(JSON.stringify(['sag-chunk-v1',c.base,c.model,c.revision])).digest('hex');
 return {...c,engine,local}
}
type Model=ReturnType<typeof configOf>;
const current={model:null as Model|null};
const textSql="left(btrim(concat_ws(E'\\n',nullif(btrim(c.heading),''),c.content)),3000)";
const active=` from source_chunks c join sources s on s.id=c.source_id
 left join documents d on d.id=c.document_id
 left join atlas_chunk_vectors v on v.chunk=c.id and v.engine=$3 and v.digest=md5(${textSql})
 where s.tenant_id=$1 and s.id=$2 and s.archived_at is null and d.archived_at is null and btrim(c.content)<>''`;

type Task={id:string;includeLegacy:boolean;state:'running'|'paused'|'done'|'error';completed:number;target:number;initialReady:number;message:string;controller:AbortController};
let job:Task|undefined;
export const indexing=()=>job?.state==='running';
export function pauseVectors(){if(indexing())job?.controller.abort()}
function model(){
 if(!current.model)throw Error('请先在全局设置中配置向量模型。');
 return current.model
}
export function setModel(value:unknown){
 if(indexing())throw Error('请先暂停当前向量任务。');
 current.model=value?configOf(value):null;job=undefined;
 return current.model?{base:current.model.base,model:current.model.model,revision:current.model.revision,mcp:current.model.mcp,local:current.model.local}:null
}

async function generate(c:Model,texts:string[],signal:AbortSignal,task?:Task,retry=0):Promise<number[][]>{
 const stop=AbortSignal.any([signal,AbortSignal.timeout(75000)]);
 const response=await fetch(c.base+'/embeddings',{method:'POST',redirect:'error',signal:stop,
  headers:{'content-type':'application/json',...(c.key?{Authorization:'Bearer '+c.key}:{})},body:JSON.stringify({model:c.model,input:texts})})
  .catch(()=>{throw Error('无法连接向量服务，请检查服务是否已启动、地址和网络。')});
 if(task&&response.status===429&&retry<3){
  await response.body?.cancel();
  const seconds=Math.max(10*2**retry,Number(response.headers.get('retry-after'))||0);
  if(seconds>120)throw Error('服务达到配额限制，请稍后继续。');
  task.message='服务限流，等待 '+seconds+' 秒后重试（'+(retry+1)+'/3）。';
  await delay(seconds*1000,undefined,{signal});
  task.message='';return generate(c,texts,signal,task,retry+1)
 }
 if(!response.ok){await response.body?.cancel();throw Error('向量服务返回 HTTP '+response.status+'，请检查地址、模型名称、配额或密钥。')}
 const data=await response.json().catch(()=>null) as {data?:{index?:number;embedding?:number[]}[]}|null;
 if(!Array.isArray(data?.data)||data.data.length!==texts.length)throw Error('向量服务返回数量不匹配，请确认支持批量 /embeddings。');
 const ordered=data.data.map((r,i)=>({index:r?.index??i,vector:r?.embedding})).sort((a,b)=>a.index-b.index);
 return ordered.map(({index,vector},i)=>{
  if(index!==i||!Array.isArray(vector)||!vector.length||vector.length>8192||vector.length!==ordered[0].vector?.length||
     !vector.every(v=>Number.isFinite(v)&&Number.isFinite(Math.fround(v)))||!vector.some(v=>Math.fround(v)!==0))
    throw Error('向量结果无效，请使用返回相同维度浮点向量的模型（最多 8192 维）。');
  return vector
 })
}
// Include a public control sentence in the same batch. A provider may switch
// weights behind a model alias without changing the dimension or name.
const probe='同一原料经不同工艺可得到多种产品。';
const drift='模型输出与已保存的索引版本不一致，已停止。请核对服务或另填一个索引版本，历史数据已保留。';
async function compareProbe(c:Model,vector:number[],save:boolean){
 const value=JSON.stringify(vector);
 if(save)await pool.query(`insert into atlas_vector_engines(engine,model,revision,probe_embedding)
   values($1,$2,$3,$4::vector) on conflict do nothing`,[c.engine,c.model,c.revision,value]);
 const r=await pool.query(`select case when vector_dims(probe_embedding)<>vector_dims($2::vector) then false
   else (probe_embedding <=> $2::vector)<0.0001 end ok from atlas_vector_engines where engine=$1`,[c.engine,value]);
 if(!r.rows[0]?.ok)throw Error(drift)
}
async function counts(id:string,c:Model|null){
 const r=await pool.query(`select count(*)::int total,count(v.chunk)::int ready,count(c.embedding)::int legacy,
  count(*) filter(where c.embedding is null and v.chunk is null)::int missing,
  max(vector_dims(v.embedding)) dims ${active}`,[tenant,id,c?.engine??'']);
 return r.rows[0] as {total:number;ready:number;dims:number|null;legacy:number;missing:number}
}
async function build(c:Model,task:Task){
 const signal=task.controller.signal;
 try{
  let after='00000000-0000-0000-0000-000000000000';

  while(task.completed<task.target){
   signal.throwIfAborted();
   const {rows}=await pool.query(`select c.id,${textSql} body,md5(${textSql}) digest ${active}
     and c.id>$4 and v.chunk is null and ($6::boolean or c.embedding is null) order by c.id limit $5`,[tenant,task.id,c.engine,after,Math.min(256,task.target-task.completed),task.includeLegacy]);
   if(!rows.length)break;
   after=rows.at(-1)!.id;
   for(let i=0;i<rows.length;i+=8){
    signal.throwIfAborted();
    const batch=rows.slice(i,i+8);
    const items=[...new Set<string>(batch.map(r=>r.body))];
    const [control,...vectors]=await generate(c,[probe,...items],signal,task);signal.throwIfAborted();
    await compareProbe(c,control,true);signal.throwIfAborted();
    const payload=batch.map(r=>({chunk:r.id,digest:r.digest,vec:JSON.stringify(vectors[items.indexOf(r.body)])}));
    const written=await pool.query(`insert into atlas_chunk_vectors(chunk,engine,digest,embedding)
      select c.id,$2,x.digest,x.vec::vector from jsonb_to_recordset($1::jsonb) x(chunk uuid,digest text,vec text)
      join source_chunks c on c.id=x.chunk join sources s on s.id=c.source_id left join documents d on d.id=c.document_id
      where c.source_id=$3 and s.tenant_id=$4 and s.archived_at is null and d.archived_at is null and md5(${textSql})=x.digest
      on conflict do nothing`,
      [JSON.stringify(payload),c.engine,task.id,tenant]);
    task.completed+=written.rowCount||0
   }
  }
  task.state='done';task.message='已保存 '+task.completed+' 条新索引。可以在下方试搜原文。'
 }catch(e){
  task.state=signal.aborted?'paused':'error';
  task.message=signal.aborted?'已暂停，已完成的批次已保存。':(e instanceof Error&&!('code' in e)?e.message:'写入向量时出错。')+' 已保留完成批次。'
 }
}
const snapshot=()=>job?{id:job.id,includeLegacy:job.includeLegacy,state:job.state,completed:job.completed,target:job.target,initialReady:job.initialReady,message:job.message}:null;
let starting=false;
export async function vectorAction(action:string,data:any){
 if(action==='pause'){pauseVectors();return snapshot()}
 if(action==='progress')return snapshot();
 if(action==='configure')return setModel(data);
 if(action==='test'){
  const c=model();
  const [control]=await generate(c,[probe],new AbortController().signal);
  const saved=await pool.query('select 1 from atlas_vector_engines where engine=$1',[c.engine]);
  if(saved.rowCount)await compareProbe(c,control,false);
  return {dims:control.length}
 }
 const id=z.guid().parse(data.project);
 if(action==='status')return {job:snapshot(),counts:await counts(id,current.model)};
 if(action==='search')return semanticSearch(z.string().trim().min(1).max(200).parse(data.query),[id],8,false);
 if(action!=='start')throw Error('操作不可用');
 if(starting||indexing())throw Error('已有后台任务在运行，请先暂停。');
 starting=true;
 try{
  const c=model();
  const {ready,total,missing}=await counts(id,c);
  const includeLegacy=data.includeLegacy===true;
  const target=Math.min(includeLegacy?total-ready:missing,data.trial===true?32:Infinity,z.number().int().positive().parse(data.cap));
  if(!target)throw Error('当前项目没有需要补建的切片。');
  if(c!==current.model)throw Error('模型已变更，请重新开始。');
  job={id,includeLegacy,initialReady:ready,state:'running',completed:0,target,message:'',controller:new AbortController()};
  void build(c,job);
  return snapshot()
 }finally{starting=false}
}
export async function semanticSearch(query:string,projects:string[],limit:number,mcp:boolean){
 const c=model();
 if(mcp&&!c.mcp)throw Error('尚未在全局设置中允许 MCP 调用向量模型。');
 if(!projects.length)return [];
 const saved=(await pool.query(`select vector_dims(v.embedding) dims from atlas_chunk_vectors v
  join source_chunks c on v.chunk=c.id join sources s on c.source_id=s.id
  where v.engine=$1 and s.id=any($2::uuid[]) and s.tenant_id=$3 and s.archived_at is null limit 1`,[c.engine,projects,tenant])).rows[0];
 if(!saved)throw Error('该范围尚未建立当前模型的语义索引。');
 const [control,q]=await generate(c,[probe,query],new AbortController().signal);
 if(q.length!==saved.dims)throw Error(drift);
 await compareProbe(c,control,false);
 const {rows}=await pool.query(`select c.id "chunkId",d.id "documentId",s.id "projectId",s.name "projectName",
  coalesce(d.title,c.heading,'原文') title,c.heading,left(c.content,360) excerpt,
  1-(v.embedding <=> $1::vector) score from atlas_chunk_vectors v join source_chunks c on v.chunk=c.id
  join sources s on c.source_id=s.id left join documents d on c.document_id=d.id
  where v.engine=$2 and s.id=any($3::uuid[]) and s.tenant_id=$4 and s.archived_at is null and d.archived_at is null
  and v.digest=md5(${textSql}) and vector_dims(v.embedding)=$5
  order by v.embedding <=> $1::vector,c.id limit $6`,[JSON.stringify(q),c.engine,projects,tenant,q.length,limit]);
 return rows
}
