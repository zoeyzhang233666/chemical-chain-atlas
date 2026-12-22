import {createRequire} from 'node:module';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it,expect,vi,afterEach} from 'vitest';
import {segments} from '../src/library/shared-paths.js';
import {head,layout,markdown,vector,builtins} from '../src/library/presentation.js';
import {decodeArchive,validateMap} from '../src/library/sheets.js';
import {chainBrief} from '../src/library/brief.js';
import {officialNotes} from '../src/library/focus.js';

const {createModel,online}=createRequire(import.meta.url)('../desktop/atlas-model.cjs');
const folders:string[]=[];
afterEach(()=>{vi.unstubAllGlobals();for(const folder of folders.splice(0))rmSync(folder,{force:true,recursive:true})});

const title='链段测试';
const data={...builtins[0],up:[['原料甲','处理','分离'],['原料甲','处理','支线','转化','分离'],['原料乙','支线','分离']],
 down:[['调合~配套甲','材料甲','市场甲'],['调合~配套乙','材料乙','市场乙'],['加工','材料乙','市场丙'],['加工','材料丙','市场丁']],
 relations:[{from:'处理',to:'分离',description:'在该路线中先处理再分离。'},{from:'处理',to:'市场甲',description:'此项跨过了多个节点。'}]};
const input={topic:title,data,model:'test'};
it('keeps the original tree layout with branch-specific labels and a single stem per parent',()=>{
 const d=validateMap(input),c=layout(d);
 const id=(s:string)=>c.nodes.find(p=>head(p.label)===s)!.id;
 expect(c.nodes.filter(n=>head(n.label)==='材料乙')).toHaveLength(2);
 expect(segments(c.routes,id('材料甲'),id('材料乙'))).toEqual([]);
 expect(segments(c.routes,id('加工'),id('市场乙'))).toEqual([]);
 expect(segments(c.routes,id('市场乙'),0)[0].labels).toEqual([title,'调合~配套乙','材料乙','市场乙']);
 expect(segments(c.routes,id('原料甲'),id('市场甲'))).toHaveLength(1);
 expect(c.routes).toHaveLength(7);
 expect(vector(d,c)).not.toContain('NaN');
 for(const row of c.routes){
  expect(row.ids.map(i=>c.nodes[i].label)).toEqual(row.labels);
  for(let i=1;i<row.ids.length;i++){
   const a=c.nodes[row.ids[i-1]],b=c.nodes[row.ids[i]];
   expect(a.parent===b.id||b.parent===a.id).toBe(true)
  }
 }
 for(const p of c.nodes)for(const q of c.nodes)if(q!==p)
  expect(Math.abs(p.x-q.x)>=(p.w+q.w)/2||Math.abs(p.y-q.y)>=(p.h+q.h)/2).toBe(true)
});
it('keeps a reversed process order acyclic and guards against conflating upstream and downstream roles',()=>{
 const d=validateMap({...input,data:{...data,up:[['材料乙','处理','分离'],['分离','处理']]}});
 const c=layout(d);
 expect(c.nodes.filter(n=>n.label==='材料乙').map(n=>Math.sign(n.depth))).toEqual([-1,1,1]);
 expect(c.nodes.every(n=>!n.depth||Math.abs(n.depth)===Math.abs(c.nodes[n.parent].depth)+1)).toBe(true)
});
it('keeps studies separate, verifies ordered coverage and preserves only actual adjacent explanations in exports and MCP',async()=>{
 const study={focus:'中心',owner:'原专题',path:['处理','分离','中心','材料乙']};
 const d=validateMap({...input,study});
 expect(layout(d).center.label).toBe('中心');
 expect(d.relations).toHaveLength(1);
 expect(markdown(d)).toContain('先处理再分离');
 const archive={format:'chemical-chain-atlas/maps',version:1,topics:[{active:'0',revisions:[{...d,created:new Date().toISOString()}]}]};
 const restored=decodeArchive(archive)[0].revisions[0];
 expect(restored.relations).toEqual(d.relations);
 expect(restored.study).toEqual(study);
 const params={query:title,direction:'up' as const,limit:6,offset:0};
 const result=await chainBrief([restored],{...params,view:'paths'},[],[]);
 expect(result.relations).toEqual(d.relations);
 expect(result.paths[0].at(-1)).toBe('中心');
 expect(JSON.stringify(await chainBrief([restored],{...params,view:'brief'},[],[])).length).toBeLessThanOrEqual(1350);
 expect(()=>validateMap({...input,study:{...study,path:['分离','处理','中心']}})).toThrow('选中链段')
});
it('keeps industry sources available locally, ranks public reference data above disclosures even without preferences, and isolates the offline cache',async()=>{
 expect(officialNotes('煤油馏分').some(x=>x.url.includes('.sinopec.com/'))).toBe(true);
 const profile=mkdtempSync(join(tmpdir(),'atlas-test-'));folders.push(profile);
 const model=createModel(profile,{});
 const send=vi.fn(async(url:string)=>{
  if(url.includes('cninfo.com.cn/new/'))return Response.json({announcements:[{announcementTitle:'煤油馏分项目',adjunctUrl:'finalpage/2026-01-01/1234.pdf'}]});
  if(url.includes('en.wikipedia.org/')&&url.includes('Kerosene'))return Response.json({query:{pages:[{title:'Kerosene',extract:'Kerosene excerpt'}]}});
  if(url.includes('api.openalex.org/'))return Response.json({results:[{id:'https://openalex.org/W1',title:'Kerosene market applications',abstract_inverted_index:{'Kerosene for an industrial application':[0]}}]});
  throw Error('offline')
 });
 vi.stubGlobal('fetch',send);
 const r=await model('online',{term:'煤油馏分'});
 expect(r.items.map((x:any)=>x.title.split(' · ')[0])).toEqual(['英文维基百科','OpenAlex','巨潮资讯']);
 send.mockRejectedValue(Error('offline'));
 const again=await model('online',{term:'煤油馏分'});
 expect(again.items[0].cachedAt).toBeGreaterThan(0);
 expect((await model('online',{term:'煤油馏分',domestic:true})).items).toHaveLength(0);
 expect((await model('online',{term:'煤油馏分',focus:'其他方向'})).items).toHaveLength(0)
});
it('uses the exact article language link for previously unknown terms',async()=>{
 vi.stubGlobal('fetch',async(url:string)=>{
  if(url.includes('lllang=en'))return Response.json({query:{pages:[{ns:0,langlinks:[{lang:'en',title:'Example term'}]}]}});
  throw Error('offline')
 });
 expect((await online({term:'测试品种'})).keyword).toBe('Example term')
});

