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
export function TransferHost({project,onLoad}:{project:SourceRecord|null;onLoad:(id:string,archived:boolean)=>Promise<void>}){
 const [mode,select]=useState<Details>();
 const [query,open]=useState<string>();
 useEffect(()=>{
  const transfer=(e:Event)=>select((e as CustomEvent).detail);
  const vector=(e:Event)=>open((e as CustomEvent).detail.query||'');
  window.addEventListener('atlas-transfer',transfer);window.addEventListener('atlas-vector',vector);
  return ()=>{window.removeEventListener('atlas-transfer',transfer);window.removeEventListener('atlas-vector',vector)}
 },[]);
 if(query!==undefined&&canIndex)return <VectorDialog project={project} initial={query} close={()=>open(undefined)}/>;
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
type Job={id:string;state:string;completed:number;target:number;initialReady:number;message:string};
type Stats={ready:number;total:number;legacy:number;dims?:number};
type Hit={chunkId:string;title:string;heading:string;excerpt:string;score:number};
const vectors=(a:string,v?:unknown)=>bridge!.vectors!(a,v);
export function VectorSettings({project}:{project:SourceRecord|null}){
 if(!canIndex)return null;
 return <div className="lib-shell vector-settings">
  <div className="lib-grow"><b>向量模型与语义检索</b><small>可选，用不同说法查找相近原文。导入和迁移都无需开启。</small></div>
  <button className="lib-btn" onClick={()=>openVectors()}>{project?'配置与索引':'配置模型'}</button>
 </div>
}
function VectorDialog({project,initial,close}:{project:SourceRecord|null;initial:string;close:()=>void}){
 const [conf,set]=useState<Config|null>(null);
 const [cfg,edit]=useState<Config>({base:'http://127.0.0.1:11434/v1',model:'bge-m3',revision:'v1',mcp:false});
 const [key,type]=useState(''),[error,say]=useState(''),[message,inform]=useState('');
 const [busy,run]=useState(false),[loading,wait]=useState(true);
 const [stats,show]=useState<Stats>(),[job,update]=useState<Job>();
 const [q,query]=useState(initial),[hits,results]=useState<Hit[]>();
 const id=project?.id;
 const active=job?.state==='running';
 const dirty=!conf||cfg.base!==conf.base||cfg.model!==conf.model||cfg.revision!==conf.revision||key!==''||cfg.mcp!==conf.mcp;
 async function refresh(){
  if(!id)return;
  const r=await vectors('status',{project:id});show(r.counts);update(r.job)
 }
 useEffect(()=>{let live=true;
  vectors('config').then(c=>{if(!live)return;if(c){set(c);edit(c)}return refresh()}).catch(e=>say(errorMessage(e))).finally(()=>wait(false));
  return ()=>{live=false}
 },[id]);
 useEffect(()=>{
  if(!active)return;
  let live=true;
  const timer=setInterval(()=>void vectors('progress').then(j=>{if(!live)return;update(j);if(j?.state!=='running')return refresh()}).catch(e=>say(errorMessage(e))),1200);
  return ()=>{live=false;clearInterval(timer)}
 },[active,id]);
 async function act(action:string,trial=false){
  run(true);say('');inform('');
  try{
   if(action==='save'){
    const c=await vectors('save',{...cfg,key,keepKey:!key&&conf?.hasKey&&cfg.base===conf.base});
    set(c);edit(c);type('');window.dispatchEvent(new Event('atlas-index-changed'));results(undefined);inform('配置已保存，尚未发起模型请求。');await refresh()
   }else if(action==='disable'){
    await vectors('disable');window.dispatchEvent(new Event('atlas-index-changed'));set(null);type('');show(undefined);update(undefined);results(undefined);inform('已关闭并移除本机模型配置，已建索引保留。')
   }else if(action==='test'){
    const r=await vectors('test');inform('连接正常，模型返回 '+r.dims+' 维向量。')
   }else if(action==='start'){
    const n=Math.min(trial?32:Infinity,(stats?.total||0)-(stats?.ready||0));
    if(!window.confirm('本次最多向 '+conf!.base+' 发送当前项目 '+n.toLocaleString()+' 条切片的标题与正文（每条最多 3000 字符），每批附带一句固定的版本校验文字。外部服务可能收费。确认启动？'))return;
    update(await vectors('start',{project:id,trial,cap:n}))
   }else if(action==='pause'){await vectors('pause');await refresh()}
   else results(await vectors('search',{project:id,query:q.trim()}))
  }catch(e){say(errorMessage(e))}finally{run(false)}
 }
 const runningHere=active&&job.id===id;
 const ready=runningHere?job.initialReady+job.completed:stats?.ready||0;
 return <Modal title="向量模型与语义检索" busy={busy} close={close}>
  <small>仅查找相近的原文，不生成回答。原库向量保留，已保存的索引只新增、不覆盖。</small>
  <details className="vector-form" open={!conf||!initial}>
   <summary>OpenAI 兼容向量服务 · {conf?'已配置':'未启用'}</summary>
   <fieldset disabled={busy||loading||active}>
    <label>服务地址<input value={cfg.base} onChange={e=>{type('');edit({...cfg,base:e.target.value})}} placeholder="http://127.0.0.1:11434/v1"/></label>
    <div className="vector-pair"><label>嵌入模型<input value={cfg.model} onChange={e=>edit({...cfg,model:e.target.value})}/></label>
    <label>API 密钥<input type="password" autoComplete="off" value={key} onChange={e=>type(e.target.value)} placeholder={conf?.hasKey&&conf.base===cfg.base?'已保存，留空不变':'本机免密服务可留空'}/></label></div>
    <label>索引版本<input maxLength={64} value={cfg.revision} onChange={e=>edit({...cfg,revision:e.target.value})}/></label>
    <small>服务、模型或版本改变时单独建索引。改回原设置可继续使用旧索引。换模型权重时请改版本名。</small>
    <label className="lib-row"><input type="checkbox" checked={cfg.mcp} onChange={e=>edit({...cfg,mcp:e.target.checked})}/>允许 MCP 在明确请求语义检索时发送查询词</label>
   </fieldset>
   <small>本机服务需自行启动并备好模型。远程地址须使用 HTTPS。连接测试只发送测试短句，模型调用可能收费。</small>
   <footer>
    {conf&&<button disabled={busy||active} className="lib-btn" onClick={()=>act('disable')}>关闭并清除配置</button>}
    <button className="lib-btn" disabled={dirty||busy||active} onClick={()=>act('test')}>测试连接</button>
    <button className="lib-btn hot" disabled={busy||!dirty||loading||active} onClick={()=>act('save')}>保存配置</button>
   </footer>
  </details>
  <div className="move-lead"><FolderOpen size={16}/><strong>{project?.name||'请选择项目'}</strong><span className="lib-grow"/>
   {stats&&<small>已索引 {Math.min(ready,stats.total).toLocaleString()} / {stats.total.toLocaleString()} 条{stats.dims?' · '+stats.dims+' 维':''}</small>}
  </div>
  {stats&&<><progress max={Math.max(stats.total,1)} value={Math.min(ready,stats.total)} aria-label="切片向量化进度"/>
   <small>只补建当前模型缺失或已变更的 SAG 切片。关闭窗口可继续运行，退出 App 后需手动继续。原库含向量的切片有 {stats.legacy.toLocaleString()} 条，单独保留。</small>
   {active?<footer><span className="lib-grow">{runningHere?'本次已处理 '+job.completed+' / '+job.target+' 条':'另一项目正在后台补建'}</span><button className="lib-btn" disabled={busy} onClick={()=>act('pause')}>暂停任务</button></footer>:
   <footer><button className="lib-btn" disabled={busy||dirty||stats.ready>=stats.total} onClick={()=>act('start',true)}>先试 32 条</button>
    <button className="lib-btn hot" disabled={busy||dirty||stats.ready>=stats.total} onClick={()=>act('start')}>后台补建剩余切片</button></footer>}
  </>}
  {job?.id===id&&job?.message&&<small className={job.state==='error'?'move-error':''}>{job.message}</small>}
  {message&&<small role="status">{message}</small>}
  {error&&<p role="alert" className="move-error">{error}</p>}
  <form className="lib-row" onSubmit={e=>{e.preventDefault();void act('search')}}>
   <input className="lib-grow" maxLength={200} value={q} onChange={e=>query(e.target.value)} placeholder="输入问题，手动检索当前项目已建索引的切片"/>
   <button className="lib-btn" disabled={busy||dirty||!id||!q.trim()||!ready}><Search size={15}/>语义检索</button>
  </form>
  {hits?.map(hit=><button key={hit.chunkId} className="vector-hit" onClick={()=>{close();window.dispatchEvent(new CustomEvent('atlas-library',{detail:{view:'trace',trace:{chunkId:hit.chunkId,label:hit.title}}}))}}>
   <b>{hit.title}　{hit.heading}</b><small>{hit.excerpt}</small></button>)}
  {hits?.length===0&&<small>暂未找到可用切片。</small>}
 </Modal>
}
