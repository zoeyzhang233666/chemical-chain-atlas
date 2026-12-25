import {matchedEdition,researchTerms,studyPlan,type Depth} from '../../../src/library/depth';
import {sectionRefs} from '../../../src/library/presentation';
import {branchContext,studiesOf,studyTree} from '../../../src/library/study';
import {segments,type Study} from '../../../src/library/shared-paths';
import {branchReading,crossSection,atlasMatch,sectorOf,withContext,contextOf,locations,entriesByKey} from '../../../src/library/handbook';
import {useState,useEffect,useMemo,useRef,useLayoutEffect,Fragment,type ReactNode} from 'react';
import {Trash2,BoxSelect,BookOpen,ChevronRight,ChevronLeft,Download,Maximize2,Minimize2,FileSearch,History,Upload,ChevronDown,Minus,Network,Plus,Scan,Search,Sparkles,Settings2,Globe2,ArrowUpRight} from 'lucide-react';
import {builtins,findMap,knownMember,directory,head,norm,identity,lookupName,layout,readingGuide,readingRoutes,relatives,vector,markdown,type Sheet,type Citation} from '../../../src/library/presentation';
import queryTerms from '../../../desktop/atlas-terms.json';
import chemistry from '../../../src/data/chain-chemicals.json';
import {bindShelf,centered,canFocus,focusTopics,officialNotes} from '../../../src/library/focus';
import './panorama.css';

type GenerationUpdate={stage?:string;term?:string;id:string;phase:string;chars:number;repair?:boolean};
type Bridge={transferMaps?:(action:'save'|'load')=>Promise<any>;onModelProgress?:(fn:(v:GenerationUpdate)=>void)=>()=>void;chainModel?:(cmd:string,data?:any)=>Promise<any>;exportLibrary?:(kind:string,id:string,node?:string)=>Promise<string>;libraryBusy?:(flag:boolean)=>void};
const machine=(window as Window&{atlasDesktop?:Bridge}).atlasDesktop;
async function model(cmd:string,data?:unknown){
 if(!machine?.chainModel)throw Error('请在桌面版中使用模型服务');
 return machine.chainModel(cmd,data)
}
function reason(e:unknown){return String(e instanceof Error?e.message:e).replace(/^Error invoking remote method .*?Error: /,'')}
async function api(path:string,body?:unknown){
 const r=await fetch('/api/library/'+path,body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{});
 const j=await r.json().catch(()=>null);
 if(!r.ok||!j)throw Error(j?.message||j?.error?.message||'本地资料暂时无法读取');
 return j
}
const changed='atlas-sheets-updated';
let saved:Sheet[]=[];
export function ChainLabel({term=''}:{term?:string}){
 const [,set]=useState(0);
 useEffect(()=>{const redraw=()=>set(i=>i+1);window.addEventListener(changed,redraw);return()=>window.removeEventListener(changed,redraw)},[]);
 return <>{!term||findMap(term)||findMap(term,saved)||canFocus(term)||knownMember(term).length||sectorOf(term)?'看产业链':'AI 绘图'}</>
}
export function ModelSettings({ready}:{ready?:(v:boolean)=>void}){
 const [value,set]=useState<any>(),[key,fill]=useState(''),[name,select]=useState('deepseek-v4.1-flash'),[message,say]=useState(''),[busy,run]=useState(false);
 async function execute(cmd:string){
  run(true);say('');
  try{
   const v=await model(cmd,cmd==='save'?{key,model:name}:undefined);
   if(cmd==='test'){say(v.found?'密钥有效，模型已列出。':'密钥有效，服务列表未找到此模型。请核对模型名。');return}
   set(v);select(v.model);fill('');ready?.(v.hasKey);
   if(cmd==='save')say(v.session?'密钥仅本次启动可用。':'已在本机加密保存。')
  }catch(e){say(reason(e))}finally{run(false)}
 }
 useEffect(()=>{void execute('status')},[]);
 return <div className="lib-shell pn-settings">
  <div className="lib-row"><Settings2 size={18}/><strong>产业链生成 · APIHub</strong><span className="lib-grow"/><small>{value?.hasKey?(value.session?'本次可用':'已配置'):'尚未配置'}</small></div>
  <small>https://apihub.chem-cloud.cn/v1　·　密钥只在本机使用，生成可能产生 API 费用。</small>
  <div className="lib-row">
   <label>API Key<input aria-label="APIHub 密钥" type="password" autoComplete="off" value={key} placeholder={value?.hasKey?'已保存，留空保持原值':'粘贴密钥即可使用'} onChange={e=>fill(e.target.value)}/></label>
   <label>模型<input aria-label="APIHub 模型" value={name} onChange={e=>select(e.target.value)}/></label>
   <button type="button" className="lib-btn hot" disabled={busy||(!key&&!value?.hasKey)} onClick={()=>execute('save')}>保存设置</button>
   {value?.hasKey&&<><button className="lib-btn" disabled={busy||!!key||name!==value.model} onClick={()=>execute('test')}>测试连接</button><button className="lib-btn" disabled={busy} onClick={()=>execute('clear')}>清除密钥</button></>}
  </div>
  {message&&<small role="status">{message}</small>}
 </div>
}

type Props={initial:string;nodeKey?:string;projectId?:string;search:(q:string)=>void;trace:(id:string,title:string)=>void};
type Material=Citation&{via?:string;curated?:boolean;text:string;linkOnly?:boolean;alternative?:boolean;cachedAt?:number;related?:boolean};
function cite(s:Citation,trace:Props['trace']){
 if(s.url)return <a href={s.url} target="_blank" rel="noreferrer">{s.title} ↗</a>;
 if(s.event)return <button className="pn-link" onClick={()=>trace(s.event!,s.title)}>{s.title} ↗</button>;
 if(s.at)return <button className="pn-link" onClick={()=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'read',at:s.at}}))}>{s.title} ↗</button>;
 return s.title
}
type Go=(name:string,page?:Page)=>void;
type Page='auto'|'links'|'chart'|'wiki'|'compose'|'history';
function SagButtons({term,projectId}:{term:string;projectId?:string}){
 const lookup=(kind:'entity'|'event')=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'sag',term,projectId,kind}}));
 return <><button className="lib-btn" onClick={()=>lookup('entity')}>查实体</button><button className="lib-btn" onClick={()=>lookup('event')}>相关事件</button>
 <button className="lib-btn" onClick={()=>window.dispatchEvent(new CustomEvent('atlas-open-graph',{detail:{term,projectId}}))}><Network size={15}/>知识超图</button></>
}
function SourceList({query,projectId,trace,choose}:{query:string;projectId?:string;trace:Props['trace'];choose?:(x:Material)=>ReactNode}){
 const [value,set]=useState<Material[]>(),[msg,say]=useState('正在检索本机资料…');
 useEffect(()=>{
  let live=true;
  void Promise.allSettled([api('candidates',{query,projectId,compact:true}),api('search',{query,offset:0,limit:6,balanced:true})]).then(([s,b])=>{
   if(!live)return;
   const sources:Material[]=s.status==='fulfilled'?s.value.rows.slice(0,4).map((r:any)=>({title:r.document+' · '+r.title,event:r.event,text:r.excerpt})):[];
   if(b.status==='fulfilled')for(const r of b.value.rows){
    if(sources.some(s=>s.title===r.title+' · '+r.chapter))continue;
    sources.push({title:r.title+' · '+r.chapter,at:{book:r.book,seq:r.seq,lo:r.lo,hi:r.hi},text:(r.before+r.match+r.after).replace(/\s+/g,' ').trim()});if(sources.filter(s=>!s.event).length>=4)break
   }
   set(sources);say(s.status==='rejected'||b.status==='rejected'?'部分本机资料未能读取。':'本机暂未查到对应段落。')
  });
  return()=>{live=false}
 },[query,projectId]);
 if(!value?.length)return <small>{msg}</small>;
 return <div className="pn-docs">{value.map((s,i)=><div key={i}>{choose?.(s)}<div><b>{s.at?cite(s,trace):s.title}</b><p>{s.text}</p>
  {s.event&&<button className="lib-action" onClick={()=>trace(s.event!,s.title)}>溯源到原书<ArrowUpRight size={13}/></button>}
 </div></div>)}</div>
}
function FocusEvidence({query,node,projectId,trace}:{query:string;node?:string}&Pick<Props,'trace'|'projectId'>){
 const [value,set]=useState<any>();
 useEffect(()=>{
  let live=true;
  const timer=window.setTimeout(()=>{void api('chain',{query,node,projectId,view:'brief'}).then(r=>{if(live)set(r)}).catch(()=>{if(live)set({})})},110);
  return()=>{live=false;clearTimeout(timer)}
 },[query,node,projectId]);
 if(!value)return <div className="pn-sample"><small>正在查找“{query}”的书中出处…</small></div>;
 const {book,local,related}=value,ev=related?.[0];
 if(!book&&!local&&!ev)return null;
 return <div className="pn-sample">
   <strong>{query}</strong>
   {book&&<button title={book.title+' · '+book.excerpt} onClick={()=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'read',at:{book:book.book,seq:book.seq,lo:book.lo,hi:book.hi}}}))}><b>原书</b>　{book.excerpt}</button>}
   {local?<button title={local.basis} onClick={()=>trace(local.event,local.relation)}><b>事件原文</b>　{local.relation}</button>:ev&&<button onClick={()=>trace(ev[1],ev[0])}><b>相关事件</b>　{ev[0]}</button>}
 </div>
}
function OriginalFigures({sheet,trace}:{sheet:Sheet;trace:Props['trace']}){
 const all=sheet.references?.filter(r=>r.asset&&r.at)||[];
 const [at,change]=useState(0);
 if(!all.length)return null;
 const source=all[at]||all[0];
 return <figure className="pn-original"><div className="lib-row"><b>原书对照</b><span className="lib-grow"/>
 {all.length>1&&<><button className="lib-btn" aria-label="上一张原图" disabled={!at} onClick={()=>change(at-1)}><ChevronLeft size={14}/></button>
 {at+1} / {all.length}<button className="lib-btn" aria-label="下一张原图" disabled={at>=all.length-1} onClick={()=>change(at+1)}><ChevronRight size={14}/></button></>}</div>
 <button className="pn-original-link" title="回到图题与上下文" onClick={()=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'read',at:source.at}}))}>
 <img loading="lazy" src={'/api/library/'+source.at!.book+'/file/'+source.asset} alt={source.title}/></button><figcaption>{cite(source,trace)}</figcaption></figure>
}
function BookExtracts({sheet,trace}:{sheet:Sheet;trace:Props['trace']}){
 const [rows,set]=useState<{ref:Citation;before:string;text:string;after:string}[]>([]);
 useEffect(()=>{
  let live=true;
  const refs=(sheet.references||[]).filter(x=>x.at&&!x.asset).slice(0,2);
  void Promise.all(refs.map(async ref=>{
   try{
    const data=await api('passage',{...ref.at,context:170});
    const before=data.before.split(/[。！？\n]/u).at(-1)?.slice(-92)||'';
    const after=data.after.split(/[。！？\n]/u)[0].slice(0,150);
    if(!data.text||data.text.length>260)return [];
    return [{ref,before,text:data.text,after}]
   }catch{return []}
  })).then(r=>{if(live)set(r.flat())});
  return ()=>{live=false}
 },[sheet.references]);
 if(!rows.length)return null;
 return <section className="pn-facts"><h2>原书对照</h2>{rows.map((r,i)=><p key={i}>{r.before}<mark>{r.text}</mark>{r.after}…<br/>{cite(r.ref,trace)}</p>)}</section>
}

