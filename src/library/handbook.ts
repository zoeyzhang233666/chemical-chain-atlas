import entries from './directory.json' with {type:'json'};
import sectors from './sector-terms.json' with {type:'json'};
import {findMap,head,identity,norm,lookupName,builtins,directory,labelMatches,type Sheet} from './presentation.js';

export type Place={key:string;title:string;term:string;role:string;family:string;main:string};
const catalog=new Map<string,Place>();
const index=new Map<string,Place[]>();
const children=new Map<string,Place[]>();
const sector=new Map<string,string>();
for(const [topic,terms] of Object.entries(sectors))for(const t of terms)sector.set(norm(t),topic);
export const entriesByKey=catalog;
const parent=(k:string)=>k.includes('.')?k.slice(0,k.lastIndexOf('.')):'';
function add(map:Map<string,Place[]>,k:string,p:Place){
 const list=map.get(k)||[];list.push(p);map.set(k,list)
}
for(const [key,title,term,role,family,main] of entries){
 const p={key,title,term:term||title,role,family,main};
 catalog.set(key,p);
 for(const n of new Set([norm(title),norm(p.term),norm(lookupName(p.term))]))add(index,n,p);
 add(children,parent(key),p)
}
export function locations(term:string){return index.get(norm(term))||index.get(norm(identity(term)))||[]}
export function hierarchy(p:Place){
 const lines=[p];let k=p.key;
 while((k=parent(k))){const a=catalog.get(k);if(a)lines.unshift(a)}
 return lines
}
const roles:Record<string,string>={feedstock:'原料',intermediate:'中间体',product:'产品',byproduct:'副产品',use:'应用',auxiliary:'助剂',grade:'牌号或品种',process:'加工工艺',formula:'化学式',ion:'离子',historical:'历史路线'};
export function traceLabel(p:Place){return roles[p.role]||(p.key[0]==='a'?'应用目录':'来源目录')}
export function contextOf(p:Place){
 const list=hierarchy(p),names=list.map(r=>r.title);
 const previous=list.at(-2);
 const peers=previous?children.get(previous.key)||[]:[];
 const group=children.get(p.key)||[];
 const alternatives=(group.length?group:peers).filter(r=>r!==p).slice(0,5);
 const buyer=p.key[0]==='a'?list[2]?.title||list[1]?.title:undefined;
 const caption=previous?'“'+p.title+'”收在“'+previous.title+'”下。':'这是'+p.title+'的总览。';
 const role=p.role?'该条目标为“'+traceLabel(p)+'”。':'';
 const questions:Record<string,string>={
 feedstock:'采购时要对照进料规格、杂质上限和装置适配性。',product:'找客户时，先区分生产该产品的企业与采购成品做进一步加工的企业。',byproduct:'副产物的供应随主装置负荷变化，还要看回收纯度和就近消纳能力。',auxiliary:'找客户要确认哪个配方或加工步骤需要这种助剂、谁负责选型、谁实际采购。',process:'研究这个环节，先把进入工序的原料和离开工序的产品分开，再核对辅助用料。',grade:'相同品名可能对应不同指标，先确认买方接受的等级与检验方法。',formula:'化学式相同的品种还需核对结构和名称。',intermediate:'先确认装置是否一体化。企业可能在厂内直接消耗中间体，未必对外采购。'};
 const explain=questions[p.role]||'';
 const related=alternatives.length?(group.length?'可以继续查看':'同一目录还能查到')+alternatives.slice(0,3).map(r=>r.title).join('、')+'。':'';
 const question=buyer&&buyer!==p.title?'沿“'+buyer+'”找订单时，先核对具体用料工序和外采单位。':'';
 return {names,explanation:caption+role+related+(explain||question),alternatives}
}
export function sectorOf(term:string,node?:Place){return sector.get(norm(term))||sector.get(norm(identity(term)))||node?.main||locations(term)[0]?.main}
export function atlasMatch(query:string,nodeKey?:string,items=builtins){
 const node=nodeKey?catalog.get(nodeKey):undefined;
 const term=lookupName(node?.term||query);
 const hits=locations(term);
 const direct=findMap(term,items);
 const branch=directory(items)(term);
 const prefer=sectorOf(term,node);
 const choice=branch.find(b=>b.sheet.topic===prefer)||branch.find(b=>b.sheet.topic===node?.family)||branch[0];
 const contextual=items.find(d=>d.topic===prefer);
 const sheet=direct||choice?.sheet||contextual;
 const mode:'product'|'branch'|'sector'|'none'=direct?'product':choice?'branch':sheet?'sector':'none';
 return {sheet,mode,node,term,hits,choice,branch}
}
export const relationName={product:'品种专题',branch:'图中分支',sector:'行业参照',none:'暂无专题'};

