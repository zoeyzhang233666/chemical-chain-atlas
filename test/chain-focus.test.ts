import {createRequire} from 'node:module';
import {afterEach,expect,it,vi} from 'vitest';
import {centered,readingList,bindShelf,officialNotes} from '../src/library/focus.js';
import {atlasMatch,entriesByKey} from '../src/library/handbook.js';
import {builtins,markdown,vector} from '../src/library/presentation.js';
import {chainBrief} from '../src/library/brief.js';
import {trustedCitation} from '../src/library/sheets.js';
const {online}=createRequire(import.meta.url)('../desktop/atlas-model.cjs');
afterEach(()=>{vi.unstubAllGlobals()});

it('keeps every previously sector-only selection at the center, with honest coverage',()=>{
 let n=0;
 for(const p of entriesByKey.values()){
  const m=atlasMatch(p.term,p.key);
  if(m.mode!=='sector')continue;
  const d=centered(m);
  if(!d||d.topic!==m.term||!d.summary||!d.sections.length||!(d.up.length+d.down.length))throw Error('missing '+p.key);
  if(d.catalog&&!d.contextual)throw Error('unlabelled relationship '+p.key);
  n++
 }
 expect(n).toBeGreaterThanOrEqual(3700);
},30000);
it('uses actual product routes for the directory and the agent, including terminal uses',async()=>{
 for(const [query,before,after] of [['碳酸乙烯酯','环氧乙烷','电解液'],['镍钴锰酸锂','三元前驱体','正极片'],['吡啶','粗轻吡啶','精细化工'],['聚乙烯蜡','聚乙烯','色母粒']]){
  const d=centered(atlasMatch(query))!;
  expect(d.topic).toBe(query);
  expect(d.up.flat().join()).toContain(before);
  expect(d.down.flat().join()).toContain(after);
  expect(markdown(d)).toContain('# '+query+'产业链');
  for(const direction of ['up','down'] as const){
   const r=await chainBrief(builtins,{query,view:'brief',offset:0,limit:6,direction},[],[]);
   expect(r.paths.length).toBeGreaterThan(0);
   expect(r.paths.every((a:string[])=>a.at(direction==='up'?-1:0)===query)).toBe(true);
   expect(JSON.stringify(r).length).toBeLessThanOrEqual(1350);
  }
 }
 const scene=[...entriesByKey.values()].find(x=>centered(atlasMatch(x.term,x.key))?.catalog)!;
 const d=centered(atlasMatch(scene.term,scene.key))!;
 expect(vector(d)).toContain('stroke-dasharray');
 expect(vector(d)).not.toContain('l-7,-3.7')
});
it('limits published reading coordinates to the actual shelf edition',()=>{
 const figure=readingList(['磁铁矿']).find(x=>x.asset)!;
 expect(figure.title).toContain('磁铁矿');
 const maps=bindShelf([...builtins],[]);
 expect(centered(atlasMatch('磁铁矿'),maps)?.references?.some(x=>x.at)).toBe(false);
 bindShelf(maps,[figure.at!.book]);
 expect(centered(atlasMatch('磁铁矿'),maps)?.references?.some(x=>x.asset===figure.asset)).toBe(true);
 expect(officialNotes('纯碱').length).toBeGreaterThan(0);
});
it('never discloses search credentials to other sources and tolerates individual outages',async()=>{
 const send=vi.fn(async(url:string,init:any)=>{
  if(url.startsWith('https://qianfan.baidubce.com/')){
   expect(init.headers.Authorization).toBe('Bearer local-test');
   return Response.json({references:[{url:'https://www.miit.gov.cn/public',title:'报告',snippet:'报告摘要'},{url:'https://gov.cn.example.org/',title:'other',snippet:'other'}]})
  }
  if(init.headers?.Authorization)throw Error('key leak');
  if(url.includes('pubchem.ncbi.nlm.nih.gov'))return Response.json({InformationList:{Information:[{CID:42,Title:'Sample'},{CID:42,Description:'Example'}]}});
  throw Error('offline')
 });
 vi.stubGlobal('fetch',send);
 const r=await online({term:'纯碱',withBaidu:true},'local-test');
 expect(r.items).toHaveLength(2);
 expect(r.errors).toHaveLength(3);
 expect(r.items.every((d:{url:string})=>trustedCitation(d.url))).toBe(true);
 expect(send.mock.calls.slice(1).every(([,opts])=>!opts.headers?.Authorization)).toBe(true);
 send.mockClear();
 await online({term:'纯碱',domestic:true});
 expect(send).not.toHaveBeenCalled();
 expect(trustedCitation('https://www.gov.cn.example.org/')).toBe(false);
 expect(trustedCitation('https://example.org@www.gov.cn/')).toBe(false);
 expect(trustedCitation('https://pubchem.ncbi.nlm.nih.gov/compound/10340')).toBe(true);
 expect(trustedCitation('https://doi.org/10.1000/test')).toBe(true)
})
