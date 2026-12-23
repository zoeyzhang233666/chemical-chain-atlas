import {it,expect,vi,afterEach} from 'vitest';
import {createRequire} from 'node:module';
import {mkdtempSync,rmSync,readFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {builtins,head,layout,markdown,vector,type Sheet} from '../src/library/presentation.js';
import {validateMap,decodeArchive} from '../src/library/sheets.js';
import {branchContext,studiesOf} from '../src/library/study.js';
import {chainBrief} from '../src/library/brief.js';

const require=createRequire(import.meta.url);
const {createModel}=require('../desktop/atlas-model.cjs');
const {exportLibrary}=require('../desktop/library-export.cjs');
const dirs:string[]=[];
function temp(){
 const dir=mkdtempSync(join(tmpdir(),'study-'));dirs.push(dir);return dir
}
afterEach(()=>{vi.unstubAllGlobals();for(const d of dirs.splice(0))rmSync(d,{recursive:true,force:true})});

const parent=builtins.find(x=>x.topic==='原油')!;
const graph=layout(parent);
const path=['煤油馏分','柴油馏分','加氢精制','航空煤油','车用柴油'];
const branches=branchContext(graph.routes,graph.nodes.filter(n=>path.includes(head(n.label))).map(n=>n.id));
const study={focus:'原油',owner:'原油',mode:'selection' as const,path,branches};
const topic='深研 · 原油 · 煤油与柴油';
const params={topic,study,model:'mock'};
const data={subtitle:'两条中间馏分路线',summary:'煤油馏分和柴油馏分在原油加工中有共同的起点，后续加工和去向取决于两条支线各自的产品要求。',
 up:[],down:branches.map(r=>r.slice(1)),sections:parent.sections.slice(0,3)};

it('accepts the five-node oil selection with two paths sharing one first process, without weakening ordinary maps',()=>{
 expect(branches).toEqual([['原油','常压蒸馏','煤油馏分','加氢精制','航空煤油'],['原油','常压蒸馏','柴油馏分','加氢精制','车用柴油']]);
 const d=validateMap({...params,data},true);
 expect(d.down).toEqual(data.down);
 expect(vector(d)).not.toContain('NaN');
 expect(layout(d).nodes.filter(n=>n.label==='常压蒸馏')).toHaveLength(1);
 expect(()=>validateMap({...params,study:undefined,data})).toThrow('衍生品');
 expect(()=>validateMap({...params,topic:'原油',data})).toThrow('原图');
 expect(()=>validateMap({...params,study:{...study,path:[...path,'遗漏品种']},data},true)).toThrow('遗漏品种')
});
it('retains the original scaffold without making the click order a new route or changing a prior revision',()=>{
 const d=validateMap({...params,data:{...data,down:[path,['原油','原油'],...data.down]}},true);
 expect(d.down).toEqual(data.down);
 const extended=validateMap({...params,data:{...data,down:[['常压蒸馏','煤油馏分','加氢精制','调合','航空煤油','民航']] }},true);
 expect(extended.down).toEqual([['常压蒸馏','煤油馏分','加氢精制','调合','航空煤油','民航'],data.down[1]]);
 const local=validateMap({...params,study:{...study,focus:'柴油馏分'},data:{...data,down:[],summary:data.summary+'航空煤油需要独立比较。'}},true);
 expect(local.up).toEqual([['原油','常压蒸馏']]);
 expect(local.down).toEqual([['加氢精制','车用柴油']]);
 expect(()=>validateMap({...params,data:{...data,down:[]}})).toThrow('缺少');
 expect(()=>validateMap({...params,data:{...data,down:[['<script>']] }},true)).toThrow()
});
it('permits a single selected upstream segment and requires an ordered path',()=>{
 const part={focus:'航空煤油',owner:'原油',path:['煤油馏分','加氢精制','航空煤油']};
 const d=validateMap({...params,study:part,data:{...data,down:[]}},true);
 expect(d.up).toEqual([['煤油馏分','加氢精制']]);
 expect(d.down).toEqual([]);
 expect(()=>validateMap({...params,study:part,data:{...data,up:[['加氢精制','煤油馏分']],down:[]}})).toThrow('先后顺序');
});
it('uses the dedicated study prompt, preserves original paths and finishes in one model call',async()=>{
 const model=createModel(temp(),{isEncryptionAvailable:()=>false});
 await model('save',{key:'demo-only'});
 const send=vi.fn(async(_url:string,init:any)=>{
  const payload=JSON.parse(init.body);
  expect(payload.messages[0].content).not.toContain('至少 4 条');
  expect(JSON.parse(payload.messages[1].content).study.branches).toEqual(branches);
  return Response.json({choices:[{message:{content:JSON.stringify({...data,up:undefined,down:['原油 → 常压蒸馏 → 煤油馏分 → 加氢精制 → 航空煤油']})}}]})
 });
 vi.stubGlobal('fetch',send);
 const out=await model('generate',{id:'test',topic:'原油',title:topic,study,material:'对照支线'},vi.fn(),async(result:unknown)=>{
  try{validateMap({...params,data:result},true);return ''}catch(e){return String(e)}
 });
 expect(out.repaired).toBe(false);expect(send).toHaveBeenCalledTimes(1);
 expect(validateMap({...params,data:out.data},true).down).toEqual(data.down)
});
it('exports the parent and children, isolates sibling exports and recovers both directions through MCP',async()=>{
 const d=validateMap({...params,data},true);
 const sibling={...d,topic:topic+' 2'};
 const maps=[parent,d,sibling];
 expect(studiesOf('原油',maps)).toHaveLength(2);
 const history=(m:Sheet)=>({active:'0',revisions:m===parent?[]:[{...m,created:new Date().toISOString()}]});
 const api=async(url:string)=>{
  if(!url)return {books:[]};
  if(url==='/maps')return {maps};
  const map=maps.find(m=>m.topic===new URL(url,'https://localhost').searchParams.get('topic'))!;
  return {map,history:history(map),wiki:markdown(map,maps),svg:vector(map)}
 };
 for(const root of [parent,d]){
  const path=await exportLibrary(temp(),temp(),'map',root.topic,api);
  const pack=JSON.parse(readFileSync(join(path,'专题与深研-跨机导入.json'),'utf8'));
  const restored=decodeArchive(pack).map(t=>t.revisions[0]);
  expect(restored.length).toBe(root===parent?2:1);
  expect(restoreNames(restored)).toContain(topic);
  expect(restored[0].study).toEqual(study);
  expect(restored[0].down).toEqual(data.down);
  const brief=(query:string)=>chainBrief([parent,...restored],{query,view:'brief',direction:'both',offset:0,limit:6},[],[]);
  expect((await brief('原油')).studies).toContain(topic);
  expect((await brief(topic)).parent).toBe('原油');
  expect(markdown(parent,[parent,...restored])).toContain('[['+topic+']]')
 }
 function restoreNames(list:Sheet[]){return list.map(m=>m.topic)}
});
