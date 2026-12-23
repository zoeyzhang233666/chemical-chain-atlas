import chemicals from '../data/chain-chemicals.json' with {type:'json'};
import {pool} from '../db/pool.js';
import {active,tenant} from './anchors.js';
import {fold,grams} from './epub.js';
import {textMatches} from './text-matches.js';

// These describe the question, never the product. Unknown names use the same index.
const subjects=[
 {title:'价格',ask:/价格影响因素|价格走势|价格波动|定价机制|价格|报价|行情|涨价|降价|涨跌|成本构成|成本|价差/g,
  direct:/价格|报价|价差|涨跌|定价|单价|售价|涨价|降价|行情|元[／/]吨|成本构成|价格波动/g,
  related:/成本|供求|供需|运费|库存|原料涨|能源消耗|利润率/g},
 {title:'产能与供应',ask:/生产能力|供应商|供应量|生产厂家|生产企业|供应情况|产能|产量|供应|供给|扩产|开工率|产地|厂商|厂家/g,
  direct:/产能|产量|生产能力|供应|供给|开工率|投产|扩产|扩建|产线|年产|生产规模|生产企业|生产厂家|生产厂商|生产商|万吨[／/]年|万吨[／/]a|万t[／/]a/g,
  related:/生产装置|生产线|产区|进口量|出口量|产地|制造商|生产基地|在建/g},
 {title:'需求与消费',ask:/需求量|市场需求|需求端|消费量|消费结构|需求|消费|销量|下游|使用量|用量|市场规模|如何使用|怎么使用|主要用途|应用领域|用途|应用/g,
  direct:/需求|消费|销量|用量|市场规模|市场占有率|消耗量|年耗|使用量|下游|产销/g,
  related:/应用于|广泛应用|主要用于|主要用途|用作|用于|应用领域|主要用户|客户|添加量/g},
 {title:'原料与加工',ask:/生产工艺|工艺流程|生产路线|制备方法|原材料|工艺|制备|上游|原料|生产方法/g,
  direct:/原料|原材料|工艺|生产方法|制备|流程|反应原理|生产技术|原料消耗/g,related:/提取|合成|制取|制得|加工|生产路线/g}
];
const different=(a:string[])=>[...new Set(a.filter(Boolean))];
const noise=/^(?:或者|以及|还是|请问|我想搜一下|我想搜|帮我搜一下|帮我看看|我想查一下|帮我查一下|查一下|请介绍|请分析一下|请帮我查一下|帮我查|查询|了解|分析|我想知道|我想了解|关于|我国|国内外|国内|国际|全球|中国|目前|现在|影响|哪些因素影响|有哪些因素影响|什么因素影响|决定|为什么|如何|有关|最近|主要|市场|的|和|及|与|有哪些|有什么|如何看待|是|看一下)|(?:或者|以及|还是|主要有哪些|有哪些|主要取决于什么|有多少|有多大|怎么样|供需情况|怎样|是什么|是多少|受哪些因素影响|受什么影响|受什么因素影响|主要因素|情况|如何|哪些|变化|现状|受到什么影响|影响|分析|因素|情况如何|方面|相关|市场|的|及|和|与|吗|呢|是|有)$/gu;
function clean(input:string){
 let value=input.trim();
 for(let i=0;i<10;i++){
  const next=value.replace(noise,'').trim();
  if(next===value)break;
  value=next
 }
 return value
}
const variants=chemicals.map(c=>[c.name,...c.aliases||[],c.english,c.cas].filter((t):t is string=>!!t&&t.length>1));
export function question(query:string){
 const raw=fold(query).trim();
 const groups=subjects.filter(g=>raw.search(g.ask)>=0);
 let parts=raw.replace(/(价格|成本)(的)?影响因素/g,'$1');
 for(const group of groups)parts=parts.replace(group.ask,' ');
 // Preserve identifiers like 1,3-丁二烯, and names that contain spaces.
 const whole=clean(parts);
 const fullName=variants.find(list=>list.some(x=>fold(x)===whole));
 const pieces=fullName?[whole]:different(parts
  .replace(/(在.{2,}?)(?:中|里)?的(?:作用|用途|使用)(?=\s|$)/gu,'$1')
  .replace(/(.{2,}?)(?:在|用于|用作)(.{2,}?)(?:中|里|上|方面|领域)?(?:的)?(?=\s|$)/gu,'$1 $2')
  .replace(/(.{2,})的(.{2,})/gu,'$1 $2')
  .split(/[\s，。？！；、?！!]+|(?<!\d),|,(?!\d)/u).map(clean).filter(x=>x.length>=2));
 // Outside the intent list, try co-occurring content words. Require all
 // of them, and let the caller fall back to exact hits for unsplittable names.
 if(!groups.length&&!fullName&&pieces.length===1&&pieces[0].length>=5&&/^[\p{Script=Han}]+$/u.test(pieces[0])){
  const tokens=different(Array.from(new Intl.Segmenter('zh',{granularity:'word'}).segment(pieces[0]),w=>w.segment)
   .filter(w=>w.length>=2&&!/^(?:什么|哪些|如何|可以|起到|是否|怎么|怎样|作用|为什么|提高了)$/.test(w)));
  const compounds=variants.flat().map(fold).filter(x=>whole.startsWith(x)&&x.length>=2)
   .sort((a,b)=>b.length-a.length);
  const name=compounds[0],rest=name?clean(whole.slice(name.length)):'';
  if(rest.length>=2)pieces.splice(0,1,name,rest);
  else if(!name&&tokens.length>=2&&tokens.length<=5&&tokens[0]&&pieces[0].startsWith(tokens[0]))pieces.splice(0,1,...tokens)
 }
 const product=pieces[0]||(!groups.length?raw:'');
 const possibilities=variants.filter(list=>list.some(x=>fold(x)===product));
 const names=different([product,...(possibilities.length===1?possibilities[0]:[])].map(fold)).slice(0,6);
 const extra=pieces.slice(1,5);
 return {raw,product,names,groups,extra}
}
type Chapter={book:string;title:string;chapter:string;seq:number;body:string;href:string};
type Hit=Omit<Chapter,'body'>&{lo:number;hi:number;before:string;match:string;after:string;reason:string;terms:string[];score:number};
type Plan=ReturnType<typeof question>;
const location=(row:{book:string;seq:number})=>row.book+'/'+row.seq;
const key=(s:string)=>fold(s).replace(/\s+/g,'');
function labels(plan:Plan,text:string){
 const direct:string[]=[],related:string[]=[];
 for(const g of plan.groups){
  direct.push(...text.match(g.direct)||[]);
  related.push(...text.match(g.related)||[])
 }
 return {direct:different(direct),related:different(related)}
}
// NFKC frequently maps wide punctuation to its narrow form. Use the original
// offsets whenever the hit verifies. Rebuild the grapheme map only for lines
// whose canonical equivalents changed width, e.g. ㎏ or a combining accent.
function occurrences(body:string,terms:string[]){
 if(!terms.length)return [];
 const re=new RegExp([...terms].sort((a,b)=>b.length-a.length).map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|'),'gu');
 const found:{from:number;to:number}[]=[];
 let start=0;
 for(const line of body.split('\n')){
  const s=fold(line);
  if(re.test(s)){
   re.lastIndex=0;
   const count=found.length;
   let slow=s.length!==line.length;
   if(!slow)for(const m of s.matchAll(re)){
    const at=m.index!;
    if(fold(line.slice(at,at+m[0].length))!==m[0]){slow=true;break}
    found.push({from:start+at,to:start+at+m[0].length});
   }
   if(slow){
    found.length=count;
    for(const m of textMatches(line,terms))found.push({from:m.from+start,to:m.to+start})
   }
  }
  start+=line.length+1
 }
 return found
}
// Avoid PP inside APP and 乙烯 inside 聚乙烯, including in chapter headings.
function longerName(text:string,lo:number,hi:number){
 const term=fold(text.slice(lo,hi));
 if(/^[a-z0-9]+$/i.test(term))return /[a-z0-9]/i.test(text[lo-1]||'')||/[a-z0-9]/i.test(text[hi]||'');
 return /^(?:乙烯|丙烯|甲醇|乙醇|苯|氯乙烯|苯乙烯|乙二醇|丙烯酸|甲苯)$/u.test(term)
  && (/[聚二三四氯氟甲乙丙丁苯烯基氨羟溴碘过苄醚]$/u.test(text[lo-1]||'')||/^[醛酰基酸酯醇胺盐酮腈醚钠钾钙]/u.test(text[hi]||''))
}
export function chapterMatches(plan:Plan,c:Chapter){
 const {body,...meta}=c;
 if(/^(?:目录|索引|参考文献|版权页)$/u.test(c.chapter.trim()))return [];
 const title=fold(c.chapter),out:Hit[]=[];
 const anchors=occurrences(body,plan.names).filter(m=>!longerName(body,m.from,m.to));
 const head=occurrences(title,plan.names).some(m=>!longerName(title,m.from,m.to));
 const titleOnly=!anchors.length&&!!head;
 if(titleOnly){
  const {direct,related}=labels(plan,body);
  anchors.push(...occurrences(body,[...direct,...related,...plan.extra]).slice(0,80))
 }
 const chapter=labels(plan,title);
 for(const {from:lo,to:hi} of anchors){
  const match=body.slice(lo,hi),hit=fold(match);
  const before=body.slice(Math.max(0,lo-106),lo),after=body.slice(hi,hi+144);
  const window=fold(before+match+after);
  if(plan.extra.some(t=>!window.includes(t)&&!title.includes(t)))continue;
  const literal=fold(body.slice(lo,lo+plan.raw.length))===plan.raw||fold(body.slice(Math.max(0,hi-plan.raw.length),hi))===plan.raw;
  const {direct,related}=labels(plan,window);
  const sentence=before.split(/[。！？\n]/).at(-1)!+match+after.split(/[。！？\n]/)[0];
  const close=before.slice(-25).split(/[。！？；，、\n]/).at(-1)!+match+after.slice(0,30).split(/[。！？；，、\n]/)[0];
  const exact=labels(plan,close);
  const same=labels(plan,sentence);
  const immediate=exact.direct.length>0;
  const specific=plan.groups.some(g=>g.title==='价格')&&/价格|成本|报价|行情|价差/.test(close)
   ||plan.groups.some(g=>g.title==='产能与供应')&&/年产|产能|生产能力|投产|扩产|产量|生产规模|万吨/.test(close)
   ||plan.groups.some(g=>g.title==='需求与消费')&&/需求|消费|销量|下游|市场规模/.test(close);
  const reason=literal?'原文命中':titleOnly?'品种见章节标题':same.direct.length?'正文相关':chapter.direct.length?'同章主题':direct.length?'上下文相关':related.length?'延伸阅读':hit!==plan.product?'别名命中':'品种原文';
  const score=Number(literal)*100+Number(hit===plan.product)*7+Number(!!head)*10+Number(immediate)*24+
   Number(specific)*24+Number(!!same.direct.length)*15+Number(!!exact.related.length)*10+Number(!!same.related.length)*5+Math.min(3,direct.length)*4+
   Math.min(2,related.length)*3+Math.min(2,chapter.direct.length)*6+Number(!!plan.extra.length)*12-Number(titleOnly)*7;
  const terms=different([...direct,...related,...plan.extra]).slice(0,5);
  out.push({...meta,lo,hi,before,after,match,reason,terms,score})
 }
 const best:Hit[]=[];
 for(const hit of out.sort((a,b)=>b.score-a.score||a.lo-b.lo)){
  if(best.every(b=>Math.abs(b.lo-hit.lo)>108))best.push(hit);
  if(best.length===15)break
 }
 return best
}

async function eventContext(hits:Hit[],plan:Plan){
 if(!hits.length||!plan.groups.length)return;
 const positions=hits.map(({book,seq,lo,hi},i)=>({book,seq,lo,hi,i}));
 // An event only adds weight if its live, unchanged source covers the actual book hit.
 const {rows}=await pool.query(`select p.i,e.category,e.title
   from jsonb_to_recordset($2::jsonb) as p(i int,book text,seq int,lo int,hi int)
   join atlas_anchors a on a.book=p.book and a.seq=p.seq and a.lo<=p.lo and a.hi>=p.hi
   join source_chunks c on c.id=a.chunk and a.digest=md5(c.content)
   join documents d on d.id=c.document_id join sources s on s.id=d.source_id
   join events e on e.chunk_id=c.id and e.document_id=d.id and e.deleted_at is null
   where ${active} order by p.i,e.id limit 5000`,[tenant,JSON.stringify(positions)]);
 const seen=new Set<number>();
 for(const {i,category,title} of rows){
  if(seen.has(i))continue;
  const words=labels(plan,(category||'')+' '+title).direct;
  if(!words.length)continue;
  const row=hits[i];row.score+=11;
  if(!row.terms.length)row.reason='同段事件 · '+words[0];
  else if(!row.reason.includes('原文命中'))row.reason+=' · 同段事件';
  seen.add(i)
 }
}
export async function relatedBooks(input:{query:string;book?:string;offset:number;limit:number;balanced?:boolean}){
 const {query,book,offset,limit}=input;
 const plan=question(query);
 if(!plan.product||plan.product.length<2||(!plan.groups.length&&!plan.extra.length&&plan.names.length<=1))return null;
 const options=plan.names.map((_,i)=>'select c.book,c.seq,c.title from atlas_chapters c where ($1::text is null or c.book=$1) and c.terms @> $'+(i+3)+'::text[]');
 const queryText=`with candidates as (
   ${options.join(' union ')}
   union select c.book,c.seq,c.title from atlas_chapters c where ($1::text is null or c.book=$1) and strpos(lower(c.title),$2)>0
  ), ranked as (
   select c.book,c.seq,row_number() over(partition by c.book order by (strpos(lower(c.title),$2)>0) desc,c.seq) pos
   from candidates c
  ), picked as (select * from ranked order by pos,book,seq limit 320)
  select c.book,b.title,c.seq,c.title chapter,c.body,c.href from picked r join atlas_chapters c using(book,seq)
  join atlas_books b on b.id=c.book order by r.pos,c.book,c.seq`;
 const {rows}=await pool.query<Chapter>(queryText,[book||null,plan.product,...plan.names.map(grams)]);
 const result:Hit[]=[];
 for(const [i,c] of rows.entries()){
  result.push(...chapterMatches(plan,c));
  if(i%20===19)await new Promise(resolve=>setImmediate(resolve))
 }
 result.sort((a,b)=>b.score-a.score);
 await eventContext(result.slice(0,700),plan);
 const seen=new Set<string>(),counts=new Map<string,number>();
 const sorted=result.sort((a,b)=>b.score-a.score||a.book.localeCompare(b.book)||a.seq-b.seq||a.lo-b.lo);
 const relevant=sorted.filter(r=>r.terms.length||r.reason.includes('事件')||r.reason==='同章主题'||r.reason==='原文命中'||!plan.groups.length);
 const fallback=!relevant.length&&!!result.length;
 const hits=(fallback?sorted:relevant).filter(r=>{
  const sig=key(r.before.slice(-48)+r.match+r.after.slice(0,65));
  if(seen.has(sig))return false;
  seen.add(sig);if(fallback)r.reason='仅品种相关';
  return true
 });
 // Interleave chapters of comparable relevance. Ranking always precedes diversity.
 const ranked=hits.map(h=>{
  const k=input.balanced?h.book:location(h),n=counts.get(k)||0;
  counts.set(k,n+1);return {h,rank:h.score-Math.min(n,8)*(input.balanced?14:3)}
 }).sort((a,b)=>b.rank-a.rank).map(x=>x.h);
 return {rows:ranked.slice(offset,offset+limit).map(({score,...r})=>r),next:ranked.length>offset+limit?offset+limit:null,
  scope:[plan.product,...plan.extra,...plan.groups.map(g=>g.title)].join(' · ')+(fallback?'　仅找到品种原文':'')};
}
