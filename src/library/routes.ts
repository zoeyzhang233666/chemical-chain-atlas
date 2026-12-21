import {chainBrief,balancedEvents,options} from './brief.js';
import {atlasMatch,entriesByKey} from './handbook.js';
import {registerMaps,presentation,collection} from './sheets.js';
import {vector,labelMatches,lookupName} from './presentation.js';
import {diagram} from './diagram.js';
import {external,brief,research} from './research.js';
import type {FastifyInstance} from 'fastify';
import {z} from 'zod';
import ref from './reference.json' with {type:'json'};
import chemicals from '../data/chain-chemicals.json' with {type:'json'};
import {pool} from '../db/pool.js';
import {active,tenant} from './anchors.js';
import {fold,sha} from './epub.js';
type Fact={web?:{title:string;url:string;date:string}[];inputs:string[];outputs:string[];role:string;process:string;note:string;refs:string[];joint?:string[];intermediate?:string[];auxiliary?:string[];grade?:string[];limits?:string[]};
const standards:Record<string,Fact>=ref.routes;
const aliases:Record<string,string[]>=ref.aliases;
const ambiguous:Record<string,string[]>=ref.ambiguous;
const references:Record<string,string[]>=ref.evidence;
const key=(x:string)=>fold(x).trim().replace(/\s+/gu,'');
export function canonical(query:string){
 const k=key(query);
 for(const [name,others] of Object.entries(aliases))if([name,...others].some(x=>key(x)===k))return name;
 if(names.has(query.trim()))return query.trim();
 const c=chemicals.filter(c=>[c.name,c.english,c.cas,...c.aliases||[]].some(x=>x&&key(x)===k&&(!/^[a-z]{1,3}$/i.test(x)||x===c.name)));
 return c.length===1?c[0].name:query.trim();
}
const join=` from events e join documents d on d.id=e.document_id join sources s on s.id=d.source_id
 join source_chunks c on c.id=e.chunk_id and c.document_id=d.id `;
const columns='e.id event,e.title,c.id chunk,d.title document,left(c.content,280) excerpt';
const roles=['生产','应用','助剂用途','溶剂用途'] as const;
const word=z.string().trim().min(1).max(160);
type RecordRow={id:string;feed:string;product:string;process:string;role:string;event:string;title:string;chunk:string;document:string;excerpt:string};
export function suggest(parts:string[][],title:string,focus:string){
 const raw=parts.filter(([n,t,r])=>/原料|反应物|投入物|原材料/.test(t+' '+r)&&!/非原料|不是|催化剂|溶剂|燃料|副产|联产|中间体|试剂/.test(t+' '+r));
 const products=parts.filter(([n,t,r])=>/目标产物|目的产物|最终产品|主产品|目标产品|合成产物|^产品$|^产物$/.test(r)||/^(目的产物|最终产品|主产品|目标产品)$/.test(t));
 if(products.length!==1||!raw.length||/并非|无法|不能|不宜|未能|联产|副产|分解为多/.test(title))return [];
 const product=canonical(products[0][0]);
 return raw.map(v=>canonical(v[0])).filter(n=>n!==product&&(n===focus||product===focus)).map(feed=>({feed,product}))
}