export function withContext(d:Sheet,p:Place|undefined,term:string){
 if(!p&&norm(term)===norm(d.topic))return d;
 const context=p?contextOf(p):undefined;
 const all=[...d.up.map(r=>[...r,d.topic]),...d.down.map(r=>[d.topic,...r])];
 const rel=all.filter(r=>r.some(v=>labelMatches(v,term)));
 const say=rel.length&&norm(term)!==norm(d.topic)?'在图里，可以沿“'+rel[0].map(head).join(' → ')+'”这一支理解它。':
 !rel.length&&!findMap(term,[d])?'本图解释'+d.topic+'的主要流向。目录归属本身不能证明“'+term+'”与图中每个品种都有直接的生产或采购关系。':'';
 const lead=(context?.explanation||'')+say;
 if(!lead)return d;
 return {...d,sections:[{title:'怎样看“'+(p?.title||term)+'”',body:lead},...d.sections]}
}

// Merge interleaved, deduplicated paths. Do not treat index hierarchy as chemistry.
export function selectedPaths(d:Sheet,term:string,mode:string,side:'both'|'up'|'down'='both'){
 const buckets=[new Map<string,string[][]>(),new Map<string,string[][]>()];
 const seen=new Set<string>();
 function put(which:0|1,path:string[]){
  if(path.length<2||which===0&&side==='down'||which===1&&side==='up')return;
  const k=norm(head(path[which===0?path.length-2:1]));
  const id=path.join('>');if(seen.has(id))return;seen.add(id);
  const group=buckets[which].get(k)||[];group.push(path);buckets[which].set(k,group)
 }
 for(const [which,paths] of [d.up,d.down].entries())for(const row of paths){
  const a=which===0?[...row,d.study?.focus||d.topic]:[d.study?.focus||d.topic,...row];
  if(mode==='branch'){
   const i=a.findIndex(v=>labelMatches(v,term));if(i<0)continue;
   put(0,a.slice(0,i+1));put(1,a.slice(i))
  }else put(which===0?0:1,a)
 }
 const interleave=(sets:string[][][])=>{
  const result:string[][]=[];
  for(let rank=0;sets.some(s=>s.length>rank);rank++)for(const group of sets)if(group[rank])result.push(group[rank]);
  return result
 };
 return interleave(buckets.map(b=>interleave([...b.values()])))
}

// The local star is the source/applications directory projected around a node.
// Its edges express inclusion, never stoichiometry or an inferred purchase.
export function nodeChart(p:Place,offset=0){
 const line=hierarchy(p),cross=locations(p.term);
 const anchor=(children.get(p.key)?.length||!parent(p.key)||cross.length>=3)?p:line.at(-2)!;
 const group=children.get(anchor.key)||[];
 const inputs:Place[][]=[],outputs:Place[][]=[];
 const addUnique=(list:Place[][],row:Place[])=>{
  if(row.length&&!list.some(v=>v.map(i=>i.title).join('>')===row.map(i=>i.title).join('>')))list.push(row)
 };
 if(anchor===p){
  for(const a of [p,...cross]){
   const side=hierarchy(a).slice(0,-1);
   if(a.key[0]==='s')addUnique(inputs,side.slice(-4));
   else if(a===p&&group.length)addUnique(inputs,side.slice(-3));
   else addUnique(outputs,[...side].reverse().slice(0,3))
  }
 }else addUnique(inputs,hierarchy(anchor).slice(0,-1).slice(-3));
 const peers=p===anchor?group:[p,...group.filter(r=>r!==p)];
 for(const a of peers)addUnique(outputs,[a]);
 const n=outputs.length;
 const right=outputs.slice(offset,offset+16);
 // Include a second level of actual listed terms when the immediate group is small.
 if(n<=6&&group.length)for(const row of right.slice()){
  const sub=children.get(row[0].key)||[];
  if(row.length===1&&sub.length&&right.length<14){
   const parts=sub.slice(0,Math.min(4,16-right.length)).map(x=>[row[0],x]);
   right.splice(right.indexOf(row),1,...parts)
  }
 }
 const names=new Map<string,Place>();
 const show=(q:Place)=>{
  const full=q.title.replace(/[~\r\n]/g,' ').trim();
  const letters=Array.from(full);let text=letters.length>17?letters.slice(0,16).join('')+'…':full;
  const seed=text;
  for(let j=2;names.has(text)&&names.get(text)?.key!==q.key;j++)text=seed+' ('+j+')';
  names.set(text,q);
  return text
 };
 const topic=show(anchor);
 const card:Sheet={
  topic,aliases:[],family:'目录关联',catalog:true,subtitle:'按收录层级与使用场景展开，虚线表示目录关系',
  up:inputs.slice(0,12).map(r=>r.map(show)),down:right.map(r=>r.map(show)),sections:[],sources:[],
  summary:contextOf(p).explanation
 };
 const focus=[...names.entries()].find(([n,v])=>v.key===p.key)?.[0];
 return {card,names,focus,total:n,inputs,outputs,anchor}
}
export function placeSummary(p:Place){
 const {inputs,outputs,anchor}=nodeChart(p);
 const trim=(path:Place[])=>path.map(v=>v.title);
 return {node:p.key,role:traceLabel(p),hub:anchor.title,parents:inputs.slice(0,2).map(trim),listed:outputs.slice(0,5).map(trim)}
}

