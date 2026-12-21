import {expect,it} from 'vitest';
import {chainAtlas} from '../web/src/lib/chain-atlas.js';
import {entriesByKey,atlasMatch,nodeChart,crossSection,selectedPaths} from '../src/library/handbook.js';
import {builtins,layout,vector} from '../src/library/presentation.js';
import {chainBrief} from '../src/library/brief.js';

it('resolves both complete directories to a chart and keeps the selected occurrence',()=>{
 let n=0;
 for(const [track,tree] of Object.entries(chainAtlas))for(const row of tree.entries){
  const key=(track==='source'?'s':'a')+row.id;
  const p=entriesByKey.get(key);
  if(!row.label||!p||p.title!==row.label||p.term!==(row.chemical?.name||row.label))throw Error('refresh the directory at '+key);
  const m=atlasMatch(p.term,key);
  if(!m.sheet||!m.sheet.sections.length||!selectedPaths(m.sheet,m.term,m.mode).length)throw Error('missing page at '+key);
  const local=nodeChart(p);
  if(!local.focus||!layout(local.card).nodes.some(x=>x.label===local.focus))throw Error('focus missing at '+key);
  n++;
 }
 expect(n).toBe(entriesByKey.size)
},20000);
it('does not infer material transformations from a directory or colorant',()=>{
 const p=entriesByKey.get('a0.2.2.0')!;
 const svg=vector(nodeChart(p).card);
 expect(svg).toContain('stroke-dasharray');
 expect(svg).not.toContain('l-7,-3.7');
 const m=crossSection(atlasMatch('橡胶'))!;
 expect(m.card?.up.some(r=>r.includes('天然橡胶'))).toBe(true);
 expect(m.card?.up.some(r=>r.includes('钛白粉'))).toBe(false);
 expect(m.paths.every(x=>x.via.length)).toBe(true)
});
it('keeps context bounded and supports paging and directional filtering',async()=>{
 const args={query:'丙烯',view:'brief',direction:'down' as const,offset:0,limit:5};
 const a=await chainBrief(builtins,args,[],[]);
 expect(JSON.stringify(a).length).toBeLessThanOrEqual(1350);
 expect(a.paths.every((r:string[])=>r[0]==='丙烯')).toBe(true);
 const b=await chainBrief(builtins,{...args,offset:a.next},[],[]);
 expect(b.paths.some((p:string[])=>a.paths.some((q:string[])=>p.join()===q.join()))).toBe(false);
 const f=await chainBrief(builtins,{...args,query:'淀粉',view:'evidence',branch:'赤铁矿'},[],[]);
 expect(f.evidence[0].fact).toContain('反浮选')
});

it('keeps original-book evidence, separates role-qualified events and ignores unsupported co-occurrence',async()=>{
 const args={query:'聚乙烯蜡',view:'brief',direction:'both' as const,offset:0,limit:6};
 const e={event:'a',title:'聚乙烯蜡的应用',document:'书',digest:'d',proposals:[{inputs:[args.query],product:'涂料',role:'应用'}]};
 const book={book:'b',seq:1,lo:0,hi:5,title:'书',chapter:'用途',before:'',match:args.query,after:'是常见的增稠剂'};
 const out=await chainBrief(builtins,args,[],[{...e,excerpt:'聚乙烯蜡用于涂料。'}],[book]);
 expect(out.local.event).toBe('a');
 expect(out.book.seq).toBe(1);
 expect(out.topic).toBe('聚乙烯蜡');
 expect(out.paths.length).toBeGreaterThan(2);
 expect(out.paths.every((r:string[])=>r[0]===args.query||r.at(-1)===args.query)).toBe(true);
 expect(JSON.stringify(out).length).toBeLessThanOrEqual(1350);
 const neg=await chainBrief(builtins,args,[],[{...e,excerpt:'聚乙烯蜡不能用于该涂料。'}]);
 expect(neg.local).toBeUndefined()
})

import {locator} from '../src/library/anchors.js';
it('matches exact surviving text around an EPUB image marker, rejecting missing or repeated evidence',()=>{
 const body='该产品用于多种涂层，正文后附应用范围及材料说明。';
 const raw=body.replace('正文','[图:res_0004.png] 正文');
 const ch={seq:0,body,title:'产品概述',href:'01.xhtml'};
 const locate=locator([ch],'ebook');
 expect(locate(raw,'')?.hi).toBe(body.length);
 expect(locate('[图:res_0004.png]','')).toBeNull();
 expect(locate(raw.replace('.png',' 内容'),'')).toBeNull();
 expect(locator([ch,{...ch,seq:1}],'ebook')(raw,'')).toBeNull()
})

it('follows labeled catalog entries and reverse aliases without inventing transformations',()=>{
 const node=[...entriesByKey.values()].find(p=>p.term==='涂料 ← C-2641')!;
 expect(atlasMatch(node.term,node.key).mode).toBe('product');
 expect(atlasMatch(node.term,node.key).node?.title).toContain('C-2641');
 expect(atlasMatch('NaOH ← C-2612').sheet?.topic).toBe('烧碱');
 for(const [name,abbr] of [['高密度聚乙烯','HDPE'],['低密度聚乙烯','LDPE'],['聚酰胺6','PA6']]){
  const x=crossSection(atlasMatch(name)),y=crossSection(atlasMatch(abbr));
  expect(x?.paths.length).toBeGreaterThan(0);expect(x?.paths).toEqual(y?.paths)
 }
 expect(atlasMatch('高密度聚乙烯').sheet?.topic).toBe('聚乙烯');
 expect(atlasMatch('四氯化钛').sheet?.topic).toBe('钛白粉');
})

it('centers a multi-topic branch on the searched material and preserves its editorial sources',async()=>{
 const out=await chainBrief(builtins,{query:'甲基纤维素',view:'wiki',direction:'both',offset:0,limit:6},[],[]);
 expect(out.wiki).toContain('# 甲基纤维素产业链');
 expect(out.wiki).toContain('混悬稳定剂');
 expect(out.wiki).toContain('悬浮聚合');
 expect(out.wiki).toContain('药用辅料学');
 expect(out.wiki).not.toContain('# 生物质产业链');
})
