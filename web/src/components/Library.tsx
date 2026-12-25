import {createElement,Fragment,useEffect,useLayoutEffect,useMemo,useRef,useState,type ReactNode} from 'react';
import {BookOpen,LibraryBig,Upload,Search,ArrowLeft,ArrowRight,Download,Network,X,ChevronRight} from 'lucide-react';
import './library.css';
import {api as sag} from '../lib/api';
import type {AtlasMention,EntityDetailRecord,EventDetailRecord} from '../types';
import {TextResults} from './MentionDialog';
import {Panorama,ChainLabel} from './Panorama';

const base='/api/library';
type Anchor={book:string;seq:number;lo?:number;hi?:number;target?:string;chunk?:string};
type Trace={eventId?:string;entityIds?:string[];entityId?:string;chunkId?:string;otherId?:string;label?:string};
type Panel={view:'sag';kind:'event'|'entity';term:string;projectId?:string}|{view:'trace';trace:Trace}|{view:'read';at:Anchor}|{view:'search';term:string;chunk?:string;book?:string}|{view:'chain';term:string;nodeKey?:string;projectId?:string};
type Book={id:string;title:string;author:string;original:string;bytes:string;chapters:number;images:number;linked:number};
type Result=Anchor&{reason?:string;terms?:string[];figures?:{asset?:string;alt?:string;cells?:string[][]}[];before:string;after:string;title:string;chapter:string;match:string};
type Tree=string|{tag:string;attrs:Record<string,string>;children:Tree[]};
type Desktop={copyLibrary?:(text:string)=>Promise<void>;exportLibrary?:(kind:string,id:string)=>Promise<string>;libraryBusy?:(flag:boolean)=>void};
const desktop=(window as Window&{atlasDesktop?:Desktop}).atlasDesktop;
const copyText=(s:string)=>desktop?.copyLibrary?desktop.copyLibrary(s):navigator.clipboard.writeText(s);
const open=(panel:Panel)=>window.dispatchEvent(new CustomEvent('atlas-library',{detail:panel}));
const errorText=(e:unknown)=>e instanceof Error?e.message:String(e);
const fail=(e:unknown)=>window.alert(errorText(e));
async function request<T=any>(path:string,body?:unknown,method?:string):Promise<T>{
 const file=body instanceof File;
 const res=await fetch(base+path,{method:method||(body?'POST':'GET'),headers:body?{'Content-Type':file?'application/epub+zip':'application/json'}:{},body:file?body:body?JSON.stringify(body):undefined});
 const v=await res.json().catch(()=>null);if(!res.ok||!v)throw Error(v?.error?.message||v?.message||'无法读取，请检查本地服务');return v
}
function useLoad<T=any>(path:string,body?:unknown,rev=0){
 const key=JSON.stringify([path,body,rev]);
 const [data,set]=useState<{key:string;value?:T;error?:string}>({key:''});
 useEffect(()=>{let active=true;if(path)void request<T>(path,body).then(value=>{if(active)set({key,value})}).catch(e=>{if(active)set({key,error:errorText(e)})});return()=>{active=false}},[key]);
 return data.key===key?data:{key}
}
function Empty({error}:{error?:string}){return <p className="lib-empty" role="status">{error||'正在读取…'}</p>}
async function save(kind:string,id=''){
 if(!desktop?.exportLibrary)throw Error('请在桌面版导出原书及资料包');
 const target=await desktop.exportLibrary(kind,id);if(target)window.alert('已导出至 '+target)
}
export function Entry({term,nodeKey,projectId,trace,chain=false,children}:{term?:string;nodeKey?:string;projectId?:string;trace?:Trace;chain?:boolean;children?:ReactNode}){
 return <button type="button" className="lib-action" onClick={e=>{e.stopPropagation();open(trace?{view:'trace',trace}:chain?{view:'chain',term:term||'丙烯',nodeKey,projectId}:{view:'search',term:term||''})}}>
 {chain?<Network size={14}/>:<BookOpen size={14}/>}{children||(chain?nodeKey?"查看链图":<ChainLabel term={term}/>:trace?'原书溯源':'查原书')}</button>
}
function Modal({children,close,heading}:{children:ReactNode;close:()=>void;heading:string}){
 const dialog=useRef<HTMLDialogElement>(null);
 useLayoutEffect(()=>{const d=dialog.current!;d.showModal();return()=>d.close()},[]);
 function dismiss(){
  const current=dialog.current;
  if(current?.querySelector('.pn-compose[aria-busy=true]')&&!window.confirm('图文仍在生成。停止并关闭会放弃本次编写，确定关闭吗？'))return;
  close()
 }
 return <dialog ref={dialog} className={`lib-shell lib-dialog ${heading.includes("Wiki")?"is-map":""}`} onCancel={e=>{e.preventDefault();dismiss()}} onKeyDown={e=>e.stopPropagation()}>
  <div className="lib-dialogtop"><span className="lib-kicker">CHEMCLOUD</span><strong>{heading}</strong><button aria-label="关闭" className="lib-btn" onClick={dismiss}><X size={16}/> 关闭</button></div>
  {children}</dialog>
}
function Related({term,kind,projectId}:{term:string;kind:'event'|'entity';projectId?:string}){
 const [stack,move]=useState<Pick<AtlasMention,'kind'|'id'|'title'>[]>([]);
 const current=stack.at(-1);
 const [error,say]=useState('');
 const [record,set]=useState<EntityDetailRecord|EventDetailRecord>();
 const visit=(hit:Pick<AtlasMention,'kind'|'id'|'title'>)=>{
  if(hit.kind==='chunk')open({view:'trace',trace:{chunkId:hit.id,label:hit.title}});
  else {set(undefined);move(s=>[...s,hit])}
 };
 useEffect(()=>{
  if(!current)return;
  const controller=new AbortController();
  const req=current.kind==='event'?sag.getEvent(current.id,controller.signal):sag.getEntity(current.id,100,controller.signal);
  say('');
  void req.then(r=>{if(!controller.signal.aborted)set(r)}).catch(e=>{if(!controller.signal.aborted)say(errorText(e))});
  return ()=>controller.abort()
 },[current]);
 const entity=record&&'entity'in record?record:undefined;
 const story=record&&'event'in record?record:undefined;
 return <>
  <div className="mention-layout pn-sag" style={{display:current?'none':'flex'}}>
   <TextResults term={term} includeEntities projectId={projectId} initialKind={kind} onOpen={visit}/>
  </div>
  {current&&<div className="pn-scroll"><div className="pn-compose">
   <div className="lib-row"><button className="lib-btn" onClick={()=>{set(undefined);move(s=>s.slice(0,-1))}}><ArrowLeft size={15}/>返回</button>
    <Entry trace={current.kind==='entity'?{entityId:current.id,label:current.title}:{eventId:current.id,label:current.title}}/>
    {entity&&<Entry chain term={entity.entity.name} projectId={projectId}/>}
   </div>
   <h2>{current.title}</h2>
   {!record&&<Empty error={error}/>}
   {entity&&<><strong>{entity.entity.type}　{entity.entity.sourceName}</strong><p>{entity.entity.description}</p>
   <h3>该实体关联事件 · {entity.entity.eventCount}</h3>
   {entity.events.map(e=><button key={e.id} className="mention-result" onClick={()=>visit({id:e.id,title:e.title,kind:'event'})}><strong>{e.title}</strong><span>{e.summary}</span></button>)}
   {entity.events.length<entity.entity.eventCount&&<button className="lib-btn" onClick={()=>open({view:'sag',term:entity.entity.name,projectId,kind:'event'})}>按名称检索更多事件</button>}</>}
   {story&&<><strong>{story.document?.title}</strong><p>{story.event.summary}</p>
    {story.event.content!==story.event.summary&&<p style={{whiteSpace:'pre-wrap'}}>{story.event.content}</p>}
    <div className="lib-row" style={{flexWrap:'wrap'}}>{story.entities.map(e=><button key={e.id} className="lib-btn" onClick={()=>visit({kind:'entity',id:e.id,title:e.name})}>{e.name}</button>)}</div></>}
  </div></div>}
 </>
}

