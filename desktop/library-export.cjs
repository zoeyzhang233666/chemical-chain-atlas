
const fs=require('node:fs');
const f=fs.promises;
const path=require('node:path');
const {createHash}=require('node:crypto');
const clean=s=>Array.from(s.replace(/[\u0000-\u001f\\/:*?"<>|]/g,'-').replace(/^[. ]+|[. ]+$/g,'')).slice(0,48).join('')||'未命名';
// Include the requested subtree and its ancestors. Exporting one child
// must not silently disclose its siblings. A built-in parent has no history.
function family(maps,id){
 const key=s=>s.normalize('NFKC').toLowerCase().replace(/\s+/g,'');
 const byName=new Map(maps.map(m=>[key(m.topic),m]));
 const selected=new Map(),pending=[key(id)];
 while(pending.length){
  const n=pending.pop();
  if(selected.has(n))continue;
  selected.set(n,byName.get(n)||{topic:id});
  for(const m of maps)if(m.study&&key(m.study.owner)===n)pending.push(key(m.topic))
 }
 let p=byName.get(key(id));
 while(p?.study){
  const n=key(p.study.owner);
  if(selected.has(n))break;
  p=byName.get(n);
  if(!p)break;
  selected.set(n,p)
 }
 return [...selected.values()]
}
async function exportLibrary(parent,profile,kind,id,api,node){
 if(!['all','book','map'].includes(kind))throw Error('不支持的导出类型');
 const list=(await api('')).books.filter(b=>kind==='all'||b.id===id);
 if(kind==='book'&&!list.length)throw Error('原书已移除');
 const target=await f.mkdtemp(path.join(parent,'化工产业链导出-'));
 const save=(name,data)=>f.writeFile(path.join(target,name),typeof data==='string'?data:JSON.stringify(data,null,2),{flag:'wx',mode:0o600});
 const index={format:1,books:[],topics:[]};
 for(const b of list){
  if(!/^[a-f0-9]{64}$/.test(b.id))throw Error('原书标识无效');
  const src=path.join(profile,'originals',b.id,'original.epub');
  if(!(await f.lstat(src)).isFile())throw Error('缺少原书 '+b.title);
  const name=clean(b.title)+'-'+b.id.slice(0,12)+'.epub';
  const file=path.join(target,name);
  await f.copyFile(src,file,fs.constants.COPYFILE_EXCL);
  const h=createHash('sha256');for await(const bytes of fs.createReadStream(file))h.update(bytes);
  if(h.digest('hex')!==b.id)throw Error('原书校验失败 '+b.title);
  index.books.push({...b,name})
 }
 if(kind==='all'||kind==='map'){
  const all=(await api('/maps')).maps;
  const maps=kind==='all'?all:typeof id==='string'&&id.length>0&&id.length<=240?family(all,id):[];
  const topics=[];
  if(!maps.length)throw Error('找不到需要导出的专题');
  await f.mkdir(path.join(target,'产业链'));
  for(const {topic} of maps){
   const data=await api('/maps/export?topic='+encodeURIComponent(topic)+(kind==='map'&&topic===id&&node?'&node='+encodeURIComponent(node):''));
   if(data.map.topic!==topic)throw Error('导出主题与查询不一致，请重新打开专题');
   let name='产业链/'+clean(topic);
   if(index.topics.some(t=>t.name.toLowerCase()===name.toLowerCase()))name+='-'+createHash('sha256').update(topic).digest('hex').slice(0,12);
   await save(name+'.md',data.wiki);await save(name+'.svg',data.svg);
   await save(name+'.json',{map:data.map,history:data.history});
   if(kind==='map'&&data.history?.revisions?.length)topics.push(data.history);
   index.topics.push({topic,version:data.version,name,owner:data.map.study?.owner})
  }
  if(kind==='map'&&topics.length&&(maps.length>1||maps[0]?.study)){
   await save('专题与深研-跨机导入.json',{format:'chemical-chain-atlas/maps',version:1,topics})
  }
 }
 if(kind==='all'){
  await save('我的产业链与Wiki.json',await api('/maps/backup'));
  index.directory=[];
  let offset=0;
  await f.mkdir(path.join(target,'产业链','按节点'));
  do{
   const {rows,next}=await api('/maps/directory-export?offset='+offset);
   const name='产业链/按节点/'+String(offset+1).padStart(5,'0')+'.json';
   await save(name,JSON.stringify(rows));
   index.directory.push({name,nodes:rows.map(({node,label,topic})=>({node,label,topic}))});
   offset=next
  }while(offset!==null);
  let after='',i=0;
  do{
   const batch=await api('/locations',{after:after||undefined});
   if(batch.rows.length)await save('原书位置-'+(++i)+'.json',batch.rows);
   after=batch.next
  }while(after);
  await save('原书关联.json',await api('/documents'));
  await save('产业链资料.json',await api('/catalog'));
 }
 await save('索引.json',index);return target
}
module.exports={exportLibrary};
