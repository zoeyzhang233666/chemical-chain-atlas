const { app, BrowserWindow, clipboard, dialog, ipcMain, protocol, session, shell } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { startRuntime } = require('./runtime.cjs');
const { productName } = require('./package.json');

const scheme = 'sag-v1';
const home = `${scheme}://app/`;
protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, stream: true } }
]);

const smokeMode = process.env.SAG_V1_SMOKE_DATA &&
  process.argv.find(arg => /^--desktop-smoke=(write|read|upgrade|graph|library)$/.test(arg))?.split('=')[1];
app.setName(productName);
const profile = smokeMode
  ? path.resolve(process.env.SAG_V1_SMOKE_DATA)
  : path.join(app.getPath('appData'), app.isPackaged ? 'SAG-V1' : 'SAG-V1-Development');
const logs = path.join(profile, 'logs');
fs.mkdirSync(logs, { recursive: true, mode: 0o700 });
app.setPath('userData', profile);
const resources = app.isPackaged ? process.resourcesPath : path.join(__dirname, 'build', 'resources');

let window, runtime, startup, shutdown, exiting = false;

function isAppUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === scheme + ':' && url.host === 'app' && !url.username && !url.password;
  } catch {
    return false;
  }
}

ipcMain.handle('atlas:copy-mcp-config', (event, text) => {
  if (event.sender !== window?.webContents || event.senderFrame?.parent !== null ||
      !isAppUrl(event.senderFrame.url) || typeof text !== 'string' || !text || text.length > 8192) {
    throw new Error('Invalid MCP clipboard request');
  }
  clipboard.writeText(text);
});


