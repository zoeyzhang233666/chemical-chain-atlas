import {builtins,head,identity,norm,type Sheet} from './presentation.js';
import type {Study} from './shared-paths.js';
import {anchors} from './study.js';

const key=(v:string)=>norm(head(v));
const distinct=(values:string[])=>[...new Set(values.filter(Boolean))];
const keySet=(values:string[])=>new Set(values.map(key));
const neutral=/^(加工|处理|产品|企业|行业|精制|生产|市场|材料|终端|用户|应用|产品应用|终端应用|销售|其他|下游|上游|原料|成品|出厂|客户|买方|采购|加工企业|供应商|下游企业|终端用户|中间体|中间品|中间产品|质量检测|检验合格|主要用途|相关产品|相关企业|工业用途|用途|检测|运输|储存|仓储|成品油|合格品|成品入库|成品出厂)$/u;
const genericProcess=/^(加氢精制|加氢|脱水|精制|烘干|精馏|聚合|蒸馏|常压蒸馏|水解|氧化|加热|分离|混合|冷却|包装|提纯|过滤|干燥|合成|配制|调合|反应|分馏|提取|脱硫|压缩|结晶|中和|溶解|浓缩)$/u;
const usable=(v:string)=>!neutral.test(key(v))&&!genericProcess.test(key(v));

// Prefer a different product from each selected branch before general processes or the root.
export function researchTerms(s:Study){
 const selected=keySet(s.path),root=key(s.focus);
 const branches=(s.branches||[]).map(r=>r.map(head).filter(v=>selected.has(key(v))&&key(v)!==root));
 const terminals=branches.map(r=>[...r].reverse().find(usable)||'');
 const adjacent=(s.branches||[]).flatMap(r=>r.flatMap((v,i)=>selected.has(key(v))?[r[i+1],r[i-1]].filter(t=>t&&usable(t)):[]));
 const terms=distinct([...terminals,...s.path.filter(usable),...adjacent.slice(0,3),...s.path,s.focus]);
 return [...terms.filter(t=>key(t)!==root),s.focus]
}
export function matchedEdition(s:Study){
 const selected=keySet(s.path.filter(usable));
 return builtins.find(d=>{
  if(!d.study||key(d.study.owner)!==key(s.owner)||key(d.study.focus)!==key(s.focus)||!selected.size)return false;
  const known=keySet(d.study.path.concat(s.focus));
  return [...selected].every(v=>known.has(v))&&d.study.path.some(v=>selected.has(key(v)))
 })
}

// This index contains public editorial routes only. Private maps, book references and
// project events are never included here. Do not splice paths on an incidental same-name process.
export function studyPlan(s:Study){
 const terms=researchTerms(s);
 const selected=keySet([...s.path,...terms.filter(usable).slice(0,2)]);
 const original=new Set((s.branches?.length?s.branches:[s.path]).map(row=>row.map(key).join('/')));
 const edition=matchedEdition(s);
 const routes:{topic:string;path:string[];score:number;hits:string[]}[]=[];
 const sources=new Set<Sheet>();
 for(const d of builtins){
  if(d.study&&d!==edition)continue;
  const center=d.study?.focus||d.topic;
  for(const path of [...d.up.map(r=>[...r,center]),...d.down.map(r=>[center,...r])]){
   const hits=distinct(path.filter(v=>selected.has(key(v))).map(head));
   if(!hits.length||original.has(path.map(key).join('/')))continue;
   if(hits.length===1&&!usable(hits[0])&&key(center)!==key(hits[0]))continue;
   const score=hits.length*5+Number(d===edition)*6+Number(selected.has(key(center)))*2;
   routes.push({topic:d.topic,path,score,hits})
  }
 }
 routes.sort((a,b)=>b.score-a.score);
 const chosen=new Set<typeof routes[number]>();
 for(const t of terms.slice(0,8)){
  const row=routes.find(x=>x.hits.includes(t));
  if(row)chosen.add(row)
 }
 // Prefer distinct process branches over many destinations with the same prefix.
 const stems=new Set([...chosen].map(x=>x.path.slice(0,-1).join('/')));
 for(const row of routes){
  if(chosen.size>=10)break;
  const stem=row.path.slice(0,-1).join('/');
  if(stems.has(stem))continue;
  stems.add(stem);chosen.add(row)
 }
 const lines=[...chosen].map(x=>{
  const source=builtins.find(d=>d.topic===x.topic)!;
  sources.add(source);
  return '《'+x.topic+'》 '+x.path.join(' → ')
 });
 if(edition)sources.add(edition);
 const refs=[...sources].sort((a,b)=>Number(b===edition)-Number(a===edition)).slice(0,4);
 const snippets=refs.map(d=>{
  const score=(v:string)=>terms.slice(0,8).reduce((n,t)=>n+Number(v.includes(t)),0);
  const sections=[...d.sections].sort((a,b)=>score(b.body)-score(a.body));
  const body=(d===edition?sections.slice(0,6):sections.slice(0,1)).map(x=>x.title+'　'+x.body).join('\n');
  return {title:'内置专题 · '+d.topic,text:body.slice(0,d===edition?1750:320)}
 });
 const text=[...lines,...snippets.map(m=>m.title+'\n'+m.text)].join('\n').slice(0,3300);
 return {terms,edition,topics:refs.map(d=>d.topic),text}
}