it('keeps the trunk shared and unrelated markets local without downstream crossovers',()=>{
 const c=layout(validateMap(input));
 for(const p of c.nodes.filter(p=>p.depth>=0)){
  const leaves=(p:typeof c.center):number[]=>[p.y,...p.children.flatMap(leaves)];
  const children=p.children.filter(n=>n.depth>0);
  for(let i=1;i<children.length;i++)expect(Math.max(...leaves(children[i-1]))).toBeLessThan(Math.min(...leaves(children[i])));
 }
});
it('roundtrips a multi-branch study without forcing a false route through the selected points',()=>{
 const study={mode:'selection',focus:'中心',owner:'原图',path:['市场乙','市场甲'],branches:[['中心','调合','材料甲','市场甲'],['中心','调合','材料乙','市场乙']]};
 const d=validateMap({...input,study});
 expect(markdown(d)).not.toContain('市场乙 → 市场甲');
 expect(markdown(d)).not.toContain('关系解读');
 const archive={format:'chemical-chain-atlas/maps',version:1,topics:[{active:'0',revisions:[{...d,created:new Date().toISOString()}]}]};
 expect(decodeArchive(archive)[0].revisions[0].study).toEqual(study);
 expect(()=>validateMap({...input,study:{...study,path:['遗漏品种']}})).toThrow('覆盖选中品种');
});
it('retains a missing encyclopedia when only OpenAlex is live, without refreshing its age',async()=>{
 const profile=mkdtempSync(join(tmpdir(),'atlas-test-'));folders.push(profile);
 const model=createModel(profile,{});
 let healthy=true;
 vi.stubGlobal('fetch',async(url:string)=>{
  if(healthy&&url.includes('zh.wikipedia.org/w/api'))return Response.json({query:{pages:[{title:'柴油',extract:'可供核查的柴油资料'}]}});
  if(url.includes('api.openalex.org/'))return Response.json({results:[{id:'https://openalex.org/W1',title:'Diesel fuel applications',abstract_inverted_index:{'Industrial diesel fuel application study':[0]}}]});
  throw Error('offline')
 });
 expect((await model('online',{term:'柴油馏分'})).items[0].title).toContain('维基百科');
 healthy=false;
 const a=await model('online',{term:'柴油馏分'}),b=await model('online',{term:'柴油馏分'});
 expect(a.items[0].cachedAt).toBeGreaterThan(0);
 expect(b.items[0].cachedAt).toEqual(a.items[0].cachedAt);
 expect(b.items[1].title).toContain('OpenAlex');
 expect(b.items[1].cachedAt).toBeUndefined();
});
it('uses safe fallbacks for a missing description or missing exact article and excludes foreign policy URLs',async()=>{
 vi.stubGlobal('fetch',async(url:string)=>{
  if(url.includes('sousuo.www.gov.cn'))return Response.json({searchVO:{catMap:{gongwen:{listVO:[{title:'纯碱行业',url:'https://www.gov.cn/b'},{title:'纯碱公告',url:'https://www.gov.cn.evil.com/a'}]}}}});
  if(url.includes('pubchem.')&&url.includes('/property/'))return Response.json({PropertyTable:{Properties:[{Title:'Sodium carbonate',CID:10340,MolecularFormula:'Na2CO3'}]}});
  if(url.includes('zh.wikipedia.org/'))return Response.json({query:{pages:url.includes('generator=search')?[{title:'碳酸钠简介',extract:'测试正文'}]:[{missing:true}]}});
  throw Error('offline')
 });
 const result=await online({term:'纯碱'});
 expect(result.items.map((x:any)=>x.title)).toEqual(expect.arrayContaining([expect.stringContaining('PubChem'),expect.stringContaining('中文维基百科'),'中国政府网 · 纯碱行业']));
 expect(result.items.find((x:any)=>x.title.includes('中国政府网')).linkOnly).toBe(true);
 expect(result.items).toHaveLength(3)
});