export function LibraryHost(){
 const [stack,set]=useState<Panel[]>([]);
 useEffect(()=>{const fn=(e:Event)=>set(a=>[...a,(e as CustomEvent<Panel>).detail]);window.addEventListener('atlas-library',fn);const reset=()=>set([]);window.addEventListener('atlas-close-library',reset);return()=>{window.removeEventListener('atlas-library',fn);window.removeEventListener('atlas-close-library',reset)}},[]);
 return <>{stack.map((x,i)=>{
 const close=()=>set(a=>a.slice(0,i));
 return <Modal key={i} close={close} heading={({sag:x.view==='sag'?'实体与事件 · '+x.term:'',trace:'知识溯源',read:'原书阅读',search:x.view==='search'&&x.chunk?'选择正确的原文':'跨书全文检索',chain:'产业链与 Wiki'})[x.view]}>
  {x.view==='sag'?<Related {...x}/>:x.view==='read'?<Reader initial={x.at} close={x.at.chunk?()=>set(a=>a.slice(0,Math.max(0,i-1))):close}/>:x.view==='search'?<Shelf initial={x.term} fixing={x.chunk} filter={x.book} embedded/>:x.view==='trace'?<Origins trace={x.trace}/>:<Panorama nodeKey={x.nodeKey} initial={x.term} projectId={x.projectId} search={term=>open({view:'search',term})} trace={(eventId,label)=>open({view:'trace',trace:{eventId,label}})}/>}
 </Modal>})}</>
}
const updated=()=>window.dispatchEvent(new Event('atlas-books-changed'));
function revision(){
 const [rev,set]=useState(0);useEffect(()=>{const fn=()=>set(n=>n+1);window.addEventListener('atlas-books-changed',fn);return()=>window.removeEventListener('atlas-books-changed',fn)},[]);return rev
}
function excerpt(s:string,terms?:string[]){
 const words=terms?.filter(t=>t.length>0).sort((a,b)=>b.length-a.length);
 if(!words?.length)return s;
 const re=new RegExp('('+words.map(t=>t.replace(/[.*+?^${}()|[\]\\]/g,'\\$&')).join('|')+')','gi');
 return s.split(re).map((v,i)=>i%2?<mark className="lib-reason-word" key={i}>{v}</mark>:v)
}
function SearchHits({query,book,fixing,mode}:{query:string;book:string;fixing?:string;mode:'smart'|'exact'}){
 const [offset,set]=useState(0),[picture,show]=useState('');
 const trim=(s:string)=>s.replace(/[\t \u3000]*[\r\n]+[\s\u3000]*/gu,'\n');
 const {value:v,error}=useLoad<{rows:Result[];next:number|null;scope?:string}>('/search',{query,mode,book:book||undefined,offset,limit:30,illustrated:true},revision());
 const list=useRef<HTMLDivElement>(null);
 useEffect(()=>{if(list.current)list.current.scrollTop=0},[offset]);
 return <><div className="lib-row lib-pages"><b>{mode==='smart'?'相关原文':'精确原文'}</b><span>{v?.scope&&<em className="lib-criteria">{v.scope}</em>}{v?.rows.length?`第 ${offset+1}–${offset+v.rows.length} 处${v.next?' · 还有更多':''}`:'按正文位置检索'}</span>
  <button className="lib-btn" disabled={!offset} onClick={()=>set(offset-30)}>上一批</button><button className="lib-btn" disabled={!v?.next} onClick={()=>v?.next&&set(v.next)}>下一批</button></div>
  <div className="lib-scroll" ref={list}>{!v?<Empty error={error}/>:!v.rows.length?<p className="lib-empty">没有找到可检索的正文。可尝试较短的词，或直接阅读原图。</p>:v.rows.map((x,i)=>
  <div key={i} className="lib-hit"><button className="lib-result" onClick={()=>open({view:'read',at:{...x,chunk:fixing}})}>
   <span className="lib-row"><b>{x.title}</b><span>{x.chapter}</span>{x.reason&&<small className="lib-match-reason">{x.reason}</small>}<small>第 {x.seq+1} 节</small><ChevronRight size={15}/></span>
   <span className="lib-preview">{excerpt(trim(x.before).trimStart(),x.terms)}<mark>{x.match}</mark>{excerpt(trim(x.after).trimEnd(),x.terms)}</span>
  </button>
  {!!x.figures?.length&&<div className="lib-figures">{x.figures.map((f,j)=>f.asset?
    <button key={j} title="放大附近原图" onClick={()=>show(base+'/'+x.book+'/file/'+f.asset)}>
    <img loading="lazy" alt={f.alt||'附近原图'} src={base+'/'+x.book+'/file/'+f.asset}/><span>放大原图</span></button>:
    <div key={j}><table onClick={()=>open({view:'read',at:{...x,chunk:fixing}})}><tbody>{f.cells?.map((row,k)=><tr key={k}>{row.map((cell,n)=><td key={n}>{cell}</td>)}</tr>)}</tbody></table><small>表格节选 · 点击阅读完整表格</small></div>)}</div>}
  </div>)}</div>{picture&&<Modal heading="原书插图" close={()=>show('')}><div className="lib-scroll lib-zoom"><img src={picture} alt="原书插图" onClick={()=>show('')}/></div></Modal>}</>
}
function Bindings({books}:{books:Book[]}){
 const {value,error}=useLoad('/documents',undefined,revision());
 const [busy,setBusy]=useState(''),[query,setQuery]=useState(''),[chosen,choose]=useState<Record<string,string>>({});
 async function execute(p:string,b:any){
  setBusy('正在核对原书文字…');try{const r=await request(p,b);updated();setBusy(p==='/detach'?'已解除本篇文档的关联':'本次检查 '+r.scanned+' 条，定位 '+r.mapped+' 条')}catch(e){setBusy(errorText(e))}
 }
 if(!value)return <Empty error={error}/>;
 return <><div className="lib-row"><input className="lib-grow" placeholder="筛选 SAG 文档或项目" value={query} onChange={e=>setQuery(e.target.value)}/>
 <button className="lib-btn" disabled={busy.startsWith('正在')} onClick={()=>execute('/match',{})}>补匹配未定位切片</button></div>
 <small>自动核对同名书与唯一原文。不同版本请指定原书。解除关联会清除这篇文档的位置记录，不会修改 SAG 内容。</small>
 <div role="status">{busy}</div><div className="lib-scroll">{value.rows.filter((d:any)=>(d.title+d.project).includes(query)).map((d:any)=>{
  const sel=chosen[d.id]??d.book??'';
  return <div className="lib-binding" key={d.id}><div><b>{d.title}</b><small>{d.project} · 已定位 {d.linked} / {d.chunks} · {d.kind==='manual'?'手动指定':d.kind==='off'?'已停用':d.book?'自动关联':'待补原书'}</small></div>
  <select value={sel} aria-label={'关联原书 '+d.title} onChange={e=>choose({...chosen,[d.id]:e.target.value})}><option value="">选择对应的原书版本</option>{books.map(b=><option key={b.id} value={b.id}>{b.title} · {b.id.slice(0,7)}</option>)}</select>
  <button className="lib-btn" disabled={!sel||busy.startsWith('正在')} onClick={()=>{if(!d.book||sel===d.book||confirm('改用另一版本并重新定位？旧版本位置将被替换。'))void execute('/match',{doc:d.id,book:sel,force:true})}}>指定并匹配</button>
  {d.book&&<button className="lib-btn" onClick={()=>confirm('解除此文档的所有原书位置并暂停自动匹配？')&&execute('/detach',{doc:d.id})}>解除</button>}</div>
 })}</div></>
}
type Listing={books:Book[]};
let recent:{list:Listing;time:number}|undefined;
let inFlight:Promise<Listing>|undefined;
window.addEventListener('atlas-books-changed',()=>{recent=undefined;inFlight=undefined});
function useShelf(){
 const rev=revision();
 const [data,show]=useState<Listing|undefined>(()=>recent?.list);
 const [error,say]=useState('');
 useEffect(()=>{
  let live=true;
  say('');
  // Revalidate the cheap list on entry, including changes made from another window.
  void request<Listing>('/shelf').then(list=>{
   if(!live)return;
   const previous=recent?.list.books||[];
   const same=previous.length===list.books.length&&list.books.every((b,i)=>b.id===previous[i]?.id);
   if(same&&recent&&Date.now()-recent.time<30000){show(recent.list);return}
   show(list);
   if(!list.books.length)return;
   const check=inFlight??=request<Listing>('?');
   void check.then(value=>{
    if(inFlight===check){recent={list:value,time:Date.now()};inFlight=undefined}
    if(live)show(value)
   },()=>{if(inFlight===check)inFlight=undefined;if(live)say('关联数暂时无法核对')})
  }).catch(e=>{if(live){show(undefined);say(errorText(e))}});
  return()=>{live=false}
 },[rev]);
 return {value:data,error}
}
export function Shelf({initial='',filter='',fixing,embedded=false}:{initial?:string;filter?:string;fixing?:string;embedded?:boolean}){
 const {value:data,error:err}=useShelf();
 const [mode,choose]=useState<'smart'|'exact'>(fixing?'exact':'smart');
 const [input,setInput]=useState(initial),[query,submit]=useState(initial),[book,select]=useState(filter),[manage,toggle]=useState(false);
 const [msg,status]=useState(''),[busy,working]=useState(false);
 const pick=useRef<HTMLInputElement>(null);
 const books=data?.books||[];
 async function upload(files:File[]){
  if(!files.length)return;
  working(true);desktop?.libraryBusy?.(true);let saved=0,duplicates=0,linked=0;
  const errors:string[]=[];
  try{for(const [i,file] of files.entries()){
    status(`导入 ${i+1} / ${files.length}　${file.name}`);
    try{const r=await request('/import?name='+encodeURIComponent(file.name),file);
     if(r.duplicate)duplicates++;else saved++;
     linked+=r.mapped||0;if(r.warning)errors.push(file.name+' '+r.warning)
    }catch(e){errors.push(file.name+' '+errorText(e))}
    updated()
  }}finally{working(false);desktop?.libraryBusy?.(false)}
  status(`新增 ${saved} 本 · 已有 ${duplicates} 本 · 本次定位 ${linked} 条${errors.length?'　'+errors.join(' / '):''}`)
 }
 async function remove(b:Book){
  if(!confirm('移除《'+b.title+'》的库内副本、全文索引和原书关联？外部原件和 SAG 数据不变。'))return;
  await request('/'+b.id,undefined,'DELETE');if(book===b.id)select('');updated()
 }
 return <section className="lib-shell lib-page">
  <div className="lib-row lib-header"><LibraryBig size={22}/><h2>原书库</h2><small className="lib-grow">{books.length} 本 · 独立于 SAG 项目</small>
   {!embedded&&<><button className="lib-btn" onClick={()=>toggle(!manage)}>{manage?'返回书库':'管理关联'}</button>
    <button className="lib-btn" disabled={busy} onClick={async()=>{working(true);status('正在导出原书、链图、Wiki 和位置索引…');try{await save('all');status('')}catch(e){status(errorText(e))}finally{working(false)}}}><Download size={14}/>导出阅读资料</button></>}
   <input type="file" hidden multiple accept=".epub,application/epub+zip" ref={pick} onChange={e=>{void upload(Array.from(e.target.files||[]));e.target.value=''}}/>
   <button className="lib-btn hot" disabled={busy} onClick={()=>pick.current?.click()}><Upload size={15}/>导入 EPUB</button>
  </div>
  {msg&&<div role="status" className="lib-msg">{msg}</div>}
  {manage?<Bindings books={books}/>:<>
  <form className="lib-row" onSubmit={e=>{e.preventDefault();submit(input.trim())}}>
    <select aria-label="检索范围" value={book} onChange={e=>select(e.target.value)}><option value="">全部原书</option>{books.map(b=><option key={b.id} value={b.id}>{b.title} · {b.id.slice(0,7)}</option>)}</select>
    <input className="lib-grow" value={input} maxLength={160} placeholder={mode==='smart'?'例如，钛白粉的需求、纯碱价格影响因素…':'原文词句、化学式、工艺名称…'} aria-label="原书全文检索"  onChange={e=>setInput(e.target.value)}/>
    <div className="lib-match-switch" role="group" aria-label="匹配方式">
     <button type="button" aria-pressed={mode==='smart'} onClick={()=>choose('smart')}>模糊匹配</button>
     <button type="button" aria-pressed={mode==='exact'} onClick={()=>choose('exact')}>精确匹配</button>
    </div>
    <button className="lib-btn hot" type="submit"><Search size={15}/>全文检索</button>
    {query&&<button type="button" className="lib-btn" onClick={()=>{submit('');setInput('')}}>回书架</button>}
  </form>
  {fixing&&<small>找到证据后打开章节，选中完整原文，再确认关联。</small>}
  {query?<SearchHits key={query+'#'+book+mode} mode={mode} query={query} book={book} fixing={fixing}/>:!data?<Empty error={err}/>:<>
  <div className="lib-row lib-pages"><b>已保存的原书</b><span>按导入时间排列</span><button className="lib-btn" onClick={()=>open({view:'chain',term:'丙烯'})}><Network size={15}/>产业链与 Wiki</button></div>
  <div className="lib-scroll">
  {!books.length&&<div className="lib-empty"><BookOpen size={36}/><h2>从第一本 EPUB 开始</h2>导入后即可全文检索、查看图片和阅读章节。已有 SAG 文档会自动尝试定位。</div>}
  {books.filter(b=>!book||b.id===book).map(b=><div className="lib-book" key={b.id}>
    <button className="lib-booktitle" onClick={()=>open({view:'read',at:{book:b.id,seq:Math.min(b.chapters-1,Number(localStorage.getItem('read:'+b.id))||0),chunk:fixing}})}>
     <span className="lib-icon"><BookOpen size={21}/></span><div><b>{b.title}</b><small>{b.author} · {b.chapters} 节 · {b.images} 幅图 · {(Number(b.bytes)/1048576).toFixed(1)} MB</small><small>{b.original} · {b.id.slice(0,7)}</small></div>
    </button><small>{b.linked==null?(err||'正在核对关联…'):b.linked+' 处关联'}</small>
    <button className="lib-btn" onClick={()=>{open({view:'read',at:{book:b.id,seq:0,chunk:fixing}})}}>阅读</button>
    {!fixing&&<><button className="lib-btn" onClick={()=>save('book',b.id).catch(fail)}>导出</button><button className="lib-btn" onClick={()=>remove(b).catch(fail)}>移除</button></>}
   </div>)}
  </div></>}
  </>}
 </section>
}
function Origins({trace}:{trace:Trace}){
 const [offset,set]=useState(0);
 const {value:v,error}=useLoad('/trace',{...trace,offset},revision());
 async function change(chunk:string,mode:string){
  if(mode==='block'&&!confirm('取消此定位并阻止重复自动关联？可随时重试。'))return;
  await request('/correct',{chunk,mode});updated()
 }
 return <div className="lib-page"><div className="lib-row"><b className="lib-grow">{trace.label||'原文证据'} {v?'· '+v.total+' 个出处':''}</b><button className="lib-btn" disabled={offset===0} onClick={()=>set(offset-30)}>上一批</button><button className="lib-btn" disabled={!v||v.total<=offset+30} onClick={()=>set(offset+30)}>下一批</button></div>
  <small>先列出已定位证据。同一事件中的多个实体只表示共同参与，方向以原文为准。</small>
  <div className="lib-scroll" key={offset}>
  {!v?<Empty error={error}/>:!v.total?<p className="lib-empty">暂无可见的切片来源。</p>:v.rows.map((r:any)=>
   <section className="lib-evidence" key={r.chunk}><div className="lib-row"><b>{r.title||r.document}</b><span>{r.chapter||r.heading}</span><small>{r.method?({manual:'手动定位',anchor:'原书坐标',exact:'原文匹配',entry:'条目标题与字段原文',chapter:'章节消歧'} as any)[r.method]:r.ignored?'已取消':'未可靠定位'}</small></div>
   <div className="lib-preview">{r.excerpt}</div>
   <div className="lib-row">{r.book&&<button className="lib-btn hot" onClick={()=>open({view:'read',at:{...r,chunk:undefined}})}>查看原书位置</button>}
   <button className="lib-btn" onClick={()=>open({view:'search',term:r.excerpt.replace(/\[IMG:[^\]]+\]/ig,'').trim().slice(0,12),chunk:r.chunk})}>{r.book?'修正位置':'查找并关联'}</button>
   <button className="lib-btn" onClick={()=>change(r.chunk,r.book?'block':'retry').catch(fail)}>{r.book?'取消定位':'重新匹配'}</button>
   <small className="lib-grow">{r.fact}</small></div></section>)}
  </div></div>
}