// Re-centre exact occurrences. Never infer the product of two independent paths.
// References are to the owning topics, including a note on co-inputs.
export function crossSection(match:ReturnType<typeof atlasMatch>){
 if(match.mode!=='branch'||!match.choice)return undefined;
 const {term}=match;
 const sources=[match.choice,...match.branch.filter(x=>x!==match.choice)].map(r=>r.sheet);
 const groups=sources.map(m=>selectedPaths(m,term,'branch'));
 const keyed=new Map<string,{row:string[];up:boolean;via:string[]}>();
 for(let i=0;groups.some(a=>a[i]);i++)groups.forEach((g,n)=>{
  const row=g[i];if(!row)return;
  const up=labelMatches(row[row.length-1],term);
  const key=row.map(norm).join('\x1f');
  const existing=keyed.get(key);
  const owner=sources[n].topic;
  if(existing){if(!existing.via.includes(owner))existing.via.push(owner)}
  else keyed.set(key,{row,up,via:[owner]})
 });
 const paths=Array.from(keyed.values());
 const useful=paths.filter(({row,up})=>{
  const occurrence=head(row[up?row.length-1:0]);
  return !/[、＋]/.test(occurrence)||norm(occurrence)===norm(term)
 });
 const up=useful.filter(v=>v.up).map(v=>v.row.slice(0,-1));
 const down=useful.filter(v=>!v.up).map(v=>v.row.slice(1));
 const short=(names:string[])=>[...new Set(names)].slice(0,4).join('、');
 const summary=(up.length?'往上游追溯，'+term+'与'+short(up.map(r=>head(r.at(-1)!)))+'相连。':'')+
 (down.length?'往下游看，图中的去向包括'+short(down.map(r=>head(r.at(-1)!)))+'。':'')+
 (up.length&&down.length?'不同用途对品级和工艺的要求可能不同。':'目前只有一个方向有明确路径。');
 const card:Sheet={topic:term,family:'跨专题',up:up.slice(0,18),down:down.slice(0,24),sections:[],aliases:[],sources:[],
  summary,subtitle:'汇集各专题的相邻路径，未把共同投入拆成单独路线'};
 if(sources.length>1&&up.length+down.length>1){
  // Incorporate the author-written passages that actually discuss this branch.
  // Never connect two paths beyond the shared material, or inherit unrelated citations.
  const seen=new Set<string>();
  const names=[term,identity(term)].filter(t=>t.length>1);
  const mentions=(s:string)=>names.some(n=>norm(s).includes(norm(n)));
  const notes=sources.flatMap(m=>m.sections.filter(x=>mentions(x.body)).slice(0,1)
   .map(x=>({title:m.topic+' · '+x.title,body:x.body}))).filter(s=>{
     if(seen.has(s.body))return false;seen.add(s.body);return true
   }).slice(0,5);
  const selected=sources.flatMap(m=>m.references||[]).filter(r=>{
   if(!mentions([r.match,r.title,r.support].join(' ')))return false;
   const key=JSON.stringify(r.at)||r.url||r.event||r.title;
   if(seen.has(key))return false;seen.add(key);return true
  }).slice(0,10);
  card.sections=notes;
  card.references=selected;
  card.sources=['路径来自'+sources.map(s=>'《'+s.topic+'》').join('、')+'。图中只合并同名品种的方向，不能据此断定不同品级或工艺可以互换。'];
  if(sources.some(m=>m.model))card.sources.push('部分路径来自本机的 AI 专题，请对照原文核实。');
 }
 return {paths,card:up.length+down.length>1?card:undefined,sources}
}


// The same short reading is used in the desktop, export and MCP.
export function branchReading(match:ReturnType<typeof atlasMatch>,base:Sheet,cross=crossSection(match)){
 if(!cross?.card||cross.sources.length<2)return base;
 const {card,sources}=cross;
 const chapters=card.sections.length?card.sections:base.sections.slice(0,2);
 const section={title:'从哪条线继续查',body:sources.slice(0,6).map(m=>{
  const row=cross.paths.find(p=>p.via.includes(m.topic))?.row;
  return row?'《'+m.topic+'》可沿“'+row.map(head).join(' → ')+'”追踪。':''
 }).join('')};
 return {...card,sections:[...chapters,section],references:card.references||[]}
}