type Draft={inputs:string[];product:string;role:string;process:string};
export function infer(parts:string[][],title:string,focus:string):Draft[]{
 if(/并非|无法|不能|不宜|未能|联产|副产|替代|不是|不可|无须|不再|禁止|不得|不用于|未用于|未使用|不含/.test(title))return [];
 const select=(rx:RegExp)=>[...new Set(parts.filter(([,t,r])=>rx.test(r||t)).map(([name])=>name.trim().replace(/[。；;]$/,'')).filter(x=>x.length>=2&&x.length<=42&&!/[、；。]|本产品|本品|产品本身|^原料$/.test(x)).map(canonical))].sort();
 const materials=select(/^(起始原料|基本原料|投入原料|主要原料|原料|反应物|原料之一|反应原料|合成原料|生产原料|直接原料|上游原料|关键原料|主要原材料|起始原料之一|主要原料之一|合成原料之一)$/);
 const outputs=select(/^(目的产物|目标产物|目标产品|主要产物|主产物|最终产品|合成产物|产品|产物|主产品|下游产品|被生产的产品|被生产的主体产品)$/);
 const subjects=select(/^(被应用的主体产品|本事件主体产品|本事件的主体产品|主体产品|本条目的主体产品|本产品|产品主体|主题产品|主体|本事件主体|本事件的主体|该产品|产品)$/);
 const uses=select(/^(该产品的)?(主要|终端|下游|具体)?(应用领域|应用行业|应用方向|用途|产品用途|下游用途|下游应用|终端应用|应用对象)(之一)?$/);
 const process=select(/^(生产工艺|工艺路线|生产方法|合成工艺|合成方法|主要生产工艺|制备方法)$/);
 const out:Draft[]=[];
 const explicit=new Set<string>();
 if(outputs.length===1)for(const [n,,role] of parts){
  if(role&&role.length<=64&&['的原料','合成的原料','的主要原料','生产原料'].some(ending=>role===outputs[0]+ending)&&n.length>=2&&n.length<42&&!/[、；。]/.test(n))explicit.add(canonical(n))
 }
 for(const n of explicit)if(!materials.includes(n))materials.push(n);
 materials.sort();
 if(outputs.length===1&&materials.length&&materials.length<=6&&!materials.includes(outputs[0])&&[...materials,outputs[0]].includes(focus)&&!/或|分别|可选/.test(title)){
  out.push({inputs:materials,product:outputs[0],process:process.length===1?process[0]:'生产 · 工艺待核',role:'生产'})
 }
 if(subjects.length===1&&uses.length&&uses.length<=10)for(const product of uses){
  if(product!==subjects[0]&&(product===focus||subjects[0]===focus))out.push({inputs:subjects,product,process:'用途待核',role:'应用'})
 }
 return out
}
function labels(focus:string){
 const item=chemicals.find(x=>x.name===focus);
 return [...new Set([focus,...(Object.hasOwn(aliases,focus)?aliases[focus]:[]),...(item?.aliases||[]).filter(s=>s.length>3),item?.cas,item?.english].filter(Boolean))]
}
const names=new Set(Object.values(standards).flatMap(f=>[...f.inputs,...f.outputs,...f.joint||[],...f.grade||[],...f.auxiliary||[],...f.intermediate||[],f.process]));
async function candidates(focus:string,project?:string){
 const r=await pool.query(`with nearest as (
  select distinct e.id,e.title ${join}
  join event_entities em on em.event_id=e.id join entities nm on nm.id=em.entity_id
  where ${active} and e.deleted_at is null and nm.name=any($2::text[]) and length(nm.name)<=160 and ($3::uuid is null or s.id=$3)
  and (e.category~'生产|路线|原料|下游|合成|工艺|应用|用途|制备' or e.title~'制备|制得|生产|原料|合成|用于|应用|用途' or em.description~'原料|主体产品|应用领域|产物|主产品|目标产品')
  order by e.title,e.id limit 300)
  select ${columns},md5(c.content) digest,(select json_agg(json_build_array(en.name,en.type,coalesce(ee.description,'')) order by en.name,ee.entity_id) from event_entities ee join entities en on en.id=ee.entity_id where ee.event_id=e.id) parts
  ${join} join nearest r on r.id=e.id order by e.title,e.id`,[tenant,labels(focus),project||null]);
 return r.rows.map(x=>{
  const {parts,...row}=x;
  const proposals=infer(parts,x.title,focus);
  const hints=suggest(parts,x.title,focus);
  const hint=proposals[0]?{feed:proposals[0].inputs.join(' + '),product:proposals[0].product,role:proposals[0].role}:hints[0];
  return {...row,...hint,names:[...new Set(parts.map((p:string[])=>p[0]))],proposals}
 }).sort((a,b)=>Number(!!b.proposals.length)-Number(!!a.proposals.length))
}
const fromClaims=` from atlas_route_claims r join events e on e.id=r.event
 join documents d on d.id=e.document_id join sources s on s.id=d.source_id join source_chunks c on c.id=e.chunk_id and c.document_id=d.id
 where ${active} and e.deleted_at is null and r.status='accepted' and r.digest=md5(c.content) `;
