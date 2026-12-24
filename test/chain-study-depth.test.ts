import {it,expect,vi,afterEach} from 'vitest';
import {createRequire} from 'node:module';
import {studyTree} from '../src/library/study.js';
import {studyDepth,studyPlan,researchTerms} from '../src/library/depth.js';
import {oilStudy as d} from '../src/library/oil-study.js';
import {sectionRefs,markdown,vector,layout,builtins,type Sheet} from '../src/library/presentation.js';
import {validateMap,decodeArchive} from '../src/library/sheets.js';
import {chainBrief} from '../src/library/brief.js';
const {generate}=createRequire(import.meta.url)('../desktop/atlas-stream.cjs');
const study=d.study!;
const thin={...d,down:study.branches!.map(r=>r.slice(1))};
const model='sample';
const save=(data:Sheet)=>validateMap({topic:'新深研',model,study,data,references:d.references},true);
afterEach(()=>vi.unstubAllGlobals());

it('detects an echo of the original, cosmetic changes, and one untouched arm of the focus',()=>{
 expect(studyDepth(save(thin))!.added).toEqual([]);
 const filler={...thin,down:thin.down.map(r=>[...r,'质量检测~合格','下游企业'])};
 expect(studyDepth(save(filler))!.added).toEqual([]);
 const half={...thin,down:[d.down[0],thin.down[1]]};
 expect(studyDepth(save(half))!.gaps).toEqual(['车用柴油']);
 expect(studyDepth(save(half))!.issue).toContain('车用柴油');
 expect(studyDepth(save(d))!.issue).toBe('');
 expect(studyDepth(save({...d,sections:Array(5).fill({...d.sections[0],body:'选区材料仅说明顺序。'.repeat(30)})}))!.issue).toContain('独立段落');
 expect(studyDepth(save({...d,sections:d.sections.map(s=>({...s,body:'质量约束与买方采购。'.repeat(15)}))}))!.issue).toContain('正文');
});
it('keeps selected branch detail and its reference titles through save, import and export',()=>{
 const full=save(d);
 expect(full.down).toHaveLength(11);
 expect(layout(full).nodes.length).toBeGreaterThan(36);
 const archive={format:'chemical-chain-atlas/maps',version:1,topics:[{active:'0',revisions:[full,save(thin)].map(x=>({...x,created:new Date().toISOString()}))}]};
 const [current,old]=decodeArchive(archive)[0].revisions;
 expect(current.comparison).toEqual(d.comparison);
 expect(old.down).toEqual(thin.down);
 expect(sectionRefs(current.sections[0],current)).toHaveLength(2);
 expect(sectionRefs(current.sections[0],{...current,references:[]})).toEqual([]);
 expect(markdown(current)).toContain('关键差异');
 expect(vector(current)).toContain('减压蜡油');
});
it('retrieves endpoints of separate branches before the shared root and limits public hints',()=>{
 const plan=studyPlan(study);
 expect(plan.terms.slice(0,2)).toEqual(['航空煤油','车用柴油']);
 expect(plan.edition).toBe(d);
 expect(plan.text).toContain('加氢裂化');
 expect(plan.text.length).toBeLessThanOrEqual(3300);
 expect(plan.text).not.toMatch(/\b[a-f0-9]{64}\b|bookId|eventId/);
 const other={owner:'乙烯',focus:'乙烯',path:['乙烯','聚乙烯']};
 expect(studyPlan(other).edition).toBeUndefined();
 expect(studyPlan(other).text).toContain('聚乙烯');
 expect(studyPlan(other).text).not.toContain('车用柴油');
 expect(researchTerms({...other,path:['冷门示例牌号']})).toContain('冷门示例牌号');
});
it('offers the editorial study to MCP and returns correct focused paths and full Wiki',async()=>{
 const lookup=(query:string,view:string)=>chainBrief(builtins,{query,view,direction:'both',offset:0,limit:12},[],[]);
 expect((await lookup('原油','brief')).studies).toContain(d.topic);
 const detail=await lookup(d.topic,'paths');
 expect(detail.parent).toBe('原油');
 expect(detail.paths.every((x:string[])=>x[0]==='原油')).toBe(true);
 expect(detail.paths.length).toBe(11);
 expect((await lookup(d.topic,'wiki')).wiki).toContain('机场油库');
});
async function mock(first:Sheet,second:Sheet|string){
 const send=vi.fn();
 for(const item of [first,second])send.mockResolvedValueOnce(Response.json({choices:[{message:{content:typeof item==='string'?item:JSON.stringify(item)}}]}));
 vi.stubGlobal('fetch',send);
 const answer=await generate({url:'https://example.invalid',model,system:'study',user:JSON.stringify({topic:'原油',study}),cancel:new AbortController().signal,progress:vi.fn(),check:async(x:Sheet)=>{
  const depth=studyDepth(save(x))!;
  return depth.issue?{quality:depth.issue,score:depth.score}:''
 }});
 return {answer,send}
}
it('uses one call for substantive work, at most one follow-up for an echo, and preserves a draft if it still fails',async()=>{
 const pass=await mock(d,thin);
 expect(pass.send).toHaveBeenCalledTimes(1);
 const deep=await mock(thin,d);
 expect(deep.send).toHaveBeenCalledTimes(2);
 expect(JSON.parse(deep.send.mock.calls[1][1].body).messages[2].content).toContain('车用柴油');
 expect(deep.answer.data.down).toHaveLength(11);
 for(const second of [thin,'{"up":']){
  const bad=await mock(thin,second);
  expect(bad.send).toHaveBeenCalledTimes(2);
  expect(bad.answer.quality).toContain('展开');
  expect(bad.answer.data.down).toHaveLength(2)
 }
});

it('uses a single right-aligned caption for wide and narrow nested study diagrams',()=>{
 const branch={...d,model,study:{...study,owner:'深研 · 煤油馏分 · 民航客运与民航货运'},up:[['原油']]};
 const wide=vector(branch);
 expect(wide).toContain('原图 · 深研');
 expect(wide.match(/y="30" text-anchor="end"/g)).toHaveLength(1);
 expect(wide.match(/AI 辅助编写/g)).toHaveLength(1);
 const narrow=vector({...branch,subtitle:'航空燃料产业链研究'.repeat(5),down:[['炼厂']]});
 expect(narrow).not.toContain('航空燃料产业链研究'.repeat(5));
 expect(narrow.match(/y="30" text-anchor="end"/g)).toHaveLength(1);
});

it('groups only the selected study, its children and their children once for removal',()=>{
 const link=(topic:string,owner:string):Sheet=>({...d,topic,study:{...study,owner}});
 const root=link('分流','原油'),child=link('航煤','分流'),leaf=link('交付','航煤');
 const maps=[leaf,link('其他研究','原油'),child,root,leaf];
 expect(studyTree(root,maps)).toEqual([root,child,leaf]);
 expect(studyTree(child,maps)).toEqual([child,leaf]);
 const cycle=link('分流','交付');
 expect(studyTree(cycle,[cycle,child,leaf])).toEqual([cycle,child,leaf]);
});
