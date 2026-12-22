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
it('searches without a key, permits domestic-only results and never fabricates missing PDF excerpts',async()=>{
 const send=vi.fn(async(url:string,init:any)=>{
  if(init.headers?.Authorization)throw Error('key leak');
  if(url.startsWith('https://www.cninfo.com.cn/'))return Response.json({announcements:[
   {announcementTitle:'纯碱扩建',adjunctUrl:'finalpage/2026-04-01/1234.PDF'},
   {announcementTitle:'纯碱投产',adjunctUrl:'finalpage/2026-03-01/5678.PDF'},
   {announcementTitle:'纯碱投资',adjunctUrl:'https://bad.example.org/'},
   {announcementTitle:'纯碱交割',adjunctUrl:'finalpage/2026-02-11/7700.PDF'}
  ]});
  if(url.includes('pubchem.ncbi.nlm.nih.gov'))return Response.json({InformationList:{Information:[{CID:42,Title:'Sample'},{CID:42,Description:'Example'}]}});
  throw Error('offline')
 });
 const read=vi.fn(async(url:string)=>url.endsWith('1234.PDF')?{page:3,text:'原料和产能'}:undefined);
 vi.stubGlobal('fetch',send);
 const r=await online({term:'纯碱'},read);
 expect(r.items).toHaveLength(3);
 expect(r.items[0].title).toContain('PubChem');
 expect(r.items[1].url).toContain('1234.PDF#page=3');
 expect(r.items[2].linkOnly).toBe(true);
 expect(r.errors).toEqual(expect.arrayContaining(['Crossref','OpenAlex','OpenAIRE','DataCite','OSTI','Europe PMC','中文维基百科']));
 expect(r.items.every((d:{url:string})=>trustedCitation(d.url))).toBe(true);
 expect(send.mock.calls.every(([,opts])=>!opts.headers?.Authorization)).toBe(true);
 expect(read.mock.calls.every(([url])=>url.startsWith('https://static.cninfo.com.cn/finalpage/'))).toBe(true);
 send.mockClear();
 await online({term:'纯碱',domestic:true},read);
 expect(send.mock.calls.map(([u])=>new URL(u).hostname).sort()).toEqual(['sousuo.www.gov.cn','www.cninfo.com.cn']);
 expect(trustedCitation('https://europepmc.org/article/MED/12345')).toBe(true);
 expect(trustedCitation('https://europepmc.org/out?target=evil')).toBe(false);
 expect(trustedCitation('https://www.gov.cn.example.org/')).toBe(false);
 expect(trustedCitation('https://example.org@www.gov.cn/')).toBe(false);
 expect(trustedCitation('https://pubchem.ncbi.nlm.nih.gov/compound/10340')).toBe(true);
 expect(trustedCitation('https://doi.org/10.1000/test')).toBe(true)
})
it('does not mistake polyacrylamide for polypropylene in disclosures',async()=>{
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({announcements:[
  {announcementTitle:'聚丙烯酰胺建设',adjunctUrl:'finalpage/2026-04-01/1111.PDF'},
  {announcementTitle:'聚丙烯薄膜建设',adjunctUrl:'finalpage/2026-04-01/2222.PDF'}
 ]})));
 const r=await online({term:'聚丙烯',domestic:true},async()=>({page:3,text:'聚丙烯薄膜项目'}));
 expect(r.items.map((i:{url:string})=>i.url)).toEqual(['https://static.cninfo.com.cn/finalpage/2026-04-01/2222.PDF#page=3'])
})