function render(focus:string,rows:any[],gaps:string[],version:string){
 const titles=['上游原料与工艺','下游产品与应用','品级、联产与辅助角色','待核实的 SAG 线索'];
 const relevant=rows.filter(r=>!r.draft);
 const upstream=relevant.filter(r=>r.side===0),uses=relevant.filter(r=>r.side===1&&r.role==='应用');
 const direct=relevant.filter(r=>r.side===1&&r.inputs.includes(focus)&&r.role!=='应用');
 const intro=[
  upstream.length?'生产 '+focus+' 的参考路线包括'+[...new Set(upstream.map(r=>r.process))].join('、')+'。每条路线分别列出投入品。':'当前缺少已核实的上游生产路线。',
  direct.length?'以 '+focus+' 为投入品，可继续跟踪'+[...new Set(direct.flatMap(r=>r.outputs))].join('、')+'等产品。':'',
  uses.length?'沿图中的下游分支，可追踪到'+[...new Set(uses.flatMap(r=>r.outputs))].join('、')+'等用途。终端应用方未必直接采购 '+focus+'。':'',
  rows.some(r=>r.draft)?'虚线候选来自 SAG 事件角色，投料组合、工艺和应用方向仍需核实。':'',
  gaps.length?'待补证据　'+gaps.join('、'):''
 ].filter(Boolean);
 let wiki='# '+focus+'｜产业链\n\n版本 '+version+' · 局部覆盖 · 路线不代表市场占比。\n\n'+intro.join('\n\n')+'\n';
 for(const [i,r] of rows.entries()){
  if(!i||rows[i-1].side!==r.side)wiki+='\n## '+titles[r.side]+'\n';
  wiki+='\n- **'+r.id+'**　'+r.line+'\n  '+r.note+' '+(r.limits||[]).join('、')+'\n';
  if(r.auxiliary?.length)wiki+='  - 辅助投入　'+r.auxiliary.join('、')+'\n';
  if(r.intermediate?.length)wiki+='  - 中间环节　'+r.intermediate.join('、')+'\n';
  wiki+=r.sources.map((s:any)=>'  - '+s.document+' / '+s.title+' · eventId '+s.event+' · chunkId '+s.chunk+'\n').join('');
  wiki+=(r.web||[]).map((w:any)=>'  - ['+w.title.replace(/[\[\]]/g,'')+'](<'+w.url+'>) · '+w.date+'\n').join('');
  if(!r.web?.length&&!r.sources.length)wiki+='  - 参考路线，本机未核实\n'
 }
 return {wiki,intro}
}
async function graph(query:string,project?:string,withEvents=true){
 const focus=canonical(query),selected=new Map<string,{side:number,f:Fact,sources:any[]}>();
 const registry=new Map(Object.entries(standards));
 const linked=new Map<string,any[]>();
 const approved=(await pool.query(`select ${columns},r.id,r.feed,r.product,r.process,r.role ${fromClaims} and ($2::uuid is null or e.source_id=$2) order by r.id`,[tenant,project||null])).rows as RecordRow[];
 for(const r of approved){
  registry.set(r.id,{inputs:r.feed.split(' + '),outputs:[r.product],process:r.process,role:r.role,refs:[],note:'本机确认 · '+r.role});linked.set(r.id,[r])
 }
 for(const r of await external())registry.set(r.id,{inputs:r.inputs,outputs:[r.product],process:r.process,role:r.role,refs:[],note:r.note,web:r.web});
 const down=new Set([focus]);
 for(let depth=0;depth<3;depth++){
  const next:string[]=[];
  for(const [id,f] of registry){
   if(selected.has(id))continue;
   const upstream=[...f.outputs,...f.joint||[]].includes(focus);
   const outgoing=f.inputs.some(x=>down.has(x));
   const other=[...f.auxiliary||[],...f.intermediate||[],...f.grade||[],f.process].includes(focus);
   if((depth===0&&(upstream||other))||outgoing){
    const side=f.role==='品级'||other||/助剂|溶剂/.test(f.role)?2:upstream?0:1;
    selected.set(id,{side,f,sources:linked.get(id)||[]});
    if(side===1&&f.role==='生产')next.push(...f.outputs)
   }
  }
  for(const s of next)down.add(s)
 }
 const ids=[...new Set([...selected.values()].flatMap(x=>x.f.refs))];
 if(ids.length){
  const found=(await pool.query(`select ${columns},md5(c.content) digest ${join} where ${active} and e.deleted_at is null and md5(e.title)=any(array(select md5(t) from unnest($2::text[]) t)) and ($3::uuid is null or e.source_id=$3) order by e.id`,[tenant,ids.map(i=>references[i][0]),project||null])).rows;
  for(const x of selected.values())if(x.f.refs.length)x.sources=found.filter(y=>x.f.refs.some(k=>references[k][0]===y.title&&references[k][1]===y.digest))
 }
 const drafts=new Map<string,{side:number;f:Fact;sources:any[]}>();
 const events=withEvents?await candidates(focus,project):[];
 for(const r of events)for(const x of r.proposals as Draft[]){
  if([...selected.values()].some(v=>v.f.outputs.includes(x.product)&&x.inputs.every(s=>v.f.inputs.includes(s))))continue;
  const id='D'+sha(JSON.stringify(x)).slice(0,16);
  if(!drafts.has(id))drafts.set(id,{side:3,f:{inputs:x.inputs,outputs:[x.product],process:x.process,role:x.role,refs:[],note:'由同一事件的角色字段推导，需核实原文及路线边界。'},sources:[]});
  const {event,chunk,title,document,excerpt,digest}=r;
  drafts.get(id)!.sources.push({event,chunk,title,document,excerpt,digest})
 }
 const bySupport=[...drafts.entries()].sort((a,b)=>b[1].sources.length-a[1].sources.length||a[0].localeCompare(b[0]));
 for(const [id,row] of bySupport.slice(0,12))selected.set(id,row);
 const rows=[...selected.entries()].map(([id,{side,f,sources}])=>{
  const line=f.role==='品级'?f.inputs.join('、')+' 属于 '+f.outputs.join('、'):f.inputs.join(' + ')+' → '+f.process+' → '+f.outputs.join('、')+(f.joint?'（并产 '+f.joint.join('、')+'）':'');
  return {id,side,...f,line,sources,draft:side===3}
 }).sort((a,b)=>a.side-b.side);
 const gaps=['上游原料与工艺','直接下游','终端应用'].filter((_,i)=>!rows.some(r=>i===0?r.side===0:i===1?r.side===1&&r.inputs.includes(focus):r.side===1&&r.role==='应用'));
 const version=sha(JSON.stringify(['chain-v2',focus,rows])).slice(0,12);
 return {focus,rows,version,gaps,research:brief(focus,gaps),eventsConsidered:events.length,draftCount:drafts.size,...render(focus,rows,gaps,version)}
}

