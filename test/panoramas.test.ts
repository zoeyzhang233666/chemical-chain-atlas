import {expect,it,describe,vi} from 'vitest';
import {createRequire} from 'node:module';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import {builtins,layout,vector,markdown,knownMember,findMap} from '../src/library/presentation.js';
import {validateMap} from '../src/library/sheets.js';
import {figuresIn} from '../src/library/illustrations.js';
const {createModel,parseOutput}=createRequire(import.meta.url)('../desktop/atlas-model.cjs');

describe('专题与图文',()=>{
 it('all topics render deterministically with no overlapping nodes',()=>{
  expect(builtins.length).toBeGreaterThanOrEqual(30);
  for(const d of builtins){
   expect(validateMap({topic:d.topic,study:d.study,data:d,model:'mock-test'}).topic).toBe(d.topic);
   const {nodes,width,height}=layout(d);
   expect(d.down.length).toBeGreaterThanOrEqual(10);
   expect(d.sections.length).toBeGreaterThanOrEqual(3);
   expect(markdown(d)).not.toMatch(/eventId|chunkId|查看研究任务/);
   expect(vector(d)).toBe(vector(d));
   for(const n of nodes){
    if(n.x-n.w/2<0||n.y-n.h/2<0||n.x+n.w/2>width||n.y+n.h/2>height)throw Error('outside '+d.topic+n.label);
    for(const m of nodes.slice(n.id+1)){
     if(Math.abs(n.x-m.x)<(n.w+m.w)/2&&Math.abs(n.y-m.y)<(n.h+m.h)/2)throw Error('collision '+d.topic+n.label+' '+m.label)
    }
   }
  }
 });
 it('aliases, original sources, branches and CAS',()=>{
  expect(findMap('Na₂CO₃')?.topic).toBe('纯碱');
  expect(findMap('115-07-1')?.topic).toBe('丙烯');
  expect(findMap('PE')?.topic).toBe('聚乙烯');
  expect(knownMember('79-10-7').some(p=>p.sheet.topic==='丙烯')).toBe(true);
  expect(findMap('海水/盐湖/卤水资源')?.topic).toBe('卤水资源')
 });
 it('enforces source and path boundaries',()=>{
  const value={topic:'示例品种',model:'mock-test',data:builtins[1]};
  expect(validateMap(value).topic).toBe('示例品种');
  expect(()=>validateMap({...value,data:{...value.data,up:[['示例品种']]}})).toThrow();
  expect(()=>validateMap({...value,data:{...value.data,down:[['异常']]}})).toThrow();
  expect(()=>validateMap({...value,references:[{title:'非法',url:'file:///etc/hosts'}]})).toThrow();
  expect(()=>validateMap({...value,data:{...value.data,up:[['<script>']]}})).toThrow();
  expect(vector({...builtins[0],topic:'&</text><script>'})).not.toContain('<script>')
 });
 it('resolves nearby image and table coordinates',()=>{
  const got=figuresIn(['例文',{tag:'img',attrs:{asset:'abc'},children:[]},{tag:'table',attrs:{},children:[{tag:'tr',attrs:{},children:[{tag:'td',attrs:{},children:['10']}]}]}]);
  expect(got[0].at).toBe(2);expect(got[1].cells).toEqual([['10']])
 })
});
describe('local APIHub integration',()=>{
 it('accepts fenced JSON and rejects incomplete output',()=>{
  expect(parseOutput('```json\n{"x":1}\n```')).toEqual({x:1});
  expect(()=>parseOutput('incomplete {')).toThrow();
 });
 it('only sends a key to the configured TLS origin and keeps private fields out of renderer status',async()=>{
  const tmp=fs.mkdtempSync(path.join(os.tmpdir(),'atlas-ephemeral-'));
  const key='unit-test-placeholder';
  const storage={isEncryptionAvailable:()=>true,encryptString:(s:string)=>Buffer.from(s.split('').reverse().join('')),decryptString:(s:Buffer)=>s.toString().split('').reverse().join('')};
  const bridge=createModel(tmp,storage);
  try{
   const response=vi.fn(async(url:string,opts:any)=>{
    expect(url).toBe('https://apihub.chem-cloud.cn/v1/chat/completions');
    expect(opts.redirect).toBe('error');expect(opts.headers.Authorization).toBe('Bearer '+key);
    expect(JSON.parse(opts.body).messages[1].content).not.toContain(key);
    return Response.json({choices:[{message:{content:JSON.stringify(builtins[1])}}]})
   });
   vi.stubGlobal('fetch',response);
   expect(JSON.stringify(await bridge('save',{key}))).not.toContain(key);
   expect(fs.readFileSync(path.join(tmp,'atlas-model-v1.json'),'utf8')).not.toContain(key);
   const actual=await createModel(tmp,storage)('generate',{topic:'示例',material:''});
   expect(validateMap({topic:'示例',...actual}).down).toEqual(builtins[1].down);
   expect(response).toHaveBeenCalledTimes(1);
   expect((await bridge('clear')).hasKey).toBe(false);
   await expect(bridge('generate',{topic:'x',material:''})).rejects.toThrow()
  }finally{vi.unstubAllGlobals();fs.rmSync(tmp,{recursive:true,force:true})}
 })
});