let booksWriting=0,exporting=false;
function trusted(event){
 return event.sender===window?.webContents&&event.senderFrame?.parent===null&&isAppUrl(event.senderFrame.url)
}
let transferActive=false;
ipcMain.on('atlas:stop-transfer',event=>{
 if(transferActive&&trusted(event))runtime?.cancelTransfer()
});
ipcMain.handle('atlas:project-transfer',async(event,action,format,project,name)=>{
 if(!trusted(event)||!runtime||exporting||writing||booksWriting)throw Error('请等待当前导入、删除或编写操作完成。');
 if(!['save','load'].includes(action)||!['pack','dump'].includes(format))throw Error('请选择有效的迁移格式。');
 exporting=true;
 try{
  const save=action==='save',ext=format==='dump'?'dump':'sagpack';
  const desc=format==='dump'?'SAG 项目 · PostgreSQL':'项目整包';
  const filters=[{name:desc,extensions:[ext]}];
  let file;
  if(save){
   if(typeof project!=='string'||!project)throw Error('请先选择项目。');
   const safe=Array.from(String(name||'我的项目').replace(/[<>:"/\\|?*\x00-\x1f]/g,'-')).slice(0,56).join('');
   const next=await dialog.showSaveDialog(window,{filters,title:'导出'+desc,defaultPath:safe+'-'+new Date().toISOString().slice(0,10)+'.'+ext});
   if(next.canceled||!next.filePath)return;
   file=next.filePath;
   if(!file.toLowerCase().endsWith('.'+ext)){
    file+='.'+ext;
    if(fs.existsSync(file))throw Error('同名文件已存在，请选择其他文件名。')
   }
  }else{
   const chosen=await dialog.showOpenDialog(window,{filters,title:'导入'+desc,properties:['openFile']});
   if(chosen.canceled||!chosen.filePaths.length)return;
   file=chosen.filePaths[0]
  }
  if(writing||booksWriting)throw Error('当前有写入操作正在进行，请稍后再试。');
  transferActive=true;
  return await runtime.desktopTask('transfer',{action,format,project,file},update=>{
   if(!event.sender.isDestroyed())event.sender.send('atlas:transfer-progress',update);
   if(!window.isDestroyed())window.setProgressBar(update.percent/100)
  })
 }finally{transferActive=false;exporting=false;if(window&&!window.isDestroyed())window.setProgressBar(-1)}
});

const vectorFile=path.join(profile,'atlas-vector-provider.json');
const storage=require('electron').safeStorage;
let vectorConfig=null;
const vectorTask=(action,value)=>runtime.desktopTask('vectors',{action,value});
const vectorStatus=()=>vectorConfig?{base:vectorConfig.base,model:vectorConfig.model,revision:vectorConfig.revision,hasKey:!!vectorConfig.key,mcp:vectorConfig.mcp}:null;
async function restoreVectorConfig(){
 if(!fs.existsSync(vectorFile))return;
 try{
  const {encrypted,...cfg}=JSON.parse(fs.readFileSync(vectorFile,'utf8'));
  const key=encrypted?storage.decryptString(Buffer.from(encrypted,'base64')):'';
  const accepted=await vectorTask('configure',{...cfg,key});
  vectorConfig={...accepted,key}
 }catch{vectorConfig=null}
}
ipcMain.handle('atlas:vectors',async(event,action,value={})=>{
 if(!trusted(event)||!runtime)throw Error('请在桌面应用中使用。');
 if(action==='config')return vectorStatus();
 if(action==='disable'){
  await vectorTask('configure',null);
  vectorConfig=null;fs.rmSync(vectorFile,{force:true});return null
 }
 if(action==='save'){
  const {base,model,revision,mcp}=value;
  if(typeof base!=='string'||typeof model!=='string')throw Error('请填写向量服务地址和模型。');
  const key=value.keepKey&&base===vectorConfig?.base?vectorConfig.key:String(value.key||'').trim();
  if(key&&!storage.isEncryptionAvailable())throw Error('系统密钥库不可用，不能明文保存密钥。');
  const encrypted=key?storage.encryptString(key).toString('base64'):undefined;
  const accepted=await vectorTask('configure',{base,model,revision,key,mcp:!!mcp});
  const temp=vectorFile+'.'+require('node:crypto').randomUUID();
  try{
   fs.writeFileSync(temp,JSON.stringify({...accepted,encrypted}),{mode:0o600,flag:'wx'});
   fs.renameSync(temp,vectorFile);
   vectorConfig={...accepted,key};
   return vectorStatus()
  }catch{
   await vectorTask('configure',vectorConfig);fs.rmSync(temp,{force:true});
   throw Error('向量配置未保存，请检查目录权限。')
  }
 }
 if(!['status','test','start','progress','pause','search'].includes(action))throw Error('未知操作');
 if(action==='start'&&(exporting||writing||booksWriting))throw Error('请等待当前写入结束。');
 return vectorTask(action,value)
});


const chainModel=require('./atlas-model.cjs').createModel(profile,require('electron').safeStorage);
ipcMain.handle('atlas:model',async(event,cmd,data)=>{
 if(!trusted(event))throw Error('仅限本机应用调用');
 return chainModel(cmd,data,update=>{
  if(!event.sender.isDestroyed()&&event.sender===window?.webContents)event.sender.send('atlas:model-progress',update)
 },async(result,model,signal)=>{
  const r=await fetch(runtime.origin+'/api/library/maps/preview',{method:'POST',redirect:'error',signal,
   headers:{'Content-Type':'application/json','X-SAG-Desktop-Token':runtime.token},
   body:JSON.stringify({topic:data.study?data.title:data.topic,study:data.study,data:result,model})});
  if(r.status===422)return (await r.json()).message;
  if(!r.ok)throw Error('本地图文校验服务暂时不可用');
  if(data.study){
   const {depth}=await r.json();
   if(depth?.issue)return {quality:depth.issue,score:depth.score}
  }else await r.body?.cancel();
  return ''
 })
});
ipcMain.handle('atlas:transfer-maps',async(event,action)=>{
 if(!trusted(event)||!runtime||exporting||!['save','load'].includes(action))throw Error('当前无法迁移图文');
 exporting=true;
 try{
  const headers={'X-SAG-Desktop-Token':runtime.token};
  const filters=[{name:'产业链与 Wiki',extensions:['json']}],limit=64*1024*1024;
  const base=runtime.origin+'/api/library/maps/';
  if(action==='save'){
   const r=await fetch(base+'backup',{headers,redirect:'error'});
   if(!r.ok)throw Error('读取已保存的图文失败');
   const data=await r.json();
   if(!data.topics.length)throw Error('暂无已保存的个人专题。内置图文已随应用安装。');
   const body=JSON.stringify(data);
   if(Buffer.byteLength(body)>limit)throw Error('图文超过 64 MB，请使用侧栏的“项目迁移”。');
   const {canceled,filePath}=await dialog.showSaveDialog(window,{filters,title:'导出全部自建图文和历史版本',defaultPath:'我的产业链与Wiki-'+new Date().toISOString().slice(0,10)+'.json'});
   if(canceled||!filePath)return;
   const tmp=filePath+'.'+require('node:crypto').randomUUID();
   await fs.promises.writeFile(tmp,body,{flag:'wx',mode:0o600});
   await fs.promises.rename(tmp,filePath);
   return {topics:data.topics.length,versions:data.topics.reduce((n,t)=>n+t.revisions.length,0),filePath}
  }
  const {canceled,filePaths}=await dialog.showOpenDialog(window,{title:'导入个人专题与版本',filters,properties:['openFile']});
  if(canceled||!filePaths.length)return;
  const stat=await fs.promises.lstat(filePaths[0]);
  if(!stat.isFile()||stat.size>limit||!filePaths[0].toLowerCase().endsWith('.json'))throw Error('请选择 64 MB 以内的 JSON 图文文件');
  const body=await fs.promises.readFile(filePaths[0]);
  const r=await fetch(base+'import',{method:'POST',headers:{...headers,'Content-Type':'application/json'},body,redirect:'error'});
  if(!r.ok)throw Error('导入失败，请检查图文文件是否完整。本机版本未改变。');
  return r.json()
 }finally{exporting=false}
});
ipcMain.handle('atlas:copy-library',(event,text)=>{
 if(!trusted(event)||typeof text!=='string'||text.length>1000000)throw Error('无法复制，请缩短所选文字');
 clipboard.writeText(text)
});
ipcMain.on('atlas:books-active',(event,busy)=>{
 if(trusted(event))booksWriting=Math.max(0,booksWriting+(busy?1:-1))
});
ipcMain.handle('atlas:export-library',async(event,kind,id,node)=>{
 if(!trusted(event)||!runtime||exporting)throw Error('当前无法导出');
 exporting=true;
 try{
  const {canceled,filePaths}=await dialog.showOpenDialog(window,{title:'选择导出目录',properties:['openDirectory','createDirectory']});
  if(canceled||!filePaths.length)return '';
  const api=async(route,body)=>{
   const r=await fetch(runtime.origin+'/api/library'+route,{method:body?'POST':'GET',headers:{'X-SAG-Desktop-Token':runtime.token,...(body?{'Content-Type':'application/json'}:{})},body:body?JSON.stringify(body):undefined,redirect:'error'});
   if(!r.ok)throw Error('资料导出未完成 '+r.status+' '+route);
   return r.json()
  };
  return await require('./library-export.cjs').exportLibrary(filePaths[0],profile,kind,id,api,node)
 }finally{exporting=false}
});


let writing = false;
ipcMain.on('atlas:writing', (event, busy) => {
  if (event.sender === window?.webContents && !event.senderFrame?.parent &&
      isAppUrl(event.senderFrame.url)) writing = busy === true;
});

function allowExit() {
  if(transferActive&&!smokeMode){
    dialog.showMessageBoxSync(window,{type:'info',message:'项目正在迁移',detail:'请先在项目迁移窗口中停止操作，等待清理结束后退出。'});
    return false
  }
  if ((!writing && !booksWriting && !exporting) || smokeMode || !window || window.isDestroyed()) return true;
  const choice = dialog.showMessageBoxSync(window, {
    type: 'warning', title: productName, message: '文档操作尚未完成',
    detail: '现在退出会中断导入或删除。已经完成的操作会保留，未完成的部分需要重新核对。',
    buttons: ['继续等待', '仍然退出'], defaultId: 0, cancelId: 0
  });
  if (choice !== 1) return false;
  writing = false;
  return true;
}

function rendererSession() {
  const isolatedSession = session.fromPartition('persist:sag-v1');
  const allowFullscreen=(contents,permission)=>permission==='fullscreen'&&contents===window?.webContents&&isAppUrl(contents.getURL());
  isolatedSession.setPermissionRequestHandler((contents, permission, callback) => callback(allowFullscreen(contents,permission)));
  isolatedSession.setPermissionCheckHandler(allowFullscreen);
  isolatedSession.protocol.handle(scheme, async request => {
    if (!isAppUrl(request.url)) return new Response(null, { status: 404 });
    const url = new URL(request.url);
    const headers = new Headers(request.headers);
    for (const header of ['connection', 'content-length', 'host', 'transfer-encoding']) {
      headers.delete(header);
    }
    headers.set('X-SAG-Desktop-Token', runtime.token);
    const options = { method: request.method, headers, signal: request.signal, redirect: 'manual' };
    if (request.body) Object.assign(options, { body: request.body, duplex: 'half' });
    try {
      return await fetch(runtime.origin + url.pathname + url.search, options);
    } catch (error) {
      if (!request.signal.aborted) log(error);
      return new Response(`${productName} 本地服务暂不可用`, { status: 502 });
    }
  });
  return isolatedSession;
}

async function openWindow() {
  window = new BrowserWindow({
    width: 1440,
    height: 900,
    title: productName,
    icon: path.join(resources, 'backend', 'web', 'dist', 'app-icon.png'),
    minWidth: 800,
    minHeight: 600,
    show: !smokeMode,
    webPreferences: {
      session: rendererSession(),
      nodeIntegration: false,
      contextIsolation: true,
      backgroundThrottling: smokeMode !== 'graph',
      preload: path.join(__dirname, 'preload.cjs'),
      sandbox: true,
      webSecurity: true,
      webviewTag: false
    }
  });
  const blockExternal = (event, details) => {
    const url = typeof details === 'string' ? details : details?.url ?? event.url;
    if (!isAppUrl(url)) event.preventDefault();
  };
  window.webContents.on('will-navigate', blockExternal);
  window.webContents.on('will-frame-navigate', blockExternal);
  window.webContents.on('will-redirect', blockExternal);
  window.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url).catch(log);
    return { action: 'deny' };
  });
  window.on('close', event => {
    if (!shutdown && !allowExit()) event.preventDefault();
  });
  window.on('closed', () => { window = undefined; });
  await window.loadURL(home);
}