function Reader({initial,close}:{initial:Anchor;close:()=>void}){
 const [at,go]=useState(initial),[zoom,setZoom]=useState(''),[show,toggle]=useState(true),[size,setSize]=useState(18);
 const [range,select]=useState<{lo:number;hi:number;text:string}>(),[info,tell]=useState('');
 const {seq,book,lo=-1,hi=-1,target}=at;
 const {value:toc,error:te}=useLoad('/'+book+'/toc'),{value:ch,error}=useLoad('/'+book+'/section/'+seq);
 const page=useRef<HTMLElement>(null),pane=useRef<HTMLDivElement>(null);
 function jump(seq:number,target?:string){select(undefined);tell('');go({seq,book,target})}
 const content=useMemo(()=>{
  let offset=0;
  function node(item:Tree,i:number):ReactNode{
   if(typeof item==='string'){
    const start=offset;offset+=item.length;
    if(start>=hi||offset<=lo)return item;
    const a=Math.max(0,lo-start),b=Math.min(item.length,hi-start);
    return <Fragment key={i}>{item.slice(0,a)}<mark>{item.slice(a,b)}</mark>{item.slice(b)}</Fragment>
   }
   const {attrs:a,tag,children}=item,props:any={key:i,'data-point':a.anchor};
   if(tag==='img'){
    const src=a.asset?base+'/'+book+'/file/'+a.asset:undefined;
    return <img key={i} data-point={a.anchor} alt={a.alt} src={src} loading="lazy" onClick={()=>src&&setZoom(src)}/>
   }
   if(a.to!==undefined)Object.assign(props,{href:'#',onClick:(e:Event)=>{e.preventDefault();jump(Number(a.to),a.target)}});
   if(a.rowspan)props.rowSpan=Number(a.rowspan);
   if(a.colspan)props.colSpan=Number(a.colspan);
   const el=createElement(tag,props,['hr','br','col'].includes(tag)?undefined:children.map(node));
   return tag==='table'?<div className="lib-table" key={i}>{el}</div>:el
  }
  return ch?.tree.map(node)
 },[ch,book,lo,hi]);
 useLayoutEffect(()=>{
  if(!ch||!page.current)return;
  localStorage.setItem('read:'+book,String(seq));
  const anchor=target?Array.from(page.current.querySelectorAll<HTMLElement>('[data-point]')).find(e=>e.dataset.point===target):page.current.querySelector('mark');
  if(pane.current)pane.current.scrollTop=0;
  anchor?.scrollIntoView({block:'center'});
  const images=Array.from(page.current.querySelectorAll('img'));
  const focus=()=>anchor?.scrollIntoView({block:'center'});
  const done=()=>images.forEach(img=>img.removeEventListener('load',focus));
  if(anchor)images.forEach(img=>img.addEventListener('load',focus));
  const p=pane.current;p?.addEventListener('wheel',done,{once:true});
  return ()=>{done();p?.removeEventListener('wheel',done)}
 },[ch,at]);
 function capture(){
  const s=window.getSelection();const el=page.current;
  if(!el||!s?.rangeCount||s.isCollapsed)return select(undefined);
  const r=s.getRangeAt(0);if(!el.contains(r.commonAncestorContainer))return select(undefined);
  const before=document.createRange();before.selectNodeContents(el);before.setEnd(r.startContainer,r.startOffset);
  const lo=before.toString().length,text=r.toString();
  select(text.trim()?{lo,hi:lo+text.length,text}:undefined);tell('')
 }
 async function useSelection(){
  if(!range)return;
  const epub={book,seq,lo:range.lo,hi:range.hi};
  if(initial.chunk){
   if(!confirm('将这条切片关联到所选文字？\n'+range.text.slice(0,180)))return;
   await request('/correct',{mode:'pin',chunk:initial.chunk,anchor:epub});updated();close()
  }else{
   await copyText(JSON.stringify({content:range.text,epub}));tell('已复制原文及位置')
  }
 }
 if(!toc)return <Empty error={te}/>;
 return <div className="lib-page"><div className="lib-row">
  <button className="lib-btn" onClick={()=>toggle(!show)}>目录</button><b className="lib-grow lib-cut" title={toc.title}>{toc.title}</b>
  <button className="lib-btn" onClick={()=>open({view:'search',term:'',book})}><Search size={14}/>搜本书</button>
  <button className="lib-btn" onClick={()=>setSize(Math.max(size-2,14))}>A−</button><button className="lib-btn" onClick={()=>setSize(Math.min(size+2,32))}>A+</button>
  <button className="lib-btn" disabled={!seq} onClick={()=>jump(seq-1)}><ArrowLeft size={14}/></button>
  <small>{seq+1} / {toc.sections.length}</small><button className="lib-btn" disabled={seq+1>=toc.sections.length} onClick={()=>jump(seq+1)}><ArrowRight size={14}/></button>
 </div>
 <div className="lib-reader">
 {show&&<nav>{toc.toc.map((t:any,i:number)=><button key={i} className={t.seq===seq?'current':''} onClick={()=>jump(t.seq,t.target)}>{t.label}</button>)}
 <details open={!toc.toc.length}><summary>全部章节与附页</summary>{toc.sections.map((t:any)=><button className={t.seq===seq?'current':''} key={t.seq} onClick={()=>jump(t.seq)}>{t.seq+1}　{t.title}</button>)}</details></nav>}
 <div ref={pane} className="lib-scroll"><div className="lib-caption">{ch?.title}</div>
 {ch?<article ref={page} onMouseUp={capture} onKeyUp={capture} style={{fontSize:size}}>{content}</article>:<Empty error={error}/>}</div>
 </div>
 <div className="lib-row"><small className="lib-grow">{info||(range?'已选 '+range.text.length+' 字':initial.chunk?'请拖选支持这条切片的原文':'点图放大 · 拖选文字可复制原文和位置，供后续 SAG 导入')}</small>
 <button className="lib-btn" disabled={!range} onMouseDown={e=>e.preventDefault()} onClick={()=>useSelection().catch(fail)}>{initial.chunk?'确认关联所选文字':'复制原文与坐标'}</button></div>
 {zoom&&<Modal heading="原书插图" close={()=>setZoom('')}><div className="lib-scroll lib-zoom"><img src={zoom} alt="原书插图" onClick={()=>setZoom('')}/></div></Modal>}</div>
}