export type Depth={added:string[];explained:string[];gaps:string[];issue:string;score:number};
export function studyDepth(d:Sheet):Depth|undefined{
 const s=d.study;
 if(!s)return;
 const base=anchors(s);
 const old=keySet([s.focus,...s.path,...(s.branches||[]).flat()]);
 const names=new Set([...old].map(t=>norm(identity(t))));
 const pathNames=[...d.up,...d.down].map(r=>r.map(head));
 const raw=distinct(pathNames.flat());
 const added=raw.filter(v=>!old.has(key(v))&&!names.has(norm(identity(v)))&&!neutral.test(key(v)));
 const body=d.sections.map(x=>norm(x.body)).join('。');
 const explained=added.filter(v=>body.includes(key(v)));
 const issues:string[]=[];
 const changed=pathNames.filter(row=>row.some(n=>added.includes(n)));
 // In a branched comparison, an expansion of only the high-degree hub does not cover its children.
 const arms=[...base.up,...base.down];
 const selected=keySet(s.path);
 const unique=arms.map(row=>row.filter(n=>selected.has(key(n))&&arms.filter(p=>p.some(m=>key(m)===key(n))).length===1));
 const named=unique.filter(row=>row.length);
 const gaps=named.filter(row=>!changed.some(r=>r.some(v=>row.some(t=>key(t)===key(v))))).map(r=>r.at(-1)!);
 if(added.length<2)issues.push('图仍接近原图。请在选中路径中插入真实中间品、区分工艺或向前后延伸具体买方和应用，至少新增两个有明确名称的环节');
 if(named.length>1&&named.length<=4&&gaps.length)issues.push('这些支路还没有展开，请分别写出完整路径或说明有依据的延伸：'+gaps.join('、'));
 if(added.length&&explained.length<Math.min(2,added.length))issues.push('请在正文用图中原名解释至少两个新增环节的作用和下游影响，例如'+added.slice(0,6).join('、'));
 const substantive=d.sections.filter(x=>norm(x.body).length>=90&&!/框选顺序|点击顺序|选区材料|所选节点|框选的节点|画图时|原图中只|给定材料|用户选择/.test(x.body));
 if(new Set(substantive.map(x=>norm(x.body))).size<3||body.length<450)issues.push('请用独立段落具体说明物料变化、规格分流和采购影响，删除关于选区和绘图的说明');
 if(!/品级|牌号|组分|性能|纯度|含量|杂质|浓度|质量|规格|指标|粒径|标准|黏度|粘度|温度|成本|收率|能耗|稳定性|回收率|效率|限值|约束|认证|验收/.test(body)||
    !/需求|买方|买家|客户|采购|用户|订单|消耗|供应|交付|替代|价格|销售|开工/.test(body))
  issues.push('说明一项具体的质量或成本约束，并追到买方需求与采购判断');
 return {added,explained,gaps,issue:issues.join('。'),score:Math.min(12,added.length)+Math.min(explained.length,6)*3+substantive.length-gaps.length-issues.length*5}
}