it('searches unknown terms, feeds public titles back and never passes private fields to the planner',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'atlas-test-'));folders.push(dir);
 const model=createModel(dir,{isEncryptionAvailable:()=>false});
 await model('save',{key:'mock-key'});
 const requests:string[]=[],publicQueries:string[]=[];
 vi.stubGlobal('fetch',async(url:string,opts:RequestInit)=>{
  if(url.startsWith('https://apihub.chem-cloud.cn/')){
   requests.push(String(opts.body));
   return Response.json({choices:[{message:{content:JSON.stringify(requests.length===1?
    {zh:'样品甲',en:'First name',direction:'coating'}:{zh:'样品乙',en:'Second name',direction:'coating'})}}]})
  }
  publicQueries.push(decodeURIComponent(url));
  if(url.includes('openalex')&&decodeURIComponent(url).includes('First name'))
   return Response.json({results:[{id:'https://openalex.org/W55',title:'First name example',abstract_inverted_index:{'First name for an industrial application':[0]}}]});
  if(url.includes('en.wikipedia')&&decodeURIComponent(url).includes('Second name'))return Response.json({query:{pages:[{title:'Second name',extract:'Verified lookup'}]}});
  throw Error('offline')
 });
 const out=await model('smart-search',{term:'词典外样本',focus:'涂层',material:'私人证据',previous:'私人文档'});
 expect(out.calls).toBe(2);
 expect(out.log.map((v:any)=>v.term)).toEqual(['词典外样本','样品甲','样品乙']);
 expect(requests[1]).toContain('First name example');
 expect(requests.join('')).not.toContain('私人');
 expect(publicQueries.join('')).not.toContain('私人');
 expect(out.items.find((x:any)=>x.title.includes('维基百科'))?.via).toBe('样品乙');
 expect(out.items.every((x:any)=>x.related)).toBe(true)
});
it('ordinary online search never uses the configured paid model',async()=>{
 const dir=mkdtempSync(join(tmpdir(),'atlas-test-'));folders.push(dir);
 const model=createModel(dir,{isEncryptionAvailable:()=>false});
 await model('save',{key:'mock-key'});
 const send=vi.fn(async(_url:string)=>{throw Error('offline')});
 vi.stubGlobal('fetch',send);
 await model('online',{term:'完全陌生的品种'});
 expect(send.mock.calls.some(([url])=>url.includes('apihub'))).toBe(false)
});