export function registerRoutes(app:FastifyInstance,books?:(q:string)=>Promise<{rows:any[]}>){
 const base='/api/library';research(app,canonical);registerMaps(app);
 app.post(base+'/chain',async req=>{
  const t=z.object({query:word,route:word.optional(),view:z.enum(['brief','paths','directory','evidence','wiki','full']).default('brief'),projectId:z.guid().optional(),...options}).parse(req.body);
  if(t.node){
   const place=entriesByKey.get(t.node);
   if(!place)return {status:'unknown_node'};
   t.query=place.term
  }
  t.query=lookupName(t.query);
  const a=Object.entries(ambiguous).find(([s])=>key(s)===key(t.query));
  if(a&&!t.node&&t.view!=='directory')return {status:'ambiguous',choices:a[1]};
  if(!t.route&&t.view!=='full'){
   const [maps,legacy,related]=await Promise.all([collection(),t.view==='brief'?graph(t.query,t.projectId,false):undefined,t.view==='evidence'?candidates(canonical(t.query),t.projectId):[]]);
   const match=atlasMatch(t.query,t.node,maps);
   const lacksMap=match.mode==='sector'||!match.sheet;
   const useFocus=lacksMap&&(t.view==='brief'||t.view==='wiki');
   const [context,events]=await Promise.all([
    books&&(t.view==='evidence'||useFocus)?books(match.mode==='product'?match.sheet!.topic:t.query):undefined,
    useFocus?candidates(canonical(t.query),t.projectId):related
   ]);
   return chainBrief(maps,t,legacy?.rows||[],events,context?.rows)
  }
  const g=await graph(t.query,t.projectId);
  if(t.route)return g.rows.find(x=>x.id===t.route)||{status:'unknown'};
  const featured=await presentation(t.query,t.node);
  const official=g.rows.filter(x=>!x.draft);
  if(featured){
   const {map,topic,source,version,wiki,inside}=featured;
   return {...g,topic,version,wiki,source,inside,svg:vector(map),map,rows:official}
  }
  const core=official.length&&official.length<g.rows.length?diagram(g.focus,official):undefined;
  return {...g,...diagram(g.focus,g.rows),core}
 });
 app.post(base+'/research',async req=>{
  const {query}=z.object({query:word}).parse(req.body);
  if(Object.keys(ambiguous).some(x=>key(x)===key(query)))return {status:'ambiguous',choices:ambiguous[Object.keys(ambiguous).find(x=>key(x)===key(query))!]};
  const g=await graph(query);return {focus:g.focus,gaps:g.gaps,task:g.research}
 });
 app.post(base+'/save',async req=>{
  const t=z.object({query:word}).parse(req.body);
  const g=await graph(t.query);
  if(!g.rows.length)throw Error('暂无可保存的路线');
  await pool.query(`insert into atlas_saved_chains(focus,version,data) values($1,$2,$3) on conflict(focus) do update set version=excluded.version,updated=now(),data=excluded.data where atlas_saved_chains.version<>excluded.version`,[g.focus,g.version,JSON.stringify({focus:g.focus,version:g.version,ids:g.rows.map(r=>r.id)})]);return {ok:true}
 });
 app.post(base+'/candidates',async req=>{
  const t=z.object({query:word,projectId:z.guid().optional()}).parse(req.body);
  const found=await candidates(canonical(t.query),t.projectId);
  return {rows:(req.body as {compact?:boolean}).compact?balancedEvents(found,t.query,6):found}
 });
 app.post(base+'/approve',async req=>{
  const x=z.object({feed:word,product:word,process:word,role:z.enum(roles),event:z.guid()}).parse(req.body);
  const a=x.feed.split(' + ').map(canonical).join(' + '),b=canonical(x.product);if(a.split(' + ').includes(b))throw Error('投入与去向重复');
  const id='U'+sha(JSON.stringify([x.event,a,b,x.process,x.role])).slice(0,20);
  const row=await pool.query(`insert into atlas_route_claims(id,event,feed,product,role,process,status,digest)
   select $3,e.id,$4,$5,$6,$7,'accepted',md5(c.content) ${join} where ${active} and e.id=$2 and e.deleted_at is null
   on conflict(id) do update set digest=excluded.digest,status='accepted'`,[tenant,x.event,id,a,b,x.role,x.process]);
  if(!row.rowCount)throw Error('事件已失效');
  return {ok:true}
 });
 app.post(base+'/withdraw',async req=>{
  const {id}=z.object({id:z.string().regex(/^U[a-f0-9]{20}$/)}).parse(req.body);
  await pool.query("update atlas_route_claims set status='withdrawn' where id=$1",[id]);return {ok:true}
 });
 app.get(base+'/catalog',async()=>({reference:ref,web:await external(),pending:await external(false),saved:(await pool.query('select * from atlas_saved_chains order by focus')).rows,confirmed:(await pool.query(`select r.* ${fromClaims} order by r.id`,[tenant])).rows}));
 app.get(base+'/topics',async()=>{
  const rows=(await pool.query(`select r.feed,r.product ${fromClaims}`,[tenant])).rows;
  const saved=(await pool.query('select focus from atlas_saved_chains')).rows;
  const names=new Set(['纯碱','甲醇',...saved.map(x=>x.focus),...(await external()).flatMap(r=>[...r.inputs,r.product]),...Object.values(standards).flatMap(x=>[...x.inputs,...x.outputs,...x.joint||[],...x.intermediate||[],...x.auxiliary||[],...x.grade||[],x.process]),...rows.flatMap(r=>[...r.feed.split(' + '),r.product])]);
  names.delete('品级分类');return {topics:[...names].sort()}
 })
}
