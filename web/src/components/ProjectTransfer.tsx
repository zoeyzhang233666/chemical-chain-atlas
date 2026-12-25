import {useEffect,useLayoutEffect,useRef,useState} from 'react';
import {ArrowRightLeft,BookOpen,Check,Database,Download,FileBox,FolderOpen,Search,Upload,X} from 'lucide-react';
import type {SourceRecord} from '../types';
import './transfer.css';

type Mode='pack'|'dump';
type Action='load'|'save';
type Details={format:Mode;action?:Action};
interface Progress {percent:number;message:string}
type Result={file?:string;id:string;name:string;duplicate?:boolean;renamed?:boolean;archived?:boolean;books?:number;reused?:number;counts:Record<string,number>;maps?:{versions:number;conflicts:number}};
const bridge=(window as Window&{atlasDesktop?:{
 transferProject?:(a:Action,f:Mode,id?:string,name?:string)=>Promise<Result|undefined>;
 stopTransfer:()=>void;
 onTransferProgress:(fn:(p:Progress)=>void)=>()=>void;
 vectors?:(action:string,value?:unknown)=>Promise<any>
}}).atlasDesktop;
export const canTransfer=!!bridge?.transferProject;
const canIndex=!!bridge?.vectors;
export function useIndexEnabled(){
 const [enabled,set]=useState(false);
 useEffect(()=>{
  if(!canIndex)return;
  let live=true;
  const reload=()=>{void bridge!.vectors!('config').then(c=>{if(live)set(!!c)}).catch(()=>{if(live)set(false)})};
  reload();window.addEventListener('atlas-index-changed',reload);
  return ()=>{live=false;window.removeEventListener('atlas-index-changed',reload)}
 },[]);
 return enabled
}
export const startTransfer=(format:Mode='pack',action?:Action)=>window.dispatchEvent(new CustomEvent<Details>('atlas-transfer',{detail:{format,action}}));
export const openVectors=(query?:string)=>window.dispatchEvent(new CustomEvent('atlas-vector',{detail:{query}}));
const errorMessage=(err:unknown)=>String(err instanceof Error?err.message:err).replace(/^Error invoking remote method '[^']+': (Error: )?/,'');
function Modal({title,busy,close,children}:{title:string;busy:boolean;close:()=>void;children:React.ReactNode}){
 const ref=useRef<HTMLDialogElement>(null);
 useLayoutEffect(()=>{const node=ref.current!;node.showModal();return ()=>node.close()},[]);
 return <dialog ref={ref} className="lib-shell lib-dialog move-dialog" onCancel={e=>{e.preventDefault();if(!busy)close()}} onKeyDown={e=>e.stopPropagation()}>
  <div className="lib-dialogtop"><span className="lib-kicker">CHEMCLOUD</span><strong>{title}</strong><span className="lib-grow"/>
   <button type="button" disabled={busy} aria-label="关闭" onClick={close} className="lib-btn"><X size={16}/>关闭</button>
  </div>
  <div className="lib-scroll move-content">{children}</div>
 </dialog>
}
export function TransferHost({project,projects,onLoad}:{projects:SourceRecord[];project:SourceRecord|null;onLoad:(id:string,archived:boolean)=>Promise<void>}){
 const [mode,select]=useState<Details>();
 const [query,open]=useState<string>();
 useEffect(()=>{
  const transfer=(e:Event)=>select((e as CustomEvent).detail);
  const vector=(e:Event)=>open((e as CustomEvent).detail.query||'');
  window.addEventListener('atlas-transfer',transfer);window.addEventListener('atlas-vector',vector);
  return ()=>{window.removeEventListener('atlas-transfer',transfer);window.removeEventListener('atlas-vector',vector)}
 },[]);
 if(query!==undefined&&canIndex)return <VectorDialog projects={projects.filter(p=>!p.archivedAt)} project={project} initial={query} close={()=>open(undefined)}/>;
 if(!mode||!canTransfer)return null;
 return <Move project={project} initial={mode} close={()=>select(undefined)} onLoad={onLoad}/>
}
function Move({project,onLoad,initial,close}:{project:SourceRecord|null;onLoad:(id:string,archived:boolean)=>Promise<void>;initial:Details;close:()=>void}){
 const [info,update]=useState<Progress>();
 const [error,say]=useState('');
 const [stopping,stop]=useState(false);
 const [format,choose]=useState(initial.format);
 const [result,complete]=useState<Result>();
 const active=useRef(false),started=useRef(false);
 const full=format==='pack';
 const busy=!!info;
 const [elapsed,time]=useState(0);
 useEffect(()=>{
  if(!busy)return;
  const start=Date.now();
  time(0);
  const timer=window.setInterval(()=>time(Math.floor((Date.now()-start)/1000)),1000);
  return ()=>window.clearInterval(timer)
 },[busy]);
 useEffect(()=>bridge!.onTransferProgress(update),[]);
 async function run(action:Action){
  if(active.current)return;
  active.current=true;say('');stop(false);complete(undefined);update({percent:0,message:'选择文件位置'});
  try{
   const r=await bridge!.transferProject!(action,format,project?.id,project?.name);
   if(!r)return;
   complete(r);
   if(action==='load'){
    window.dispatchEvent(new Event('atlas-sheets-updated'));
    await onLoad(r.id,!!r.archived)
   }
  }catch(e){say(errorMessage(e))}finally{active.current=false;update(undefined)}
 }
 useEffect(()=>{if(initial.action&&!started.current){started.current=true;void run(initial.action)}},[]);
 const count=(k:string)=>(result?.counts[k]||0).toLocaleString();
 return <Modal title="项目迁移" close={close} busy={busy}>
  <div className="move-switch">
   <button disabled={busy} aria-pressed={full} onClick={()=>{choose('pack');say('');complete(undefined)}}><FileBox/>项目整包 <small>.sagpack</small></button>
   <button disabled={busy} aria-pressed={!full} onClick={()=>{choose('dump');say('');complete(undefined)}}><Database/>仅 SAG 数据 <small>.dump</small></button>
  </div>
  {result?<section className="move-success" role="status">
   <h3><Check size={19}/>{result.file?'导出完成':result.duplicate?'已核对迁移包，项目已存在':'导入完成'}</h3>
   <strong>{result.name}</strong>
   <p>{count('documents')} 份文档 · {count('source_chunks')} 条切片 · {count('events')} 个事件 · {count('entities')} 个实体</p>
   <p>{count('event_entities')} 条事件关联 · {count('atlas_chunk_vectors')} 条语义索引</p>
   {full&&<p>{result.books??count('books')} 本原书 · {count('atlas_library_state')} 个图文专题 · {count('atlas_anchors')} 处原文定位</p>}
   {result.file?<small>{result.file}</small>:<>
     {result.renamed&&<small>同名项目已独立保存。原有项目不变。</small>}
     {result.duplicate&&<small>本机已有这份项目快照，保留本机修改。</small>}
     {result.archived&&<small>该项目已归档，勾选“归档”后可查看。</small>}
     {result.maps&&<small>复用 {result.reused} 本原书，新增 {result.maps.versions} 个图文版本。同名图文可在“图文版本”查看。</small>}
   </>}
  </section>:<>
   <div className="move-lead"><FolderOpen size={18}/><span>当前项目</span><strong>{project?.name||'尚未选择，可直接导入'}</strong></div>
   <ul className="move-items">
    <li><Database/><div><b>当前项目的 SAG 数据</b><small>文档、章节、切片、实体、事件、关系，含归档文档。保留已有向量，缺失时留空，无需配置模型。</small></div></li>
    {full?<><li><ArrowRightLeft/><div><b>共享产业链图与 Wiki</b><small>所有自建专题、各级深研、历史版本与公开资料。内置图文随应用提供。</small></div></li>
    <li><BookOpen/><div><b>共享原书库与当前项目的原文定位</b><small>全部 EPUB、图片与目录。导入时恢复阅读索引和证据位置，重复原书自动复用。</small></div></li></>:<li><FileBox/><div><b>PostgreSQL 自定义格式</b><small>适合研发入库，数据表位于 sag_project。App 仅导入由本功能生成的项目 DUMP。共享图文和 EPUB 请用项目整包。</small></div></li>}
   </ul>
   <small>{full?'换电脑时，在新电脑安装同版或兼容版本，直接导入这一个文件即可，无需先建项目。':'仅迁移当前项目。原有 JSON 和 CSV 导出仍在知识资产中。'} 同名项目独立保存，完全相同的迁移快照自动跳过。</small>
   <small>文件未加密，仅与可信人员分享。不含密钥、回收站或其他项目的 SAG 数据。</small>
  </>}
  {error&&<p role="alert" className="move-error">{error}</p>}
  {info?<div aria-live="polite" className="move-track">
   <div className="lib-row"><b className="lib-grow">{stopping?'正在停止并清理临时文件…':info.message}</b><strong>{info.percent}%</strong></div>
   <progress max={100} value={info.percent} aria-label="迁移进度"/>
   <div className="lib-row"><small className="lib-grow">已用 {Math.floor(elapsed/60)} 分 {elapsed%60} 秒 · 进度按阶段估算，恢复大项目的索引需要较长时间。</small>
    <button className="lib-btn" disabled={info.percent<1||info.percent>=98||stopping} onClick={()=>{stop(true);bridge!.stopTransfer()}}>停止迁移</button></div>
  </div>:<footer>
   {result?<button className="lib-btn hot" onClick={close}>完成</button>:<>
    <button className="lib-btn" onClick={()=>run('load')}><Upload size={15}/>{full?'导入项目整包':'导入 DUMP'}</button>
    <button className="lib-btn hot" disabled={!project||!!project.archivedAt} onClick={()=>run('save')}><Download size={15}/>{full?'导出项目整包':'导出 DUMP'}</button>
   </>}
  </footer>}
 </Modal>
}