function log(error) {
  fs.appendFileSync(path.join(logs, 'desktop.log'), `${new Date().toISOString()} ${error?.stack || error}\n`);
}

function exit(code) {
  shutdown ??= (async () => {
    try {
      await startup?.catch(() => {});
      await runtime?.stop();
    } catch (error) {
      log(error);
      code = 1;
    }
    exiting = true;
    app.exit(code);
  })();
  return shutdown;
}

if (!app.requestSingleInstanceLock()) {
  app.exit(0);
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.on('window-all-closed', () => app.quit());
  app.on('before-quit', event => {
    if (exiting) return;
    event.preventDefault();
    if (allowExit()) void exit(0);
  });
  startup = app.whenReady().then(async () => {
    const smokePort = smokeMode ? Number(process.env.SAG_V1_SMOKE_PG_PORT) : NaN;
    const firstDatabasePort = Number.isInteger(smokePort) && smokePort > 0 && smokePort <= 65535 ? smokePort : undefined;
    runtime = await startRuntime({
      resources, profile, logs, smoke: Boolean(smokeMode), mcpAutoLaunch: app.isPackaged && !smokeMode, log, firstDatabasePort
    });
    if (shutdown) return;
    await restoreVectorConfig();
    await openWindow();
    if (smokeMode) {
      const { smoke } = require('./smoke.cjs');
      await smoke(window.webContents, runtime.origin, profile, smokeMode, runtime.desktopTask);
    }
  });
  startup.then(
    () => { if (smokeMode) void exit(0); },
    error => {
      log(error);
      if (!smokeMode && !shutdown) dialog.showErrorBox(`${productName}启动失败`, `${error.message}\n日志：${logs}`);
      void exit(1);
    }
  );
}