function Comparison({sheet}:{sheet:Sheet}){
 const t=sheet.comparison;
 if(!t)return null;
 return <div className="pn-matrix"><table aria-label="关键差异">
  <thead><tr>{t.columns.map((v,i)=><th key={i} scope="col">{v}</th>)}</tr></thead>
  <tbody>{t.rows.map((row,i)=><tr key={i}><th scope="row">{row[0]}</th>{row.slice(1).map((v,j)=><td key={j}>{v}</td>)}</tr>)}</tbody>
 </table></div>
}
function Byline({sheet,index,trace}:{sheet:Sheet;index:number;trace:Props['trace']}){
 const refs=sectionRefs(sheet.sections[index],sheet);
 return refs.length?<div className="pn-see">{refs.map(r=><span key={r.title}>{cite(r,trace)}</span>)}</div>:null
}
function Article({sheet,go,maps,search,trace,projectId,query}:{query:string;sheet:Sheet;go:Go;maps:Sheet[]}&Pick<Props,'trace'|'search'|'projectId'>){
 const related=relatives(sheet,maps);
 const sources=readingGuide(sheet),routes=readingRoutes(sheet);
 const terms=useMemo(()=>sheet.study?researchTerms(sheet.study):[],[sheet]);
 const [sourceTerm,sourcePick]=useState(terms[0]||query);
 function paragraphs(text:string){
  const parts:string[]=[];
  for(const sentence of text.split(/(?<=[。！？])/u)){
   if(!parts.length||parts.at(-1)!.length>=98)parts.push(sentence);
   else parts[parts.length-1]+=sentence
  }
  return parts.filter(Boolean).map((p,i)=><p key={i}>{link(p)}</p>)
 }
 function link(s:string){
  const targets=related.map(m=>m.topic).filter(n=>n.length>1&&s.includes(n)).sort((a,b)=>b.length-a.length);
  if(!targets.length)return s;
  const used=new Set<string>();
  const parts=s.split(new RegExp('('+targets.map(n=>n.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','g'));
  return parts.map((v,i)=>{
   if(!targets.includes(v)||used.has(v))return v;
   used.add(v);return <button key={i} className="pn-link" onClick={()=>go(v,'wiki')}>{v}</button>
  })
 }
 return <div className="pn-scroll"><div className="pn-article"><article>
  <span className="pn-eyebrow">{sheet.family}　/　产业链 Wiki</span>
  <h1>{sheet.study?sheet.subtitle:sheet.topic+'产业链'}</h1><p className="pn-lead">{link(sheet.summary)}</p>
  {query!==sheet.topic&&!sheet.study&&<details className="pn-evidence"><summary>直接查阅“{query}”的原文与事件</summary><SourceList query={query} projectId={projectId} trace={trace}/></details>}
  <figure className="pn-overview"><button aria-label="打开完整产业链" onClick={()=>go(sheet.topic,'chart')}><img alt={sheet.topic+'产业链全图'} src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(vector(sheet))}/></button><figcaption>产业链全图　·　点图查看各分支</figcaption></figure>
  {studiesOf(sheet.topic,maps).map(m=><button key={m.topic} className="pn-study-read" onClick={()=>go(m.topic,'wiki')}>
   <span>链段深研　<ChevronRight size={14}/></span><strong>{m.subtitle}</strong><small>{m.summary}</small></button>)}

  <Comparison sheet={sheet}/><OriginalFigures sheet={sheet} trace={trace}/>{sheet.sections.map((s,i)=><section id={'pn-sec-'+i} key={i}><h2>{s.title}</h2>{paragraphs(s.body)}<Byline sheet={sheet} index={i} trace={trace}/></section>)}
  {!!routes.length&&<section id="pn-routes"><h2>按路线读图</h2>
   {routes.map(g=><div className="pn-route-table" key={g.title}>
    <h3>{g.title}</h3>
    {g.rows.map((row,i)=><div key={i}>{row.map((label,j)=><Fragment key={j}>{j>0&&<ChevronRight size={14}/>}<span>{link(label)}</span></Fragment>)}</div>)}
   </div>)}
  </section>}
  {!!sources.length&&<section id="pn-docrefs"><h2>资料对读</h2>
   {sources.map(g=><div className="pn-reading" key={g.url}>
    <a target="_blank" rel="noreferrer" href={g.url}>{g.title} ↗</a>{paragraphs(g.text)}
   </div>)}
  </section>}
  {sheet.references?.some(c=>!!c.support)&&<section className="pn-facts"><h2>对照原书读图</h2>{sheet.references.filter(c=>c.support).map((s,i)=><p key={i}>{s.support}<br/>{cite(s,trace)}</p>)}</section>}
  <BookExtracts sheet={sheet} trace={trace}/>
  <section className="pn-notes"><h3>资料与边界</h3>
  {sheet.sources.map((s,i)=><p key={i}>{s}</p>)}{sheet.references?.filter(s=>!s.support).map((s,i)=><p key={'ref'+i}><span>{s.url?'公开资料':s.asset?'书中原图':s.at?'相关段落':'关联事件'}　</span>{cite(s,trace)}</p>)}{sheet.model&&<p>由 {sheet.model} 辅助编写，请核对关键环节。</p>}</section>
  {sheet.study?<details className="pn-evidence"><summary>沿分支查原书和 SAG 事件</summary>
   <div className="pn-term-row">{terms.map(v=><button key={v} aria-pressed={v===sourceTerm} onClick={()=>sourcePick(v)}>{v}</button>)}</div>
   <SourceList key={sourceTerm} query={sourceTerm} projectId={projectId} trace={trace}/>
  </details>:query===sheet.topic&&<details className="pn-evidence"><summary>在书库和 SAG 中继续阅读“{query}”</summary><SourceList query={query} projectId={projectId} trace={trace}/></details>}
 </article>
 <aside><h3>本篇导读</h3>{sheet.comparison&&<button onClick={e=>e.currentTarget.closest('.pn-article')?.querySelector('.pn-matrix')?.scrollIntoView({block:'start'})}>关键差异对照</button>}{sheet.sections.map((s,i)=><button key={i} onClick={e=>e.currentTarget.closest('.pn-article')?.querySelector('#pn-sec-'+i)?.scrollIntoView({block:'start',behavior:'smooth'})}>{s.title}</button>)}
  {!!routes.length&&<button onClick={e=>e.currentTarget.closest('.pn-article')?.querySelector('#pn-routes')?.scrollIntoView({block:'start'})}>按路线读图</button>}
  {!!sources.length&&<button onClick={e=>e.currentTarget.closest('.pn-article')?.querySelector('#pn-docrefs')?.scrollIntoView({block:'start'})}>资料对读</button>}
  {related.length>0&&<><h3>关联专题</h3><div className="lib-row">{related.map(m=><button key={m.topic} className="lib-action" onClick={()=>go(m.topic,'wiki')}>{m.topic}</button>)}</div></>}
  <div className="lib-row"><SagButtons term={sheet.study?.focus||sheet.topic} projectId={projectId}/></div><button className="lib-btn" onClick={()=>search(sheet.study?.focus||sheet.topic)}><FileSearch size={15}/>查原书</button>
 </aside></div></div>
}
// Keep the clock in a small component. Repainting the evidence list on every token is unnecessary.
const stages:Record<string,[string,number]>={
 deepen:['正在补充支路与研究细节',94],stopping:['正在停止，保留已选资料',98],prepare:['整理所选原书、事件与资料',3],search:['查找公开资料并核对品名',7],
 waiting:['已发出请求，等待模型响应',12],compatible:['切换兼容格式',13],analyze:['模型正在分析材料',18],
 summary:['撰写导读',29],up:['梳理原料与上游工艺',38],down:['展开下游产品和应用',52],
 wiki:['编写产业链 Wiki',74],validate:['校验图文与路径',93],repair:['补全图文并重新校验',94],
 save:['写入本机专题库',98],preview:['准备修订预览',98]
};
function GenerationProgress({info,started,stop,estimate}:{info:GenerationUpdate;started:number;stop:()=>void;estimate:number}){
 const [now,tick]=useState(Date.now);
 useEffect(()=>{const timer=setInterval(()=>tick(Date.now()),1000);return()=>clearInterval(timer)},[]);
 const [label,base]=stages[info.phase]||stages.waiting;
 const seconds=Math.max(0,Math.floor((now-started)/1000));
 const approx=Math.max(15,estimate);
 const drift=info.phase==='analyze'?Math.min(9,Math.floor(seconds*12/approx)):
  info.phase==='waiting'?Math.min(5,Math.floor(seconds*9/approx)):
  ['up','summary','down','wiki'].includes(info.phase)?Math.min(info.phase==='wiki'?16:7,Math.floor(info.chars/240)):0;
 const percent=info.repair?Math.min(97,94+Math.floor(base/28)):base+drift;
 const remaining=Math.round(Math.max(approx-seconds,approx*(100-percent)/100*.55));
 const hint=base>=98?'即将完成':info.repair?'正在补写，请稍候':seconds>approx*1.3?'用时超过估计，仍在等待响应':remaining>=60?'预计还需约 '+Math.ceil(remaining/30)*.5+' 分钟':'预计还需约 '+Math.ceil(remaining/5)*5+' 秒';
 return <div className="pn-progress" role="status">
  <div className="lib-row"><b>{info.repair&&!['repair','deepen'].includes(info.phase)?'补写 · ':''}{label}</b>
   <span className="lib-grow"/><strong>{percent}%</strong>
   {base<98&&<button className="lib-btn" type="button" onClick={stop}>停止生成</button>}</div>
  <progress value={percent} max={100} aria-label="图文生成进度"/>
  <small>已用 {seconds} 秒　·　{hint}{info.chars>0?'　·　已接收 '+info.chars.toLocaleString()+' 字':''}　·　按阶段估算</small>
 </div>
}
// Only matched public vocabulary, or the user's explicit search-field edits, goes to search providers.
const directions=[
 ['光伏玻璃','solar glass'],['浮法玻璃','float glass'],['玻璃','glass'],['颜料','pigment'],['涂料','coatings'],['油漆','paints'],['塑料','plastics'],
 ['胶黏剂','adhesives'],['胶粘剂','adhesives'],['电池','battery'],['锂电','lithium battery'],['光伏','photovoltaic'],
 ['航空煤油','jet fuel'],['航空','aviation'],['加氢精制','hydrotreating'],['加氢裂化','hydrocracking'],['精馏','distillation'],['石油树脂','petroleum resin'],['调合','blending'],['橡胶轮胎','rubber tire'],
 ['半导体','semiconductor'],['电子级','electronic grade'],['裂解','cracking'],['重整','reforming'],['炼油','refining'],['催化','catalysis'],
 ['纤维','fiber'],['聚酯','polyester'],['合成橡胶','synthetic rubber'],['橡胶','rubber'],['纺织','textile'],['染料','dyes'],['薄膜','film'],
 ['制药','pharmaceutical'],['农药','pesticides'],['肥料','fertilizer'],['水处理','water treatment'],['回收','recycling'],['副产','byproduct'],
 ['上游','feedstock'],['原料','feedstock'],['工艺','process'],['生产','production'],['下游','applications'],['终端','end use'],['用途','uses'],['应用','applications'],
 ['供应商','suppliers'],['供应链','supply chain'],['客户','market'],['产能','capacity'],['市场','market'],['中国','China']
];
function extractFocus(text:string){
 const terms:string[]=[];
 for(const [word] of directions)if(text.includes(word)&&!terms.some(t=>t.includes(word)))terms.push(word);
 return terms.slice(0,3).join(' ')
}
function translateFocus(focus:string){
 return [...new Set(focus.split(/[\s,，、]+/).filter(Boolean).map(w=>directions.find(([zh])=>zh===w)?.[1]||w))].join(' ')
}
const citationKey=(x:Material)=>x.url||x.event||JSON.stringify(x.at)||x.title;
const sameMaterial=(x:Material,y:Material)=>citationKey(x)===citationKey(y);
const lengthKey='atlas:generation-seconds';
function estimateTime(){
 const last=Number(localStorage.getItem(lengthKey));
 return last>=8&&last<=360?last:85
}

const categories=['维基百科','PubChem','政府与行业','企业官网','券商与期货','学术论文','巨潮资讯'];
function groupOf(x:Material){
 const title=x.title;
 if(/维基百科/.test(title))return categories[0];
 if(/^PubChem/.test(title))return categories[1];
 if(/^巨潮资讯/.test(title))return categories[6];
 if(/证券|期货/.test(title))return categories[4];
 if(/^(中国石化|扬子石化|山东赫达|广州石化)/.test(title))return categories[3];
 if(/^(OpenAlex|OSTI|Crossref|Europe PMC|DataCite|OpenAIRE)/.test(title))return categories[5];
 return categories[2]
}
// Retrieval is per branch, bounded and local. No automatic sharing of private passages.
function BranchMaterials({terms,projectId,trace,choose}:{terms:string[];choose:(m:Material)=>ReactNode}&Pick<Props,'projectId'|'trace'>){
 const [rows,setRows]=useState<Material[]>([]),[loading,setLoading]=useState(false);
 const [filter,setFilter]=useState('');
 const queries=useMemo(()=>filter?[filter]:terms.slice(0,5),[filter,terms]);
 useEffect(()=>{
  let live=true;
  setLoading(true);setRows([]);
  const load=async()=>{
   const seen=new Set<string>();
   const found:Material[]=[];
   for(const query of queries){
    if(!live)return;
    const [book,sag]=await Promise.allSettled([api('search',{query,balanced:true,limit:10}),api('candidates',{query,projectId,compact:true})]);
    const candidates:Material[]=[];
    if(book.status==='fulfilled')for(const h of book.value.rows){
     candidates.push({title:h.title+' · '+h.chapter,at:{book:h.book,seq:h.seq,lo:h.lo,hi:h.hi},
      text:(h.before+h.match+h.after).replace(/\s+/g,' ').trim(),via:query})
    }
    if(sag.status==='fulfilled')for(const h of sag.value.rows.slice(0,10)){
     candidates.push({title:h.document+' · '+h.title,event:h.event,text:h.excerpt,via:query})
    }
    const rank=(v:Material)=>terms.slice(0,12).reduce((n,t)=>n+Number((v.title+v.text).includes(t))*3,0)+
     Number(/馏分|工艺|制得|原料|转化|用于|性能|指标|牌号|规格|调合|加工|采购/.test(v.text));
    let books=0,events=0;
    const batch:Material[]=[];
    for(const c of candidates.sort((a,b)=>rank(b)-rank(a))){
     if(seen.has(citationKey(c))||seen.has(c.title)||seen.has(c.text))continue;
     if(c.at?books>=(filter?5:2):events>=(filter?4:1))continue;
     c.at?books++:events++;seen.add(citationKey(c));seen.add(c.title);seen.add(c.text);
     batch.push(c)
    }
    if(!live)return;
    await Promise.all(batch.map(async m=>{
     if(!m.at)return;
     try{const p=await api('passage',{...m.at,context:240});
      if(p.text)m.text=(p.before+p.text+p.after).replace(/\s+/g,' ').trim()
     }catch{/* use the indexed context */}
    }));
    if(!live)return;
    // A shared process like hydrotreating can occur in unrelated books.
    // In the combined view only show process hits with another branch name in context.
    const process=terms.length>1&&/^(加氢精制|加氢|精制|精馏|水解|聚合|常压蒸馏|蒸馏|合成|水处理|氧化|提纯|分离|过滤|结晶|调合|混合)$/.test(query);
    found.push(...batch.filter(m=>filter||!process||terms.some(t=>t!==query&&(m.title+m.text).includes(t))));
    setRows([...found])
   }
   if(live)setLoading(false)
  };
  void load();
  return()=>{live=false}
 },[queries,projectId,terms]);
 return <>
  <div className="pn-term-row">{['',...terms].map(t=><button key={t} aria-pressed={filter===t} onClick={()=>setFilter(t)}>{t||'分支优选'}</button>)}</div>
  <div className="pn-docs pn-local-study">{rows.map(c=><div key={citationKey(c)}>{choose(c)}<div><b>{c.via} · {c.event?'SAG':'原书'}</b>　{cite(c,trace)}<p>{c.text}</p></div></div>)}</div>
  {loading?<small>正在查找各分支的出处…</small>:!rows.length&&<small>这些关键词暂未找到本机出处。</small>}
 </>
}
const unverifiedWeb='本次联网未取得可采用的实时资料。内容依据模型知识及已有材料编写，请核对时效性和原始依据。';
function Compose({topic,prior,finish,trace,projectId,study,title=topic,go,parentRevision}:{parentRevision?:string;go:Go;topic:string;study?:Study;title?:string;prior?:Sheet;finish:(s:string,created?:Sheet)=>void}&Pick<Props,'trace'|'projectId'>){
 const plan=useMemo(()=>study?studyPlan(study):undefined,[study]);
 const [usePublic,usePlan]=useState(true);
 const [has,ready]=useState(false),[notes,type]=useState(study?'深入到具体工艺、中间品、可交易的牌号和直接买方。比较质量指标、替代路线与瓶颈，沿一个下游需求变化倒推实际采购机会。':''),[usePrior,include]=useState(!!prior);
 const [web,show]=useState<Material[]>([]),[busy,run]=useState(false),[error,say]=useState(''),[hint,tell]=useState(''),[loading,wait]=useState(false);

 const [aiSearch,enableAI]=useState(false);
 const [searched,setSearched]=useState('');
 const lookup=useRef('');
 const [picked,toggle]=useState<Material[]>([]);
 const [term,keyword]=useState(plan?.terms[0]||topic),[auto,retrieve]=useState(false),[cn,region]=useState(false);
 const batchTerms=plan&&auto?plan.terms.filter(t=>t!==term&&t!==topic).slice(0,1):[];
 const pinned=useMemo<Material[]>(()=>officialNotes(term.trim()).map(({title,url,text})=>({title,url,text})),[term]);
 const [pageIndex,flip]=useState(0);
 const [category,filterGroup]=useState('');
 const [channels,setChannels]=useState<{name:string;count:number;error:boolean}[]>([]);
 const pageSize=8;
 const allResults=[...pinned,...web.filter(w=>!pinned.some(p=>p.url===w.url))];
 const catalogue=allResults.filter(m=>!category||groupOf(m)===category)
   .sort((a,b)=>categories.indexOf(groupOf(a))-categories.indexOf(groupOf(b)));
 const visible=catalogue.slice(pageIndex*pageSize,(pageIndex+1)*pageSize);
 const pages=Math.ceil(catalogue.length/pageSize);
 const [noWeb,setNoWeb]=useState(false);
 const [preview,review]=useState<{draft:Sheet;body:any;depth?:Depth}>();
 const state=useRef(true);
 const job=useRef<{id:string;start:number;estimate:number;stopped:boolean}|undefined>(undefined);
 const [info,update]=useState<GenerationUpdate>();
 const [custom,customize]=useState<string>();
 const focus=custom??extractFocus(notes);
 const [next,setNext]=useState<{page:number;cursor:string|null}>();
 const chem=chemistry.find(c=>norm(c.name)===norm(identity(term)));
 const english=(Object.hasOwn(queryTerms,term.trim())?(queryTerms as Record<string,string[]>)[term.trim()][0]:undefined)||chem?.english||
    (term===topic?prior?.aliases.find(x=>/^[a-z -]{5,}$/i.test(x)):undefined);
 const translation=translateFocus(focus);
 const signature=JSON.stringify([term,english,focus,cn]);
 const cache=useRef<{key:string;time:number;items:Material[]} | undefined>(undefined);
 const current=useRef(signature);current.current=signature;
 useEffect(()=>{flip(0);filterGroup('');setChannels([]);setSearched('');show([]);tell('');setNext(undefined);cache.current=undefined},[signature]);
 function stop(){
  if(lookup.current){void model('cancel',{id:lookup.current}).catch(()=>{});lookup.current=''}
  const task=job.current;
  if(task){
   task.stopped=true;update({...info!,phase:'stopping'});
   void model('cancel',{id:task.id}).catch(()=>{});
  }
 }
 useEffect(()=>{
  state.current=true;
  const cleanup=machine?.onModelProgress?.(v=>{
   if(v.stage&&v.id===lookup.current){
    tell(v.stage==='review'?'正在核对题名，寻找更贴切的检索词':(v.stage==='terms'?'正在检索':'正在换词重搜')+' · '+v.term);return
   }
   if(v.id===job.current?.id&&!job.current?.stopped)update(v)
  });
  return()=>{state.current=false;cleanup?.();stop()}
 },[]);
 const selected=(item:Material)=><input aria-label={'采用 '+item.title} type="checkbox" disabled={busy} checked={picked.some(m=>sameMaterial(m,item))} onChange={e=>toggle(e.target.checked?[...picked,item]:picked.filter(x=>!sameMaterial(item,x)))}/>;
 const join=(list:Material[])=>[notes.trim(),...list.map((m,i)=>(study?'材料 '+(i+1)+'　':'')+m.title+'\n'+m.text)].filter(Boolean).join('\n\n');
 const material=join(picked);
 async function online(forGeneration=false,append=false,again=false){
  const saved=cache.current;
  if(forGeneration&&saved?.key===signature&&saved.items.length&&Date.now()-saved.time<600000)return saved.items;
  const smart=has&&(aiSearch||again)&&!append;
  const id=crypto.randomUUID();
  lookup.current=id;
  wait(true);tell(smart?'正在查原词，模型同步选择中英文检索词…':'');
  const page=append&&next?next.page:1;
  try{
   const {items,errors,more,nextCursor,keyword:resolved,status,log,calls,notes:issues}=await model(smart?'smart-search':'online',
    {id,term,english,cas:chem?.cas,domestic:cn,focus,translation,page,cursor:append?next?.cursor:'*',
     titles:again?web.filter(v=>!v.curated).slice(0,8).map(v=>v.title):undefined});
   if(!state.current||lookup.current!==id||current.current!==signature||job.current?.stopped)return [];
   if(!append){
    setChannels(status||[]);filterGroup('');
    setSearched(log?['模型调用 '+calls+' 次',...log.map((v:any)=>v.kind+' '+[v.term,v.english].filter(Boolean).join(' / ')+'（'+v.count+' 条）'),...(issues||[])].join('　·　'):'')
   }
   const expanded:Material[]=(log||[]).slice(1).flatMap((v:any)=>officialNotes(v.term).map(({title,url,text})=>({title,url,text,curated:true,related:true,via:v.term})));
   const unique:Material[]=append||again?[...web]:[];
   const title=(item:Material)=>norm(item.title.replace(/^.*? · (\d{4} )?/,''));
   const seen=new Set(unique.map(title));
   const seenUrl=new Set([...unique,...pinned].map(x=>x.url));
   for(const item of [...items,...expanded] as Material[]){
    if(seenUrl.has(item.url)||seen.has(title(item)))continue;
    seen.add(title(item));seenUrl.add(item.url);unique.push(item)
   }
   const count=unique.filter(m=>!m.cachedAt&&!m.curated).length;
   const cached=unique.filter(m=>m.cachedAt).length;
   const keepLast=!append&&!unique.length&&web.length;
   if(!keepLast){
    show(unique);
    if(!append)flip(0);
    else if([...pinned,...unique].filter(m=>!category||groupOf(m)===category).length>(pageIndex+1)*pageSize)flip(v=>v+1);
    setNext(more&&page<100?{page:page+1,cursor:nextCursor}:undefined);
    cache.current={key:signature,time:Date.now(),items:unique};
   }
   tell([keepLast?'本次没有新结果，保留上次列表':count?'已找到 '+count+' 条在线资料':'未返回实时摘要，可重试或更换品名、精简方向词',
    resolved&&!cn&&resolved!==(english||term)?'英文检索名 '+resolved:'',cached?'本机缓存 '+cached+' 条':'',append&&unique.length===web.length?'这批没有新资料':'',
    errors.length?'部分来源连接失败，详见下方渠道状态':''].filter(Boolean).join('　·　'));
   return unique
  }catch(e){tell(lookup.current?reason(e):'已停止检索');return [] as Material[]}finally{lookup.current='';wait(false)}
 }

 async function save(body:any){
  const out=await api('maps',body);
  window.dispatchEvent(new Event(changed));finish(out.topic,out.map)
 }
 async function accept(){
  if(!preview)return;
  run(true);say('');
  try{await save(preview.body)}catch(e){say(reason(e))}finally{run(false)}
 }
 async function generate(){
  if(job.current||busy)return;
  const task=job.current={id:crypto.randomUUID(),start:Date.now(),estimate:estimateTime(),stopped:false};
  const step=(phase:string)=>update({id:task.id,phase,chars:0});
  run(true);say('');setNoWeb(false);step(auto?'search':'prepare');machine?.libraryBusy?.(true);
  requestAnimationFrame(()=>document.querySelector('.pn-progress')?.scrollIntoView({block:'nearest'}));
  try{
   const [extra,...branches]=auto?await Promise.all([online(true),...batchTerms.map(async v=>{
    const c=chemistry.find(x=>norm(x.name)===norm(identity(v)));
    const out=await model('online',{term:v,english:c?.english,cas:c?.cas,focus,translation,domestic:cn,page:1}).catch(()=>null);
    return [...officialNotes(v).map(({title,url,text})=>({title,url,text,curated:true})),...(Array.isArray(out?.items)?out.items:[])].map((m:Material)=>({...m,via:v}))
   })]):[[]];
   if(!state.current||task.stopped)throw Error('已停止生成，要求和选材均保留。');
   const selected=[...picked];
   if(auto){
    const groups:Material[][]=[[...pinned,...extra],...branches];
    const official=groups.flatMap(arr=>arr.map((m,index)=>({m,index}))).sort((a,b)=>a.index-b.index)
      .map(x=>x.m).filter(i=>!i.linkOnly&&!i.alternative&&!i.cachedAt&&!i.related&&i.url&&(study||!i.url.includes('wikipedia.org/'))&&!i.url.includes('cninfo.com.cn/'));
    const seen=new Set(selected.map(i=>i.url));
    let count=0;
    for(const item of official){
     if(count>=4||seen.has(item.url)||join([...selected,item]).length>12000)continue;
     // Prefer exact chemical matches, not incidental terms in broad academic abstracts.
     const name=item.via||term;
     const c=chemistry.find(x=>norm(x.name)===norm(identity(name)));
     const words=[name===term?english:'',c?.english,c?.cas,...(name===topic?prior?.aliases||[]:[])].filter(x=>x&&x.length>2);
     if(!item.curated&&!pinned.includes(item as typeof pinned[number])&&!item.title.startsWith('PubChem')&&
      ![name,...words].some(x=>x&&norm(item.title+' '+item.text).includes(norm(x))))continue;
     seen.add(item.url);selected.push(item);count++
    }
    toggle(selected);
   }
   const unavailable=auto&&!selected.some(m=>m.url&&!m.linkOnly&&!m.curated&&!m.cachedAt&&!pinned.includes(m as typeof pinned[number]));
   if(unavailable){
    setNoWeb(true);
    tell('本次未取得匹配的实时资料，继续使用模型知识和已选材料。')
   }
   const previous=usePrior&&prior?{relations:prior.relations,summary:prior.summary,sections:prior.sections,comparison:prior.comparison,up:prior.up,down:prior.down}:undefined;
   step('waiting');
   const {data,model:name,repaired}=await model('generate',{id:task.id,topic,title,study,research:usePublic?plan?.text:undefined,material:join(selected),previous,noWeb:unavailable});
   if(!state.current||task.stopped)throw Error('已停止生成，要求和选材均保留。');
   step(prior||study?'preview':'save');
   if(!repaired)try{localStorage.setItem(lengthKey,String(Math.ceil((Date.now()-task.start)/1000)))}catch{/* optional timing only */}
   const sources:string[]=unavailable?[unverifiedWeb]:[];
   const refs=[...selected.map(({text,...item})=>({...item,title:item.title.replace(/[<>`\n\r\t]/g,' ').replace(/\[\[|!\[|\]\(/g,' ').trim().slice(0,172)})),...(usePrior?prior?.references||[]:[])];
   if(study&&usePublic&&plan?.text){
    sources.push('内置专题对照　'+plan.topics.join('、').slice(0,190));
    if(plan.edition)refs.push(...(plan.edition.references||[]).filter(x=>x.url))
   }
   if(study&&Array.isArray(data.sections))for(const section of data.sections){
    if(!Array.isArray(section.evidence))continue;
    const seen=new Set(section.evidence.filter((i:any)=>Number.isInteger(i)&&i>0&&i<=selected.length)
     .map((i:number)=>refs[i-1].title).filter(Boolean));
    if(seen.size)section.see=[...seen].slice(0,4);
    delete section.evidence
   }
   const references=refs.filter((r,i)=>r.title&&refs.findIndex(x=>x.title===r.title)===i).slice(0,25);
   if(usePrior&&prior)sources.unshift('参考上版《'+prior.topic+'产业链》');
   if(study)sources.push('选取自《'+study.owner+'》的原图路径，新增内容请结合资料核对。');
   if(!study&&notes.trim())sources.push('编写时使用了手动补充的资料。');
   const body={topic:title,study,data,model:name,sources,references,...(study&&!prior?{createStudy:true,parentRevision}:{})};
   if(prior||study){
    const {map,depth}=await api('maps/preview',body);
    if(study&&!prior&&!depth?.issue){
     if(!state.current||task.stopped)return;
     step('save');
     try{await save(body);return}
     catch(e){say('已生成，但未写入本机。可以直接重试保存，无需再调用模型。'+reason(e))}
    }
    review({draft:map,body,depth})
   }else await save(body)
  }catch(e){say(reason(e))}finally{job.current=undefined;update(undefined);run(false);machine?.libraryBusy?.(false)}
 }
 if(preview)return <div key="preview" className="pn-scroll"><div className="pn-compose pn-preview">
  <div className="lib-row pn-decision"><strong>{preview.depth?.issue?'待展开的草稿':study?'深研预览':'修订预览'} · {title}</strong><span className="lib-grow"/>
   <button className="lib-btn" disabled={busy} onClick={()=>{review(undefined);say('')}}>继续修改</button>
   <button className="lib-btn" disabled={busy} onClick={()=>finish(prior?.topic||study?.owner||topic)}>保留原版</button>
   {!preview.depth?.issue&&<button className="lib-btn hot" disabled={busy} onClick={accept}>{study&&!prior?'重试保存深研专题':'满意，保存新版'}</button>}</div>
  {preview.depth?.issue&&<div role="alert"><strong>尚未保存</strong><p>{preview.depth.issue}</p>
   {plan?.edition&&<button className="lib-btn" onClick={()=>go(plan.edition!.topic,'wiki')}>阅读内置深研 · {plan.edition.topic}</button>}</div>}
  {!!preview.depth?.added.length&&<div className="pn-added"><strong>相对原图选区新增</strong>
   {preview.depth.added.slice(0,16).map(n=><span key={n}>{n}</span>)}</div>}
  {error&&<p role="alert">{error}</p>}
  {prior&&<details><summary>对照当前版</summary>{prior&&<><img alt="当前链图" src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(vector(prior))}/><p>{prior.summary}</p>{prior.sections.map((s,i)=><p key={i}>{s.body}</p>)}</>}</details>}
  <img alt="修订链图" src={'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(vector(preview.draft))}/>
  <h2>{study?preview.draft.subtitle:title+'产业链'}</h2><p>{preview.draft.summary}</p>
  <Comparison sheet={preview.draft}/>
  {preview.draft.sections.map((s,i)=><section key={i}><h3>{s.title}</h3><p>{s.body}</p><Byline sheet={preview.draft} index={i} trace={trace}/></section>)}
  {preview.draft.references?.map((r,i)=><p key={i}>{cite(r,trace)}</p>)}
 </div></div>;
 return <div className="pn-scroll"><div className="pn-compose" aria-busy={busy}>
  <span className="pn-eyebrow">{study?'链段深研':'专题编写'}</span><h2>{prior?'修订':'生成'}《{title}》</h2>
  {study&&<p className="pn-study-path">{study.path.join(study.mode?'、':' → ')}<br/>围绕「{study.focus}」展开。{study.branches?.length?'所选节点、相关原图路径和专题名会发给模型。':'所选节点和专题名会发给模型。'}</p>}
  <p>{prior?'先预览修订，满意后保存。可在图文版本中恢复旧版。':study?'生成并通过校验后，自动保存到《'+study.owner+'》的「深研专题」，保留上级图文。':'生成后自动存入本机的「我的专题」，关闭后可直接重开。'}</p>
  {prior&&<label><input type="checkbox" checked={usePrior} disabled={busy} onChange={e=>include(e.target.checked)}/> 加入现有图文，保留原版本</label>}
  <textarea value={notes} disabled={busy||loading} onChange={e=>type(e.target.value)} maxLength={4300} rows={3} placeholder="例如，关注华东市场，沿原料和配方追到胶带厂。也可粘贴公开资料摘录。"/>
  {plan?.text&&<div className="pn-plan">
   <label><input type="checkbox" disabled={busy} checked={usePublic} onChange={e=>usePlan(e.target.checked)}/> 参考内置专题的相关路径和行业解读</label>
   <small>{plan.topics.join('　·　')}</small>
   {plan.edition&&<button className="lib-action" disabled={busy} onClick={()=>go(plan.edition!.topic,'wiki')}>直接阅读 · {plan.edition.subtitle}</button>}
   <details><summary>查看将采用的公开资料</summary><p>{plan.text}</p></details>
  </div>}
  <details open={!!study}><summary>选择原书段落和 SAG 事件</summary>
   {plan?<><small>只发送已勾选的段落和事件。切换品种保留勾选。</small>
    <BranchMaterials terms={plan.terms} projectId={projectId} trace={trace} choose={selected}/>
    {picked.filter(r=>!r.url).map(m=><label key={citationKey(m)} className="lib-row">{selected(m)} {m.title}</label>)}</>
   :<SourceList query={topic} trace={trace} projectId={projectId} choose={selected}/>}</details>
  <details open className="pn-web"><summary>查找公开资料</summary>
    {plan&&<div className="pn-term-row">{plan.terms.map(t=><button key={t} disabled={busy||loading} aria-pressed={term===t} onClick={()=>keyword(t)}>{t}</button>)}</div>}
    <p>检索使用这里的品名、方向及对应译名。可以修改方向词。</p>
    <div className="lib-row"><input className="lib-grow" aria-label="公开资料关键词" value={term} maxLength={96} disabled={busy||loading} onChange={e=>keyword(e.target.value)}/>
    <input aria-label="检索方向" placeholder="检索方向，如 涂料 裂解" maxLength={64} value={focus} disabled={busy||loading} onChange={e=>customize(e.target.value)}/>
    {custom!==undefined&&<button className="lib-action" disabled={busy||loading} onClick={()=>customize(undefined)}>恢复自动</button>}
    <button className="lib-btn" onClick={()=>online()} disabled={loading||busy||!term.trim()}><Globe2 size={15}/>{loading?'正在查找…':'联网查找'}</button></div>
    {!cn&&<small>国际检索　{english||term} {translation}</small>}
    <div className="pn-choices"><label><input type="checkbox" checked={auto} disabled={busy} onChange={e=>retrieve(e.target.checked)}/> 生成前检索并采用最多 4 条匹配资料</label>{auto&&<small>未找到匹配资料时仍会调用模型，使用已有知识与已选材料。</small>}
     {batchTerms.length>0&&<small>同时检索「{batchTerms.join('、')}」，附加分支使用免费检索。</small>}
     <label><input type="checkbox" checked={aiSearch} disabled={!has||busy||loading} onChange={e=>{enableAI(e.target.checked);cache.current=undefined}}/> AI 选词与自动换词（按模型计费）</label>
     <label><input type="checkbox" checked={cn} disabled={busy||loading} onChange={e=>{region(e.target.checked);show([]);tell('');toggle(a=>a.filter(x=>!x.url||pinned.some(p=>p.url===x.url)))}}/> 仅用国内来源</label>
    </div>
    {has?<small>AI 检索每次最多调用 2 次模型，仅发送品名、检索方向、已试词与最多 8 条公开题名。扩展结果需手动勾选。</small>:<small>填入 APIHub 密钥可启用 AI 选词。直接联网查找免费。</small>}
    {searched&&<div className="pn-search-log">{searched}</div>}
    {has&&!loading&&!busy&&channels.length>0&&<button className="lib-action" onClick={()=>online(false,false,true)}>AI 换词重搜（按模型计费）</button>}
    {loading&&!busy&&<button className="lib-action" onClick={stop}>停止检索</button>}
    <small>官网、行业文件和研报含内置摘编。勾选后用于生成，未取得正文的链接只供查阅。</small>
    {hint&&<small role="status">{hint}</small>}
    {(allResults.length>0||channels.length>0)&&<div className="pn-categories">
     {['',...categories].filter(c=>!cn||!['维基百科','PubChem','学术论文'].includes(c)).map(c=>{
      const count=c?allResults.filter(x=>groupOf(x)===c).length:allResults.length;
      return <button key={c} type="button" disabled={!!c&&!count||loading} aria-pressed={category===c}
       onClick={()=>{filterGroup(c);flip(0)}}>{c||'全部'} <b>{count}</b></button>
     })}
    </div>}
    {channels.length>0&&<div className="pn-channel-status">
     {channels.filter(x=>/维基百科|PubChem|中国政府网/.test(x.name)).map(x=>
      <span key={x.name} data-ready={!!x.count}>{x.name} · {x.error?'连接失败':x.count?'已返回':'未命中'}</span>)}
     <details><summary>全部渠道状态</summary>
      {channels.map(x=><div key={x.name}>{x.name}　{x.error?'连接失败':x.count?'首批返回 '+x.count+' 条':'首批未匹配'}</div>)}
     </details>
    </div>}
    {!!channels.length&&!cn&&(!web.some(x=>/维基百科/.test(x.title))||!web.some(x=>/^PubChem/.test(x.title)))&&
     <div className="pn-outside">手动查阅
       <a target="_blank" rel="noreferrer" href={'https://zh.wikipedia.org/wiki/Special:Search?search='+encodeURIComponent(term)}>中文维基百科 ↗</a>
       <a target="_blank" rel="noreferrer" href={'https://en.wikipedia.org/wiki/Special:Search?search='+encodeURIComponent(english||term)}>英文维基百科 ↗</a>
       <a target="_blank" rel="noreferrer" href={'https://pubchem.ncbi.nlm.nih.gov/#query='+encodeURIComponent(chem?.cas||english||term)}>PubChem ↗</a>
       {chem?.formula&&<small>本机名称表　{chem.english}　{chem.formula}　{chem.cas}</small>}
     </div>}
    {(pages>0||next)&&<div className="pn-pager">
      <span>已选 {picked.filter(m=>m.url).length} 条公开资料</span>
      <button className="lib-btn" disabled={loading||busy||!pageIndex} onClick={()=>flip(v=>v-1)}><ChevronLeft size={14}/>上一页</button>
      <b>第 {pageIndex+1} / {Math.max(1,pages)} 页</b>
      <button className="lib-btn" disabled={loading||busy||((!next||!!category)&&pageIndex+1>=pages)}
        onClick={()=>pageIndex+1<pages?flip(v=>v+1):void online(false,true)}>下一页<ChevronRight size={14}/></button>
    </div>}
    <div className="pn-docs" key={signature+'#'+pageIndex}>{visible.map(m=><div key={m.url}>{!m.linkOnly&&selected(m)}<div>
      <a target="_blank" rel="noreferrer" href={m.url}>{pinned.includes(m)||m.curated?'内置资料 · ':m.cachedAt?'缓存 '+new Date(m.cachedAt).toLocaleDateString()+' · ':''}{m.via?'扩展词 '+m.via+' · ':m.related?'相关资料 · ':m.alternative?'替代研究 · ':''}{m.title} ↗</a>
      <p>{m.text}</p></div></div>)}</div>
    {picked.some(m=>m.url&&!visible.some(x=>sameMaterial(m,x)))&&<details><summary>查看其他页或检索词下的已选资料</summary>
     {picked.filter(m=>m.url&&!visible.some(x=>sameMaterial(m,x))).map(m=><label className="lib-row" key={m.url}>{selected(m)} {m.title}</label>)}
    </details>}
  </details>
  <fieldset disabled={busy}><ModelSettings ready={ready}/></fieldset>
  <div className="pn-generate"><div><small>调用 APIHub 时会发送品名、要求、已选资料及勾选的旧版图文{picked.length?'（已选 '+picked.length+' 条）':''}。</small>
  <small>{has?'AI 结果请核对。内容未展开或图文格式异常时，最多自动补写一次，可能产生额外费用。':'填入密钥并保存设置后即可生成。'}</small></div>
  <button className="lib-btn hot" disabled={busy||loading||!has||topic.length>48||material.length>12000} onClick={generate}><Sparkles size={16}/>{busy?'生成中…':'生成链图与 Wiki'}</button></div>
  {busy&&noWeb&&<p role="status" className="pn-no-web">未取得匹配的实时资料，正在用模型知识与已选材料继续编写。</p>}
  {busy&&info&&job.current&&<GenerationProgress info={info} started={job.current.start} estimate={job.current.estimate} stop={stop}/>}
  {(error||topic.length>48||material.length>12000)&&<p role="alert">{error||(topic.length>48?'请在顶部改用简短品名。':'选中的资料过长，请减少摘录。')}</p>}
 </div></div>
}
type Presentation={full:boolean;present:()=>void;previous?:()=>void};
function Picture({sheet,maps,go,focus,search,trace,projectId,research,presentation}:{presentation:Presentation;research?:(s:Study)=>void;sheet:Sheet;maps:Sheet[];go:Go;focus?:string;search:Props['search'];trace:Props['trace'];projectId?:string}){
 const {full,present,previous}=presentation;
 const g=useMemo(()=>layout(sheet),[sheet]);
 const [range,mark]=useState<number[]|null>(null);
 const [box,boxMode]=useState(false);
 const [routeIndex,chooseRoute]=useState(0);
 const [center,setCenter]=useState('');
 const paper=useRef<HTMLDivElement>(null),marquee=useRef<HTMLDivElement>(null);
 const choices=useMemo(()=>!box&&range?.length&&range.length<=2?segments(g.routes,range[0],range.at(-1)!):[],[g,range,box]);
 const segment=choices[routeIndex];
 const multi=!!range?.length&&!segment;
 const selectedIds=segment?.ids||(multi?range!:undefined);
 const labels=[...new Set(range?.map(id=>head(g.nodes[id].label)))];
 const hub=head(g.center.label);
 const centers=[...new Set([hub,...labels])];
 const subject=center&&centers.includes(center)?center:labels.length===1?labels[0]:hub;
 function reset(ids:number[]|null,boxes=false){
  mark(ids);boxMode(boxes);chooseRoute(0);setCenter('');select(-1)
 }
 function choose(id:number){
  if(!range){select(selected===id?-1:id);return}
  const ids=range.includes(id)?range.filter(i=>i!==id):[...range,id];
  reset(ids,box||ids.length>2||ids.length===2&&!segments(g.routes,ids[0],ids[1]).length)
 }
 function studyPath(){
  if(!range?.length||!research)return;
  if(multi){
   const branches=sheet.catalog?[]:branchContext(g.routes,range);
   research({owner:sheet.topic,mode:'selection',path:labels,focus:subject,branches});return
  }
  const path=segment.labels.map(head);
  const focus=path[segment.ids.includes(0)?segment.ids.indexOf(0):Math.floor(path.length/2)];
  research({owner:sheet.topic,path,focus,...(path.length===1&&!sheet.catalog?{branches:branchContext(g.routes,range)}:{})})
 }
 const [selected,select]=useState(()=>g.nodes.find(n=>n.label===focus)?.id??-1);
 const [mode,zoom]=useState<number|'fit'|'wide'>(focus&&!sheet.catalog?'wide':'fit');
 const canvas=useRef<HTMLDivElement>(null),[bounds,set]=useState([1200,600]);
 const image=useMemo(()=>'data:image/svg+xml;charset=utf-8,'+encodeURIComponent(vector(sheet,g,selected,selectedIds)),[sheet,g,selected,selectedIds]);
 const drag=useRef<{x:number;y:number;left:number;top:number;pick:boolean;moved:boolean}|null>(null);
 const scale=mode==='wide'?Math.max(.74,Math.min(1.25,bounds[0]/g.width)):mode==='fit'?Math.min(bounds[0]/g.width,bounds[1]/g.height):mode;
 const current=g.nodes[selected]||g.center;
 const match=g.routes.find(row=>row.ids.includes(current.id));
 const at=match?.ids.indexOf(current.id)??0;
 const trail=selected<=0?[head(current.label)]:current.depth>0?match?.labels.slice(0,at+1).map(head)||[]:match?.labels.slice(at).map(head)||[];
 const name=head(current.label);
 const term=name;
 function destination(label:string){
  const name=head(label);
  const other=findMap(name,maps);
  const linked=!other&&(canFocus(name)||directory(maps)(name).some(m=>m.sheet.topic!==sheet.topic));
  const enter=()=>go(other?.topic||name,other?'chart':linked?'auto':'compose');
  return {enter,action:other?'进入'+other.topic+'专题':linked?'查看该品种':'为此节点生成专题'}
 }
 const target=current.id!==0?destination(current.label):undefined;
 const backing=!sheet.catalog&&(sheet.references||[]).find(c=>c.support&&c.at&&(current.id===0||c.support.includes(term)));
 function rectangle(x:number,y:number){
  const pos=drag.current!,bounds=paper.current!.getBoundingClientRect();
  const left=Math.min(pos.x,x)-bounds.left,top=Math.min(pos.y,y)-bounds.top;
  return {left,top,width:Math.abs(pos.x-x),height:Math.abs(pos.y-y)}
 }
 useLayoutEffect(()=>{
  const el=canvas.current!;
  const observer=new ResizeObserver(()=>set([Math.max(100,el.clientWidth-10),Math.max(100,el.clientHeight-8)]));
  observer.observe(el);return()=>observer.disconnect()
 },[]);
 useLayoutEffect(()=>{
  const el=canvas.current!;
  el.scrollTop=Math.round(current.y*scale-el.clientHeight/2);
  el.scrollLeft=Math.round(current.x*scale-el.clientWidth/2)
 },[scale,bounds]);
 return <div className="pn-root pn-stage">
 <div className="pn-tools">
  {full&&previous&&<button type="button" aria-label="上一个专题" title="上一个专题" onClick={previous}><ChevronLeft size={16}/>返回</button>}
  <span>{sheet.family}</span><b title={sheet.topic}>{sheet.study?sheet.study.focus:sheet.topic}</b><span className="lib-grow" title={sheet.subtitle}>{sheet.subtitle}</span>
  {research&&<>
    <button aria-pressed={!!range&&!box} onClick={()=>reset(range&&!box?null:selected>=0?[selected]:[])}><Sparkles size={14}/>{range&&!box?'退出点选':'选择链段'}</button>
    <button title="按住 Shift 拖动也可快速框选" aria-pressed={box} onClick={()=>reset(box?null:range||[],!box)}><BoxSelect size={14}/>{box?'退出框选':'框选'}</button>
  </>}
  <button title="缩小" aria-label="缩小" onClick={()=>zoom(Math.max(.22,scale/1.17))}><Minus size={15}/></button>
  <button title="原始尺寸" onClick={()=>zoom(1)}>{Math.round(scale*100)}%</button>
  <button title="放大" aria-label="放大" onClick={()=>zoom(Math.min(3,scale*1.17))}><Plus size={15}/></button>
  <button aria-pressed={mode==='fit'} onClick={()=>zoom('fit')}><Scan size={15}/>全图</button>
  <button aria-pressed={mode==='wide'} onClick={()=>zoom('wide')}>适宽</button>
  <button aria-pressed={full} onClick={present}>{full?<><Minimize2 size={15}/>退出全屏</>:<><Maximize2 size={15}/>全屏</>}</button>
 </div>
 <div className="lib-canvas pn-canvas" ref={canvas}
  data-box={box}
  onPointerDown={e=>{
   if(e.button!==0)return;
   const el=e.currentTarget;
   drag.current={x:e.clientX,y:e.clientY,left:el.scrollLeft,top:el.scrollTop,pick:!!research&&(box||e.shiftKey),moved:false}
  }}
  onPointerMove={e=>{
   const pos=drag.current;if(!pos||!e.buttons)return;
   const dx=pos.x-e.clientX,dy=pos.y-e.clientY;
   if(!pos.moved&&Math.abs(dx)+Math.abs(dy)<=4)return;
   pos.moved=true;
   const el=e.currentTarget;el.setPointerCapture(e.pointerId);
   if(pos.pick){
    const r=rectangle(e.clientX,e.clientY);
    Object.assign(marquee.current!.style,{display:'block',left:r.left+'px',top:r.top+'px',width:r.width+'px',height:r.height+'px'})
   }else{el.scrollLeft=pos.left+dx;el.scrollTop=pos.top+dy}
  }}
  onPointerUp={e=>{
   const pos=drag.current;
   if(!pos?.pick||!pos.moved)return;
   marquee.current!.style.display='none';
   const {left,top,width,height}=rectangle(e.clientX,e.clientY);
   const touched=g.nodes.filter(n=>(n.x+n.w/2)*scale>left&&(n.x-n.w/2)*scale<left+width&&
    (n.y+n.h/2)*scale>top&&(n.y-n.h/2)*scale<top+height).map(n=>n.id);
   reset(e.altKey?(range||[]).filter(i=>!touched.includes(i)):[...new Set([...(range||[]),...touched])],true)
  }}
  onPointerCancel={()=>{drag.current=null;marquee.current!.style.display='none'}}
  onClick={e=>{if(!range&&e.currentTarget===e.target&&!drag.current?.moved)select(-1)}}>
  <div className="pn-paper" ref={paper} style={{width:g.width*scale,height:g.height*scale}}>
   <div className="pn-marquee" ref={marquee}/>
   <img draggable={false} alt={sheet.topic+'产业链全图'} src={image}/>
   {g.nodes.map(n=><button type="button" key={n.id} aria-label={head(n.label)} title={n.label.replace('~',' · ')} aria-pressed={selected===n.id||!!selectedIds?.includes(n.id)}
     style={{left:(n.x-n.w/2)*scale,top:(n.y-n.h/2)*scale,width:n.w*scale,height:n.h*scale}}
     onClick={e=>{
       if(e.detail&&drag.current?.moved)return;
       if(e.detail===2&&!range&&n.id!==0&&!e.shiftKey&&!e.altKey)return;
       choose(n.id)
     }}
     onDoubleClick={e=>{
       if(range||n.id===0||e.shiftKey||e.altKey||drag.current?.moved||drag.current?.pick)return;
       // A first click can deselect an already selected node. Resolve the
       // destination from the button itself, never from that transient state.
       destination(n.label).enter()
     }}/>)}
  </div>
 </div>
 {range&&<div className="pn-range">
  <div className="lib-grow"><b>{multi?'已选 '+range.length+' 个节点':box?'拖动框选，可多次添加。按住 Alt 拖动减选。':range.length===0?'点选节点或按住 Shift 拖动框选':range.length===1?'可继续跨分支点选':'已选链段'}</b>
   {choices.length>1?<select aria-label="选择经过的路径" value={routeIndex} onChange={e=>chooseRoute(Number(e.target.value))}>
   {choices.map((r,i)=><option key={i} value={i}>{r.labels.map(t=>t.replace('~',' · ')).join(' → ')}</option>)}</select>:segment&&<span>{segment.labels.map(head).join(' → ')}</span>}
   {multi&&<div className="pn-picked">{range.map(id=><button key={id} onClick={()=>choose(id)}>{head(g.nodes[id].label)} ×</button>)}</div>}</div>
  {multi&&<label>研究中心 <select aria-label="研究中心" value={subject} onChange={e=>setCenter(e.target.value)}>{centers.map(n=><option key={n}>{n}</option>)}</select></label>}
  {labels.length>160&&<small>一次可研究 160 个品种，请缩小选区</small>}
  <button className="lib-btn" onClick={()=>reset([],box)}>重选</button>
  <button className="lib-btn hot" disabled={!range.length||labels.length>160} onClick={studyPath}><Sparkles size={15}/>{multi?'AI 深研选区':'AI 深研链段'}</button>
 </div>}
 <div className="pn-trail">
  {selected>=0&&!range?<><button className="lib-btn" onClick={()=>select(-1)}>清除选择</button><div className="lib-grow">{trail.map((t,i)=><Fragment key={i}>{i>0&&<ChevronRight size={13}/>}<span>{t}</span></Fragment>)}</div></>:
  <span className="lib-grow">{range?'拖动追加选区，点节点可增减。按 Alt 框选移除。':sheet.contextual?'虚线连接用料、品种与应用场景。':sheet.catalog?'虚线表示目录层级与使用场景。':sheet.sources.includes(unverifiedWeb)?'本次未采用实时资料，请核对关键路径。':sheet.model?'AI 辅助编写，请核验关键路径。':'沿箭头查看产品流向。'}{!range&&'单击追踪分支，双击进入节点。'}</span>}
  {selected>=0&&backing&&<button title={backing.support} className="lib-btn" onClick={()=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'read',at:backing.at}}))}>原文佐证</button>}

  <SagButtons term={term} projectId={projectId}/><button className="lib-btn" onClick={()=>search(term)}><FileSearch size={16}/>查原书</button>
  {target&&<button className="lib-btn hot" onClick={target.enter}>{target.action}</button>}
 </div></div>
}
function Versions({d,finish}:{d:Sheet;finish:(topic:string)=>void}){
 const [rows,set]=useState<Sheet[]>(),[error,say]=useState('');
 useEffect(()=>{void api('maps/history',{topic:d.topic}).then(r=>set(r.revisions)).catch(e=>say(reason(e)))},[d.topic]);
 async function restore(revision=''){
  try{await api('maps/restore',{topic:d.topic,revision});window.dispatchEvent(new Event(changed));finish(d.topic)}catch(e){say(reason(e))}
 }
 const original=findMap(d.topic)||centered(atlasMatch(d.topic));
 return <div className="pn-scroll"><div className="pn-compose" ><h2>{d.topic} · 图文版本</h2>
 {rows&&[...rows,...original?[original]:[]].map((s,i)=><div key={i} className="pn-version"><div className="lib-row"><strong>{s.created?new Date(s.created).toLocaleString()+' · '+s.model:'内置版'}</strong>
 <span className="lib-grow"/>{d.revision===s.revision?<span>当前阅读</span>:<button className="lib-btn" onClick={()=>restore(s.revision)}>使用本版</button>}</div><p>{s.summary}</p></div>)}
 {error&&<p role="alert">{error}</p>}</div></div>
}
export function Panorama({initial,nodeKey,search,trace,projectId}:Props){
 // Keep one fullscreen element alive while topic-keyed diagrams are replaced.
 const stage=useRef<HTMLDivElement>(null);
 const [full,expand]=useState(false);
 async function present(){
  const node=stage.current;
  if(!node)return;
  if(full){
   if(document.fullscreenElement===node)await document.exitFullscreen().catch(()=>{});
   expand(false);return
  }
  expand(true);
  try{await node.requestFullscreen()}catch{/* The dialog also supports a maximized window. */}
 }
 useEffect(()=>{
  if(!full)return;
  const end=()=>{if(!document.fullscreenElement)expand(false)};
  const escape=(e:KeyboardEvent)=>{
   if(e.key==='Escape'&&stage.current?.closest('dialog')===Array.from(document.querySelectorAll('dialog[open]')).at(-1)){
    e.preventDefault();e.stopPropagation();void present()
   }
  };
  document.addEventListener('fullscreenchange',end);
  document.addEventListener('keydown',escape,true);
  return()=>{document.removeEventListener('fullscreenchange',end);document.removeEventListener('keydown',escape,true)}
 },[full]);
 const [maps,load]=useState<Sheet[]>(()=>builtins.map(d=>({...d,references:d.references?.filter(c=>!c.at)})));
 const [key,setKey]=useState(nodeKey);
 const [error,say]=useState(''),[term,open]=useState(lookupName(initial)),[input,type]=useState(lookupName(initial));
 const [view,tab]=useState<Page>('auto'),[back,remember]=useState<{q:string;page:Page;key?:string;place:number}[]>([]);
 const [lastVersion,version]=useState(0);
 const [investigation,investigate]=useState<Study>();
 const [moving,move]=useState(false);
 const files=useRef<HTMLDetailsElement>(null),studies=useRef<HTMLDetailsElement>(null);
 useEffect(()=>{
  const close=(e:Event)=>{for(const ref of [files,studies])if(ref.current&&!ref.current.contains(e.target as Node))ref.current.open=false};
  const escape=(e:KeyboardEvent)=>{for(const ref of [files,studies])if(e.key==='Escape'&&ref.current?.open){ref.current.open=false;e.preventDefault();e.stopPropagation()}};
  document.addEventListener('pointerdown',close,true);document.addEventListener('keydown',escape,true);
  return()=>{document.removeEventListener('pointerdown',close,true);document.removeEventListener('keydown',escape,true)}
 },[]);
 async function transfer(action:'save'|'load'){
  if(!machine?.transferMaps)return;
  move(true);
  try{
   const r=await machine.transferMaps(action);if(!r)return;
   if(action==='save')window.alert('已导出 '+r.topics+' 个专题、'+r.versions+' 个版本，含产业链图和 Wiki。\n'+r.filePath+'\n同时迁移原书和 SAG 数据，请使用侧栏的“项目迁移”。');
   else{
    version(v=>v+1);
    window.alert('已导入 '+r.added+' 个新专题，新增 '+r.versions+' 个版本。'+(r.conflicts?'同名专题保留本机当前版，导入版可在图文版本中切换。':'重复版本已跳过。'))
   }
  }catch(e){say(reason(e))}finally{move(false)}
 }
 const [placeIndex,pick]=useState(0);
 const info=useMemo(()=>atlasMatch(term,key,maps),[maps,term,key]);
 const direct=findMap(term,maps);
 const matches=direct?[]:info.branch;
 const part=matches[placeIndex<1?matches.findIndex(m=>m===info.choice):placeIndex-1];
 const focus=useMemo(()=>centered(info,maps),[info,maps]);
 const sheet=direct||(!placeIndex&&focus)||part?.sheet||info.sheet;
 const loc=info.node||(!direct?info.hits[0]:undefined);
 const context=loc?contextOf(loc):undefined;
 const cross=useMemo(()=>crossSection(info),[info]);
 const scoped=sheet?withContext(sheet,loc,term):undefined;
 const chooseLocation=(k:string)=>{
  const p=entriesByKey.get(k);if(!p)return;go(lookupName(p.term));setKey(k)
 };
 const merged=cross?.card&&cross.sources.length>1?cross.card:undefined;
 const reading=direct?.model?direct:focus|| (scoped?branchReading(info,scoped,cross):undefined);
 const page=sheet?(view==='auto'?'chart':view==='links'&&!merged?'chart':view):'compose';
 const go:Go=(q,mode='auto')=>{
  if(!q.trim())return;
  investigate(undefined);
  if(norm(q)!==norm(term))remember(b=>[...b,{q:term,page:investigation?'chart':view,key,place:placeIndex}]);
  if(norm(q)!==norm(term))setKey(undefined);type(q.trim());open(q.trim());pick(0);tab(mode);say('')
 };
 useEffect(()=>{
  let live=true;
  void api('maps').then(r=>{if(live){saved=r.maps.filter((m:Sheet)=>m.model);load(bindShelf(r.maps,r.shelf||[]));window.dispatchEvent(new Event(changed))}}).catch(e=>{if(live)say(reason(e))});
  return()=>{live=false}
 },[lastVersion]);
 const finish=(topic:string,created?:Sheet)=>{
  if(created)announce('已自动保存到上级图的深研专题');
  if(created)load(list=>[created,...list.filter(x=>norm(x.topic)!==norm(created.topic))]);
  go(topic);version(v=>v+1)
 };
 async function output(){
  if(!sheet)return;
  const displayed=page==='links'&&merged?merged:page==='wiki'&&reading?reading:sheet;
  try{
   if(machine?.exportLibrary&&page!=='links'){const dest=await machine.exportLibrary('map',displayed.topic,displayed===focus?loc?.key:undefined);if(dest)window.alert('图、Wiki 和结构化资料已导出至 '+dest);return}
   const wiki=page==='wiki',a=document.createElement('a');
   a.download=displayed.topic+(wiki?'.md':'.svg');a.href=URL.createObjectURL(new Blob([wiki?markdown(displayed,maps):vector(displayed)],{type:wiki?'text/markdown':'image/svg+xml'}));a.click();setTimeout(()=>URL.revokeObjectURL(a.href),10000)
  }catch(e){say(reason(e))}
 }
 const prior=investigation?undefined:direct||focus;
 const study=investigation||prior?.study;
 const composeTopic=study?.focus||direct?.topic||focus?.topic||identity(term);
 const title=useMemo(()=>{
  if(!investigation)return prior?.topic||composeTopic;
  const {owner,path}=investigation;
  const short=(s:string)=>s.slice(0,10).replace(/[\uD800-\uDBFF]$/,'');
  const labels=investigation.mode?path.filter(n=>n!==owner):path;
  const subject=short(labels[0]||owner)+(labels.length<2?'':investigation.mode?'与'+short(labels[1])+(labels.length>2?'等':''):'至'+short(labels.at(-1)!));
  const base='深研 · '+short(sheet?.study?.focus||owner)+' · '+subject;
  let name=base,i=1;
  while(findMap(name,maps))name=base+' '+(++i);
  return name
 },[investigation,maps,prior,composeTopic,sheet?.study?.focus]);
 const children=useMemo(()=>sheet?studiesOf(sheet.topic,maps):[],[sheet?.topic,maps]);
 const otherEdition=sheet?.study?matchedEdition(sheet.study):undefined;
 const group=(m:Sheet)=>m.study&&m.model?'我的深研':m.model?'我的专题':m.family;
 const mode=(target:Page,label:string,icon:ReactNode)=><button className="lib-btn" aria-pressed={target===page} onClick={()=>{investigate(undefined);tab(target)}}>{icon}{label}</button>;
 const previous=back.length?()=>{
   const prev=back[back.length-1];
   investigate(undefined);remember(back.slice(0,-1));open(prev.q);setKey(prev.key);pick(prev.place);
   type(prev.q);tab(prev.page);say('')
 }:undefined;
 const [removed,listRemoved]=useState<{id:string;topic:string;owner:string;count:number;removed:string}[]>();
 const [notice,announce]=useState('');
 useEffect(()=>{
  if(!notice)return;
  const timer=setTimeout(()=>announce(''),4800);
  return ()=>clearTimeout(timer)
 },[notice]);
 const removable=(d:Sheet)=>!!(d.model&&d.study&&d.revision&&!findMap(d.topic));
 async function removeStudy(d:Sheet){
  if(!removable(d)||moving)return;
  const group=studyTree(d,maps);
  if(!window.confirm('将《'+d.topic+'》'+(group.length>1?'及其 '+(group.length-1)+' 个下级深研':'')+'和历史版本移入回收站？上级图文不会改变。可从“导入与导出”中恢复。'))return;
  move(true);say('');
  try{
   await api('maps/remove-study',{topic:d.topic,versions:group.map(x=>x.revision)});
   const names=new Set(group.map(x=>norm(x.topic)));
   const next=maps.filter(x=>!names.has(norm(x.topic)));
   load(next);saved=next.filter(x=>x.model);
   if(sheet&&names.has(norm(sheet.topic)))go(d.study!.owner,'chart');
   remember(b=>b.filter(entry=>!names.has(norm(entry.q))));
   version(v=>v+1);window.dispatchEvent(new Event(changed));announce('已移入深研回收站')
  }catch(e){say(reason(e))}finally{move(false)}
 }
 async function trash(id?:string){
  if(moving)return;
  move(true);say('');
  try{
   if(id){
    const {topic}=await api('maps/recover-study',{id});
    version(v=>v+1);listRemoved(undefined);go(topic,'chart');announce('深研专题与版本已恢复')
   }else listRemoved((await api('maps/removed')).items)
  }catch(e){say(reason(e))}finally{move(false)}
 }
 const presentation={full,present,previous};
 return <div ref={stage} className={'pn-root pn-host'+(full?' pn-full':'')}>
  {notice&&<span role="status" className="pn-saved">{notice}</span>}
  <div className="pn-bar">
   {previous&&<button className="lib-btn" aria-label="上一个专题" onClick={previous}><ChevronLeft size={16}/></button>}
   {full&&<button type="button" className="lib-btn" onClick={present}><Minimize2 size={15}/>退出全屏</button>}
   <form onSubmit={e=>{e.preventDefault();go(input)}}>
    <input className="lib-grow" aria-label="检索产业链" placeholder="输入品种、别名或 CAS" maxLength={100} list="pn-choices" value={input} onChange={e=>type(e.target.value)} onFocus={e=>e.target.select()}/>
    <datalist id="pn-choices">{maps.map(m=><option key={m.topic} value={m.topic}>{m.aliases.slice(0,2).join(' / ')}</option>)}{focusTopics.map(t=><option key={'focus:'+t} value={t}/>)}</datalist>
    <button aria-label="查找专题" className="lib-btn" type="submit"><Search size={16}/></button>
   </form>
   <select aria-label="全部产业链专题" value="" onChange={e=>go(e.target.value)}>
    <option value="" disabled>全部专题</option>
    <optgroup label="品种与用途">{focusTopics.map(t=><option key={t} value={t}>{t}</option>)}</optgroup>
    {[...new Set(maps.map(group))].map(f=><optgroup key={f} label={f}>{maps.filter(m=>group(m)===f).map(m=><option key={m.topic} value={m.topic}>{m.topic}</option>)}</optgroup>)}
   </select>
   <span className="lib-grow"/>
   {sheet&&<div className="pn-switch">{mode('chart','产业链图',<Network size={15}/>)}{cross?.card&&cross.sources.length>1&&mode('links','跨专题',<Network size={15}/>)}{mode('wiki','阅读 Wiki',<BookOpen size={15}/>)}</div>}
   {!!children.length&&<details className="pn-files pn-studies" ref={studies}>
    <summary className="lib-btn"><BookOpen size={15}/>深研专题 <b>{children.length}</b><ChevronDown size={13}/></summary>
    <div onClick={()=>{if(studies.current)studies.current.open=false}}>
     {children.map(child=><section key={child.topic}>
      <button onClick={()=>go(child.topic,'chart')}><Network size={16}/><span>{child.subtitle}</span>
       <small>{child.study!.path.join(child.study!.mode?'、':' → ')}</small>
      </button><button aria-label={'阅读《'+child.topic+'》Wiki'} onClick={()=>go(child.topic,'wiki')}>Wiki<ChevronRight size={13}/></button>
      {removable(child)&&<button disabled={moving} className="pn-remove" aria-label={'删除《'+child.topic+'》'} title="移入深研回收站" onClick={()=>removeStudy(child)}><Trash2 size={15}/></button>}
     </section>)}
    </div>
   </details>}
   {mode('compose',direct||focus?'AI 修订':'AI 生成',<Sparkles size={15}/>)}
   {sheet&&<><button className="lib-btn" aria-label="图文版本" title="图文版本" onClick={()=>{investigate(undefined);tab('history')}}><History size={16}/></button>
    {reading?.references?.some(c=>!!c.asset)&&<button className="lib-btn" onClick={()=>{tab('wiki');requestAnimationFrame(()=>document.querySelector('.pn-original')?.scrollIntoView({block:'center'}))}}>原书图</button>}</>}
   {(sheet||machine?.transferMaps)&&<details className="pn-files" ref={files}>
    <summary className="lib-btn"><Download size={15}/>导入与导出<ChevronDown size={13}/></summary>
    <div onClick={()=>{if(files.current)files.current.open=false}}>
     {sheet&&<button aria-label="导出当前专题" onClick={output}><Download size={16}/>导出当前专题<small>{machine?.exportLibrary&&page!=='links'?children.length||sheet.study?'含原图、深研专题及迁移文件':'链图、Wiki 和结构化数据':page==='wiki'?'Markdown 文档':'SVG 链图'}</small></button>}
     {machine?.transferMaps&&<><button aria-label="导出全部图文" disabled={moving} onClick={()=>transfer('save')}><Download size={16}/>导出全部图文<small>个人专题、深研与历史版本，供跨机迁移</small></button>
     <button aria-label="导入图文" disabled={moving} onClick={()=>transfer('load')}><Upload size={16}/>导入图文<small>合并备份，保留本机当前版本</small></button></>}
     <button disabled={moving} onClick={()=>trash()}><Trash2 size={16}/>深研回收站<small>恢复本机已删除的深研与历史版本</small></button>
    </div>
   </details>}
  </div>
  {removed&&<section className="pn-trash">
   <div className="lib-row"><strong>深研回收站</strong><span className="lib-grow">仅保存在本机，不随图文导出</span>
    <button className="lib-btn" onClick={()=>listRemoved(undefined)}>收起</button></div>
   {!removed.length&&<p>没有已删除的深研。</p>}
   {removed.map(item=><div className="lib-row" key={item.id}>
    <div className="lib-grow"><b>{item.topic}</b><small>上级 · {item.owner}　{new Date(item.removed).toLocaleString()}　共 {item.count} 个专题</small></div>
    <button disabled={moving} className="lib-btn" onClick={()=>trash(item.id)}>恢复</button>
   </div>)}
  </section>}
  {sheet?.study&&page!=='compose'&&<div className="pn-in pn-study-nav">
   <button onClick={()=>go(sheet.study!.owner,'chart')}><ChevronLeft size={14}/>原图 · {sheet.study.owner}</button>
   <span>{sheet.study.path.join(sheet.study.mode?'、':' → ')}</span>
   {removable(sheet)&&<button className="pn-remove" disabled={moving} onClick={()=>removeStudy(sheet)}><Trash2 size={14}/>删除深研</button>}
   {otherEdition&&otherEdition.topic!==sheet.topic&&<button className="pn-compare-link" onClick={()=>go(otherEdition.topic,page==='wiki'?'wiki':'chart')}>对照深研 · {otherEdition.topic}<ChevronRight size={14}/></button>}
  </div>}
  {sheet&&page!=='compose'&&page!=='history'&&(key||!direct)&&<div className="pn-in pn-locate">
   <strong>{direct?'专题':focus?.contextual?'工艺与应用':focus?'品种与用途':'分支定位'}</strong>
   {context&&loc?<><span title={context.names.join(' / ')}>{context.names.slice(-3).join(' › ')}</span>
   {info.hits.length>1&&<select aria-label="切换使用场景" value={loc.key} onChange={e=>chooseLocation(e.target.value)}>{info.hits.map(p=><option key={p.key} value={p.key}>{contextOf(p).names.slice(-3).join(' › ')}</option>)}</select>}</>:<span>{term}</span>}
   {part&&matches.length>1&&<select aria-label="切换相关专题" value={focus&&!placeIndex?-1:matches.indexOf(part)} onChange={e=>{pick(Number(e.target.value)+1);tab('chart')}}>{focus&&<option value={-1}>以{term}为中心</option>}{matches.map((m,i)=><option key={i} value={i}>{m.sheet.topic}</option>)}</select>}
   {page==='links'&&cross?.card&&<small>切换专题回到原图。{cross.card.up.length+cross.card.down.length<cross.paths.length?'组合投入或余下分支请查原图。':''}</small>}
   {loc&&loc.family!==sheet.topic&&<button onClick={()=>go(loc.family)}>看{loc.family}全图</button>}
   <button onClick={()=>search(term)}>查“{term.slice(0,12)}”原书</button>
  </div>}
  {info.mode==='sector'&&['chart','wiki'].includes(page)&&<FocusEvidence key={term+key} query={term} node={key} projectId={projectId} trace={trace}/>}
  {error&&<p role="alert">{error}</p>}
  {page==='compose'?<Compose go={go} parentRevision={investigation?sheet?.revision:undefined} key={title} topic={composeTopic} title={title} study={study} prior={prior} finish={finish} trace={trace} projectId={projectId}/>:sheet&&(
   page==='links'&&cross?.card?<Picture presentation={presentation} research={s=>{investigate({...s,owner:sheet.topic});tab('compose')}} key={'links'+term} sheet={cross.card} maps={maps} go={go} focus={term} search={search} trace={trace} projectId={projectId}/>:
   page==='wiki'?<Article query={term} key={sheet.topic+term} sheet={reading!} go={go} maps={maps} trace={trace} search={search} projectId={projectId}/>:
   page==='history'?<Versions d={sheet} finish={finish}/>:<Picture presentation={presentation} research={s=>{investigate(s);tab('compose')}} key={term+sheet.topic+(sheet.revision||'')} sheet={sheet} maps={maps} focus={sheet===focus?undefined:part?.label} go={go} search={search} trace={trace} projectId={projectId}/>
  )}
 </div>
}
