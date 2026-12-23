import {studiesOf} from './study.js';
import {centered} from './focus.js';
import {z} from 'zod';
import {crossSection,placeSummary,atlasMatch,contextOf,selectedPaths,withContext,relationName,branchReading} from './handbook.js';
import {head,markdown,type Sheet} from './presentation.js';
import {sha} from './epub.js';

export const options={
 node:z.string().regex(/^[as]\d+(\.\d+)*$/).max(70).optional(),
 direction:z.enum(['both','up','down']).default('both'),
 limit:z.number().int().min(1).max(16).default(6),
 offset:z.number().int().min(0).max(50000).default(0),
 branch:z.string().trim().min(1).max(60).optional()
};
type T={query:string;node?:string;view:string;direction:'both'|'up'|'down';limit:number;offset:number;branch?:string};
type Event={event:string;title:string;document:string;excerpt:string;digest:string;proposals:{inputs:string[];product:string;role:string}[]};
type Fact={id:string;side:number;line:string;draft:boolean;sources:any[];web?:any[]};
const shorten=(s:string,n:number)=>s.length>n?s.slice(0,n-1)+'…':s;
export function digestOf(m:Sheet){return sha(JSON.stringify(m)).slice(0,12)}
export function balancedEvents(rows:Event[],term:string,limit:number){
 const bins=new Map<string,Event[]>(),seen=new Set<string>();
 const score=(e:Event)=>(e.title.includes(term)?5:0)+Number(e.proposals.length>0)*9+Number(/制备|生产|原料|用于|加工|应用|下游|合成|利用/.test(e.title))*3;
 for(const r of [...rows].sort((a,b)=>score(b)-score(a))){
  const key=r.title.replace(/\s+/gu,'');
  if(seen.has(key)||seen.has(r.digest)||score(r)<4)continue;
  const a=bins.get(r.document)||[];
  a.push(r);bins.set(r.document,a);seen.add(key);seen.add(r.digest)
 }
 const list:Event[]=[];
 for(let j=0;list.length<limit&&j<3;j++)for(const a of bins.values())if(a[j]&&list.length<limit)list.push(a[j]);
 return list
}
export function resolveSheet(maps:Sheet[],t:{query:string;node?:string}){
 const match=atlasMatch(t.query,t.node,maps);
 const local=centered(match,maps);
 if(local)return {match,sheet:local,topic:local.topic,term:match.term,version:digestOf(local),mode:match.mode,
  wiki:()=>markdown(local,maps),source:'editorial',focused:true};
 if(!match.sheet)return undefined;
 const {term,mode,sheet,node}=match;
 return {match,sheet,topic:sheet.topic,term,version:digestOf(sheet),mode,
  focused:false,wiki:()=>markdown(branchReading(match,withContext(sheet,node||(mode!=='product'?match.hits[0]:undefined),term)),maps),source:sheet.model?'ai':'editorial'}
}
export async function chainBrief(maps:Sheet[],t:T,facts:Fact[],events:Event[],hits:{book:string;seq:number;lo:number;hi:number;chapter:string;title:string;before:string;match:string;after:string}[]=[]){
 const books=hits.map(h=>({kind:'本机检索',title:shorten(h.title+' · '+h.chapter,72),book:h.book,seq:h.seq,lo:h.lo,hi:h.hi,
  excerpt:shorten(h.before.slice(-32)+h.match+h.after,110)}));
 const result=resolveSheet(maps,t);
 const selected=balancedEvents(events,t.query,Math.min(8,t.offset+t.limit));
 // Descriptions provide roles. A shared event alone cannot assert direction.
 // Include an event reference only if the actual passage corroborates its terms.
 const local=selected.flatMap(e=>e.proposals.flatMap(p=>{
  if(!p.inputs.includes(t.query)&&p.product!==t.query)return [];
  if(t.direction==='up'&&p.product!==t.query||t.direction==='down'&&p.product===t.query)return [];
  const text=e.excerpt.split(/[。！？；\n]/u).find(s=>
   s.includes(p.product)&&p.inputs.every(n=>s.includes(n)&&n!==p.product)&&
   !/不宜|不可|不含|不能|未能|未使用|替代|禁止|并非|副产|联产/.test(s)&&
   (p.role==='生产'?/制得|制备|合成|生产|原料/.test(s):/用于|应用于|用途/.test(s)));
  if(!text)return [];
  const line=p.inputs.join('＋')+(p.role==='生产'?' → ':' 用于 ')+p.product;
  if(line.length>96||t.branch&&!line.includes(t.branch))return [];
  return [{event:e.event,relation:line,basis:'事件角色与切片，未独立核实'}]
 })).slice(0,1);
 if(!result){
  const rows=facts.filter(r=>!r.draft);
  if(t.view==='evidence'){
   const refs=[...books,...balancedEvents(events,t.query,12).map(e=>({kind:'同词事件',event:e.event,title:shorten(e.title,82),document:shorten(e.document,54)}))];
   return {focus:t.query,coverage:'未收录专题',evidence:refs.slice(t.offset,t.offset+t.limit),next:t.offset+t.limit<refs.length?t.offset+t.limit:null}
  }
  return {focus:t.query,coverage:'未收录专题',routes:rows.slice(0,2).map(r=>[r.id,shorten(r.line,90)]),book:books[0],local:local[0],
    related:selected.slice(0,2).map(e=>[shorten(e.title,64),e.event]),note:'仅列相关事件与已有记录，未从共现推断上下游。'}
 }
 const {match,sheet,term,topic,source,version,mode}=result;
 const node=match.node||(mode==='sector'?match.hits[0]:undefined);
 const focused=result.focused;
 const studies=studiesOf(topic,maps);
 const base={focus:sheet.study?.focus||(mode==='product'?topic:term),topic,source,version,
  ...(sheet.study?{parent:sheet.study.owner}:{}),
  ...(studies.length?{studies:studies.slice(0,3).map(s=>s.topic),studyCount:studies.length}:{}),
  coverage:focused?(sheet.catalog?'用料与场景':sheet.typical?'同类工艺':sheet.up.length&&sheet.down.length?'品种上下游':'品种分支'):relationName[mode],node:node?.key,inside:!focused&&mode!=='product'};
 if(t.view==='wiki'){
  const variants=crossSection(match);
  return {...base,book:books[0],local:local[0],context:variants?.card?.summary,seeAlso:variants?.sources.slice(0,8).map(m=>m.topic),wiki:result.wiki()}
 }
 const next=(n:number)=>t.offset+t.limit<n?t.offset+t.limit:null;
 if(t.view==='directory'){
  const list=match.hits;
  return {...base,nearby:(node||list[0])?placeSummary(node||list[0]):undefined,note:"目录层级和应用场景不表示物料转化。",locations:list.slice(t.offset,t.offset+t.limit).map(p=>[p.key,contextOf(p).names.join(' / '),p.family]),next:next(list.length)}
 }
 const cross=crossSection(match);
 const combined=focused?undefined:cross?.paths.filter(x=>t.direction==='both'||(x.up?'up':'down')===t.direction);
 const all=combined||selectedPaths(sheet,term,focused?'product':mode,t.direction).map(row=>({
  row,via:cross?.paths.find(x=>x.row.join('>')===row.join('>'))?.via||[topic]}));
 const selectedRows=all.filter(x=>!t.branch||x.row.some(n=>head(n).includes(t.branch!)));
 const paths=selectedRows.map(x=>x.row);
 const scope=focused?(sheet.catalog?'仅为相关用料、品种和场景，不能推定化学转化。':sheet.typical?'同类产品的典型路径，具体品级需核对。':''):mode==='sector'?'仅为所属行业的代表路径，不能视为该词的直接投入产出。':mode==='branch'?'按查询词截取路径，via 对应各行的来源专题。':'';
 if(t.view==='evidence'){
  const sources=[sheet,...(focused?[]:cross?.sources||[]).filter(d=>d!==sheet)];
  const seen=new Set<string>();
  const citations=sources.flatMap(d=>(d.references||[]).flatMap(c=>{
   const key=c.url||c.event||JSON.stringify(c.at);
   if(seen.has(key))return [];
   seen.add(key);
   const item=c.at?{kind:c.asset?'原图':c.support?'原文佐证':'相关段落',fact:c.support,...c.at}:c.url?{kind:'专业资料',url:c.url}:{kind:'参考事件',event:c.event};
   const rank=c.support?.includes(t.branch||term)?4:c.title.includes(t.branch||term)?3:c.support?2:0;
   return [{rank,doc:{topic:d.topic,title:c.title,...item}}]
  })).sort((a,b)=>b.rank-a.rank).map(c=>c.doc);
  const ev=balancedEvents(events,term,16).map(e=>({kind:'同词事件',event:e.event,title:shorten(e.title,82),document:shorten(e.document,54)}));
  const refs=[] as unknown[];
  for(let i=0;i<Math.max(ev.length,citations.length,books.length);i++){
   if(mode==='product'&&citations[i])refs.push(citations[i]);
   if(books[i])refs.push(books[i]);
   if(mode!=='product'&&citations[i])refs.push(citations[i]);
   if(ev[i])refs.push(ev[i])
  }
  return {...base,scope,notice:'专题出处与同词事件，非逐边证明。用 sag_book_passage 或 sag_trace_source 查看原文。',evidence:refs.slice(t.offset,t.offset+t.limit),next:next(refs.length)}
 }
 const rows=facts.filter(x=>!x.draft).sort((a,b)=>Number(!!b.sources.length)-Number(!!a.sources.length));
 const brief=t.view==='brief';
 const out:any={...base,summary:brief?shorten(focused?sheet.summary:cross?.card?.summary||(mode==='sector'&&node?contextOf(node).explanation:sheet.summary),140):undefined,
  note:scope+(source==='ai'?'AI 图需复核。':'')+(sheet.catalog?'':'~ 后为补充条件。按流向阅读。'),paths:paths.slice(t.offset,t.offset+t.limit),next:next(paths.length),
  routes:brief?rows.slice(0,3).map(x=>[x.id,['上游','下游','其他角色'][x.side],shorten(x.line,68),x.sources.length,x.web?.length||0]):undefined,
  see:brief?'offset 续页，view=evidence 看证据，view=wiki 看解读。':undefined};
 if(sheet.relations?.length&&t.view==='paths'){
  const page=out.paths as string[][];
  out.relations=sheet.relations.filter(r=>page.some(row=>row.some((n,i)=>i>0&&head(row[i-1])===r.from&&head(n)===r.to))).slice(0,6)
 }
 if(cross)out.via=selectedRows.slice(t.offset,t.offset+t.limit).map(x=>x.via.slice(0,2).join('、'));
 if(node)out.location=contextOf(node).names.join(' / ');
 if(brief&&(mode==='sector'||focused)){
  out.book=books[0];out.local=local[0];
  out.related=selected.filter(e=>e.event!==local[0]?.event).slice(0,1).map(e=>[shorten(e.title,60),e.event]);
  if(!focused&&out.paths.length>2){out.paths=out.paths.slice(0,2);out.next=t.offset+2}
  if(!focused)out.note='paths 仅为行业示例。book 和 related 是查询词的出处，不代表整条路线已获证实。';
 }
 if(brief&&match.hits.length>1)out.contexts=match.hits.slice(0,3).map(p=>[p.key,p.family]);
 // Hard cap by serialized Unicode length. Advance only past rows actually delivered.
 const cap=brief?1350:3200;
 while(out.relations?.length&&JSON.stringify(out).length>cap)out.relations.pop();
 while(out.paths.length>1&&JSON.stringify(out).length>cap){
  out.paths.pop();out.via?.pop();out.next=t.offset+out.paths.length
 }
 if(JSON.stringify(out).length>cap){delete out.contexts;delete out.summary;delete out.location;delete out.routes}
 if(JSON.stringify(out).length>cap){delete out.related;delete out.see}
 if(JSON.stringify(out).length>cap){delete out.local;delete out.book}
 return out
}