type Config={base:string;model:string;revision:string;hasKey?:boolean;mcp:boolean};
type Job={id:string;includeLegacy:boolean;state:string;completed:number;target:number;initialReady:number;message:string};
type Stats={ready:number;total:number;legacy:number;missing:number;dims?:number};
type Hit={chunkId:string;title:string;heading:string;excerpt:string;score:number};
const vectors=(a:string,v?:unknown)=>bridge!.vectors!(a,v);
const silicon={base:'https://api.siliconflow.cn/v1',model:'BAAI/bge-m3',revision:'v1',mcp:false};
const local={base:'http://127.0.0.1:11434/v1',model:'bge-m3',revision:'v1',mcp:false};
const fmt=(n:number)=>n.toLocaleString('zh-CN');
export function VectorSettings({project}:{project:SourceRecord|null}){
 const enabled=useIndexEnabled();
 if(!canIndex)return null;
 return <div className="lib-shell vector-settings">
  <div className="lib-grow"><b>向量模型与语义检索</b><small>{enabled?'已配置 · 选择项目补建索引，或在知识资产中检索原文':'可选 · 选择服务和项目，先试 32 条，再用自己的话找原文。导入时不启动。'}</small></div>
  <button className="lib-btn" onClick={()=>openVectors()}>{enabled?'管理项目索引':project?'配置并选择项目':'配置向量模型'}</button>
 </div>
}
function VectorDialog({project,projects,initial,close}:{project:SourceRecord|null;projects:SourceRecord[];initial:string;close:()=>void}){
 const [conf,set]=useState<Config|null>(null);
 const [cfg,edit]=useState<Config>(silicon);
 const [key,type]=useState(''),[error,say]=useState(''),[message,inform]=useState('');
 const [busy,run]=useState(false),[loading,wait]=useState(true);
 const [stats,show]=useState<Stats>(),[job,update]=useState<Job>();
 const [q,query]=useState(initial),[hits,results]=useState<Hit[]>();
 const [id,pick]=useState(project&&!project.archivedAt?project.id:projects[0]?.id||'');
 const [include,expand]=useState(false),[options,configure]=useState(false);
 const [custom,customize]=useState(false);
 const scope=projects.find(p=>p.id===id);
 const active=job?.state==='running',here=job?.id===id;
 const dirty=!conf||cfg.base!==conf.base||cfg.model!==conf.model||cfg.revision!==conf.revision||key!==''||cfg.mcp!==conf.mcp;
 const savedKey=conf?.hasKey&&conf.base===cfg.base;
 const sf=cfg.base===silicon.base&&cfg.model===silicon.model;
 const serial=useRef(0);
 async function refresh(){
  const request=++serial.current;
  const r=id?await vectors('status',{project:id}):{counts:null,job:await vectors('progress')};
  if(request!==serial.current)return;
  show(r.counts);update(r.job);
  if(r.job?.id===id&&r.job.state==='running')expand(r.job.includeLegacy)
 }
 useEffect(()=>{
  let live=true;
  Promise.all([vectors('config'),vectors('progress')]).then(([c,j])=>{
   if(!live)return;
   if(c){set(c);edit(c);customize(c.base!==silicon.base&&c.base!==local.base)}
   configure(!c);update(j);
   if(!initial&&j?.state==='running'&&projects.some(p=>p.id===j.id))pick(j.id)
  }).catch(e=>say(errorMessage(e))).finally(()=>{if(live)wait(false)});
  return ()=>{live=false}
 },[]);
 useEffect(()=>{
  if(loading)return;
  void refresh().catch(e=>say(errorMessage(e)));
  return ()=>{serial.current++}
 },[id,loading,conf]);
 useEffect(()=>{
  if(!active)return;
  let live=true;
  const timer=setInterval(()=>void vectors('progress').then(j=>{if(!live)return;update(j);if(j?.state!=='running')return refresh()}).catch(e=>say(errorMessage(e))),1200);
  return ()=>{live=false;clearInterval(timer)}
 },[active,id]);
 function preset(c:Config,other=false){
  edit(c);customize(other);type('');say('');inform('');results(undefined)
 }
 const runningHere=active&&here;
 const ready=runningHere?job.initialReady+job.completed:stats?.ready||0;
 const pending=stats?Math.max(0,include?stats.total-ready:stats.missing-(runningHere?Math.max(0,ready-stats.ready):0)):0;
 async function act(action:string,trial=false){
  if(busy||loading)return;
  run(true);say('');inform('');
  try{
   if(action==='save'){
    const c=await vectors('save',{...cfg,key,keepKey:!key&&savedKey});
    set(c);edit(c);type('');window.dispatchEvent(new Event('atlas-index-changed'));show(undefined);results(undefined);configure(false);inform('已保存。选择项目后点“先试 32 条”开始，或先测试连接。')
   }else if(action==='disable'){
    await vectors('disable');window.dispatchEvent(new Event('atlas-index-changed'));set(null);type('');show(undefined);update(undefined);results(undefined);inform('已关闭并清除连接配置，已有索引保留。')
   }else if(action==='test'){
    const r=await vectors('test');inform('连接正常 · '+r.dims+' 维。仅发送了固定校验句。')
   }else if(action==='start'){
    if(!scope||!pending||dirty||active)return;
    const n=Math.min(trial?32:Infinity,pending);
    if(!window.confirm('为「'+scope.name+'」'+(trial?'试建':'建立')+'独立索引？\n\n'+conf!.model+' · '+conf!.revision+'\n'+conf!.base+'\n\n最多发送 '+fmt(n)+' 条切片的标题和正文（每条前 3000 字符）与固定校验句。'+(include?'包括已有旧向量的切片。':'跳过已有旧向量的切片。')+'原有向量不会被改写。请确认允许发送，费用以服务方为准。'))return;
    update(await vectors('start',{project:id,trial,cap:n,includeLegacy:include}))
   }else if(action==='pause'){await vectors('pause');await refresh()}
   else if(q.trim()&&!dirty&&ready&&scope){results(undefined);results(await vectors('search',{project:id,query:q.trim()}))}
  }catch(e){say(errorMessage(e))}finally{run(false)}
 }
 const blocked=busy||loading||active;
 return <Modal title="向量模型与语义检索" busy={busy} close={close}>
  <div className="vec-head"><b><i>1</i>向量服务</b><span className="lib-grow"/>{conf&&!options&&<button className="lib-btn" disabled={blocked} onClick={()=>act('test')}>测试连接</button>}
   {conf&&<button className="lib-btn" disabled={blocked} onClick={()=>{if(options)preset(conf,conf.base!==silicon.base&&conf.base!==local.base);configure(!options)}}>{options?'取消修改':'更改设置'}</button>}</div>
  {options?<fieldset className="vector-form" disabled={blocked}>
   <div className="vec-presets">
    <button aria-pressed={sf&&!custom} onClick={()=>preset(silicon)}>硅基流动</button>
    <button aria-pressed={!custom&&cfg.base===local.base} onClick={()=>preset(local)}>本地模型</button>
    <button aria-pressed={custom||(!sf&&cfg.base!==local.base)} onClick={()=>preset({...cfg,base:'',model:'',mcp:false},true)}>兼容 API</button>
   </div>
   {sf&&!custom?<small>BAAI/bge-m3 · 非 Pro 版，不自动切换付费模型。可用额度和限流以硅基流动账号为准。</small>:<div className="vector-pair">
    <label>服务地址<input value={cfg.base} onChange={e=>{type('');edit({...cfg,base:e.target.value})}} placeholder="https://…/v1"/></label>
    <label>嵌入模型<input value={cfg.model} onChange={e=>edit({...cfg,model:e.target.value})}/></label></div>}
   <label>API 密钥<input type="password" autoComplete="off" value={key} onChange={e=>type(e.target.value)} placeholder={savedKey?'已保存，留空不变':sf?'填入硅基流动密钥，仅保存在本机':'本机免密服务可留空'}/></label>
   <details><summary>高级设置 · {cfg.revision} · MCP {cfg.mcp?'已允许':'默认关闭'}</summary>
    <label>索引版本<input maxLength={64} value={cfg.revision} onChange={e=>edit({...cfg,revision:e.target.value})}/></label>
    <small>服务、模型或版本改变时单独建索引。换权重时请改版本名，切回原设置可复用旧索引。</small>
    <label className="lib-row"><input type="checkbox" checked={cfg.mcp} onChange={e=>edit({...cfg,mcp:e.target.checked})}/>允许 MCP 明确请求时发送查询词和校验句</label>
   </details>
   <footer>{conf&&<button className="lib-btn" onClick={()=>act('disable')}>关闭并清除配置</button>}
    <button className="lib-btn hot" disabled={!dirty||!cfg.model.trim()||!cfg.base.trim()||(sf&&!key.trim()&&!savedKey)} onClick={()=>act('save')}>保存配置</button></footer>
  </fieldset>:<small>{conf?conf.model+' · '+conf.revision+' · '+conf.base:'正在读取本机配置…'}</small>}
  {message&&<small role="status">{message}</small>}
  <div className="vec-head"><b><i>2</i>选择项目</b>
   <select aria-label="向量化项目" disabled={blocked||!projects.length} value={id} onChange={e=>{show(undefined);pick(e.target.value);expand(false);results(undefined);say('');inform('')}}>
    {!projects.length&&<option value="">请先导入项目</option>}{projects.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}
   </select>
  </div>
  {stats&&scope?<div className="vec-scope">
   <div className="vec-count"><span>有效切片<b>{fmt(stats.total)}</b></span><span>旧向量已保留<b>{fmt(stats.legacy)}</b></span><span>本版本已索引<b>{fmt(ready)}</b></span></div>
   <label><input type="checkbox" checked={include} disabled={blocked} onChange={e=>expand(e.target.checked)}/>也为已有旧向量的切片另建索引</label>
   <small>只新增，不覆盖。语义检索仅使用当前版本。{conf?'关闭窗口后任务继续，退出应用后可手动续建。':'保存配置后可试建，导入数据不会自动启动。'}</small>
   {active?<><progress max={job.target} value={job.completed} aria-label="切片向量化进度"/><footer><span className="lib-grow">{here?'本次 '+fmt(job.completed)+' / '+fmt(job.target):'正在处理其他项目'}</span><button className="lib-btn" disabled={busy} onClick={()=>act('pause')}>暂停任务</button></footer></>:
    <footer><span className="lib-grow">待处理 {fmt(pending)} 条</span>
     <button className="lib-btn" disabled={blocked||dirty||!pending} onClick={()=>act('start',true)}>先试 32 条</button>
     <button className="lib-btn hot" disabled={blocked||dirty||!pending} onClick={()=>act('start')}>{ready?'继续补建':'后台建立索引'}</button></footer>}
  </div>:<small>{scope?'正在核对这个项目的切片，未调用模型。':'只支持未归档的项目。'}</small>}
  {here&&job?.message&&<small className={job.state==='error'?'move-error':''}>{job.message}</small>}
  {error&&<p role="alert" className="move-error">{error}</p>}
  <div className="vec-head"><b><i>3</i>查找相近原文</b><small>也可从“知识资产”进入</small></div>
  <form className="lib-row" onSubmit={e=>{e.preventDefault();void act('search')}}>
   <input className="lib-grow" maxLength={200} aria-label="语义检索词" value={q} onChange={e=>{query(e.target.value);results(undefined)}} placeholder="例如，哪些因素影响钛白粉的供给？"/>
   <button className="lib-btn" disabled={busy||dirty||!scope||!q.trim()||!ready}><Search size={15}/>语义检索</button>
  </form>
  <small>仅发送查询词和校验句给所选服务。点结果可溯源，不生成回答。</small>
  {hits?.map(hit=><button key={hit.chunkId} className="vector-hit" onClick={()=>{close();window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'trace',trace:{chunkId:hit.chunkId,label:hit.title}}}))}}>
   <b>{hit.title}　{hit.heading}</b><small>{hit.excerpt}</small></button>)}
  {hits?.length===0&&<small>暂未找到可用切片。</small>}
 </Modal>
}
