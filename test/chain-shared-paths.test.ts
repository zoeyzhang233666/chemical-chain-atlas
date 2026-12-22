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
it('shares converging and diverging nodes without manufacturing routes or merging notes into material names',()=>{
 const d=validateMap(input);
 const c=layout(d);
 const id=(s:string)=>c.nodes.find(p=>head(p.label)===s)!.id;
 for(const k of ['处理','分离','支线','调合','材料乙'])expect(c.nodes.filter(n=>head(n.label)===k)).toHaveLength(1);
 expect(segments(c.routes,id('材料甲'),id('材料乙'))).toEqual([]);
 expect(segments(c.routes,id('加工'),id('市场乙'))).toEqual([]);
 expect(segments(c.routes,id('原料甲'),id('分离'))).toHaveLength(2);
 expect(segments(c.routes,id('市场乙'),0)[0].labels).toEqual([title,'调合~配套乙','材料乙','市场乙']);
 expect(segments(c.routes,id('原料甲'),id('市场甲'))).toHaveLength(2);
 expect(c.routes).toHaveLength(7);
 expect(vector(d)).not.toContain('NaN');
 for(const row of c.routes)for(let i=1;i<row.ids.length;i++){
  expect(c.links?.some(e=>e.from===row.ids[i-1]&&e.to===row.ids[i])).toBe(true);
 }
 for(const p of c.nodes){
  for(const q of c.nodes)if(q!==p)expect(Math.abs(p.x-q.x)>=(p.w+q.w)/2||Math.abs(p.y-q.y)>=(p.h+q.h)/2).toBe(true);
  for(const e of c.links!)if(e.from!==p.id&&e.to!==p.id){
   for(let i=1;i<e.points.length;i++){
    const a=e.points[i-1],b=e.points[i];
    expect(a.x===b.x||a.y===b.y).toBe(true);
    expect(Math.min(a.x,b.x)>=p.x+p.w/2||Math.max(a.x,b.x)<=p.x-p.w/2||Math.min(a.y,b.y)>=p.y+p.h/2||Math.max(a.y,b.y)<=p.y-p.h/2).toBe(true);
   }
  }
 }
});
it('keeps a reversed process order acyclic and guards against conflating upstream and downstream roles',()=>{
 const d=validateMap({...input,data:{...data,up:[['材料乙','处理','分离'],['分离','处理']]}});
 const c=layout(d);
 expect(c.nodes.filter(n=>n.label==='材料乙')).toHaveLength(2);
 expect(c.links?.every(x=>c.nodes[x.from].x<c.nodes[x.to].x)).toBe(true)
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
