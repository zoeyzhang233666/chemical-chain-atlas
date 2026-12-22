import {createRequire} from 'node:module';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {it,expect,vi,afterEach} from 'vitest';
import {builtins} from '../src/library/presentation.js';
import {decodeArchive,validateMap,trustedCitation} from '../src/library/sheets.js';
const {createModel,online}=createRequire(import.meta.url)('../desktop/atlas-model.cjs');
const folders:string[]=[];
afterEach(()=>{vi.unstubAllGlobals();for(const dir of folders.splice(0))rmSync(dir,{force:true,recursive:true})});
async function bridge(){
 const folder=mkdtempSync(join(tmpdir(),'chain-test-'));folders.push(folder);
 const model=createModel(folder,{isEncryptionAvailable:()=>false});
 await model('save',{key:'dummy-secret'});
 return model
}
const input={id:'task',topic:'测试专题',material:'模拟资料'};
const output=JSON.stringify(builtins[1]);
function sse(value:string,finish='stop'){
 const line=(delta:object,reason?:string)=>'data: '+JSON.stringify({choices:[{delta,finish_reason:reason}]})+'\r\n\r\n';
 const bytes=Buffer.from(': ping\n\n'+line({reasoning_content:'unpublished-reasoning'})+line({content:value.slice(0,155)})+line({content:value.slice(155)},finish)+'data: [DONE]\n\n');
 return new Response(new ReadableStream({start(c){
  for(let i=0;i<bytes.length;i+=13)c.enqueue(bytes.subarray(i,i+13));
  c.close()
 }}),{headers:{'Content-Type':'text/event-stream'}})
}
it('recovers truncated streams once, split UTF-8 and private progress',async()=>{
 const model=await bridge(),events=vi.fn();
 const send=vi.fn().mockResolvedValueOnce(sse(output.slice(0,420),'length')).mockResolvedValueOnce(sse(output));
 vi.stubGlobal('fetch',send);
 const r=await model('generate',input,events);
 expect(r.repaired).toBe(true);expect(r.data.down).toEqual(builtins[1].down);
 expect(send).toHaveBeenCalledTimes(2);
 expect(JSON.parse(send.mock.calls[0][1].body)).toMatchObject({stream:true,response_format:{type:'json_object'}});
 expect(JSON.stringify(events.mock.calls)).not.toMatch(/模拟资料|dummy-secret|unpublished-reasoning/);
 expect(events.mock.calls.map(([x])=>x.phase)).toContain('repair')
});
it('normalizes multiline prose and a redundant endpoint locally',async()=>{
 const model=await bridge();
 const original=builtins[1],first=[input.topic,...original.down[0]];
 const send=vi.fn(async()=>sse(JSON.stringify({...original,down:[first,first,...original.down.slice(1)],summary:original.summary+'\n引用'})));
 vi.stubGlobal('fetch',send);
 const {data}=await model('generate',input);
 expect(data.down).toEqual(original.down);expect(data.summary).not.toContain('\n');expect(send).toHaveBeenCalledTimes(1)
});
it('corrects invalid paths and stops after a second invalid response',async()=>{
 const model=await bridge();
 const send=vi.fn(async()=>sse(output));vi.stubGlobal('fetch',send);
 await expect(model('generate',input,vi.fn(),async()=>'下游分支不足')).rejects.toThrow('下游分支不足');
 expect(send).toHaveBeenCalledTimes(2)
});
it('cancel affects only the matching run and releases the lock',async()=>{
 const model=await bridge();
 vi.stubGlobal('fetch',vi.fn((_url,{signal})=>new Promise((_,reject)=>{
  signal.addEventListener('abort',()=>reject(signal.reason),{once:true})
 })));
 const pending=model('generate',input);
 expect(await model('cancel',{id:'other'})).toBe(false);
 expect(await model('cancel',{id:'task'})).toBe(true);
 await expect(pending).rejects.toThrow('已停止');
 const send=vi.fn().mockResolvedValueOnce(new Response('unsupported response_format',{status:400})).mockResolvedValueOnce(sse(output));
 vi.stubGlobal('fetch',send);
 expect((await model('generate',input)).data.up).toEqual(builtins[1].up);
 expect(JSON.parse(send.mock.calls[1][1].body).response_format).toBeUndefined()
});
it('avoids retries on authentication or insufficient evidence',async()=>{
 const model=await bridge(),send=vi.fn().mockResolvedValueOnce(new Response('secret',{status:401})).mockResolvedValueOnce(sse('{"error":"缺材料"}'));
 vi.stubGlobal('fetch',send);
 await expect(model('generate',input)).rejects.toThrow('密钥无效');
 await expect(model('generate',input)).rejects.toThrow('资料不足');
 expect(send).toHaveBeenCalledTimes(2)
});
it('checks entire topic archive, re-derives ids and handles prior exports',()=>{
 const d=validateMap({topic:'测试专题',data:builtins[1],model:'test'});
 const history={active:'0',revisions:[{...d,revision:'forged',created:new Date().toISOString()}]};
 const file={format:'chemical-chain-atlas/maps',version:1,topics:[history]};
 const decoded=decodeArchive(file);
 expect(decoded[0].revisions[0].revision).toMatch(/^[0-9a-f]{16}$/);
 expect(decodeArchive({map:d,history})).toEqual(decoded);
 expect(()=>decodeArchive({...file,topics:[{...history,active:'1'}]})).toThrow();
 expect(()=>decodeArchive({...file,topics:[history,history]})).toThrow();
 expect(()=>decodeArchive({...file,topics:[{...history,revisions:[{...history.revisions[0],references:[{url:'file:///tmp/evil',title:'a'}]}]}]})).toThrow()
});
it('paginates intent searches and keeps only source records with relevant text',async()=>{
 const queries:URL[]=[];
 vi.stubGlobal('fetch',vi.fn(async(s:string)=>{
  const u=new URL(s);queries.push(u);
  if(u.hostname==='www.osti.gov')return Response.json([{title:'Pigment applications',description:'Titanium dioxide is a pigment used in coatings for industrial applications.',osti_id:'123'}]);
  if(u.hostname==='api.datacite.org')return Response.json({data:[{id:'10.1000/test',attributes:{titles:[{title:'Another topic'}],descriptions:[{description:'This publication is only about a completely unrelated topic.'}]}}]});
  throw Error('unavailable')
 }));
 const out=await online({term:'钛白粉',english:'Titanium dioxide',focus:'颜料',translation:'pigment',page:2,cursor:'cursor-test'});
 expect(out.items).toHaveLength(1);
 expect(trustedCitation(out.items[0].url)).toBe(true);
 expect(queries.find(q=>q.hostname==='www.osti.gov')?.searchParams.get('q')).toContain('pigment');
 expect(queries.find(q=>q.hostname==='api.crossref.org')?.searchParams.get('offset')).toBe('20');
 expect(queries.find(q=>q.hostname==='www.ebi.ac.uk')?.searchParams.get('cursorMark')).toBe('cursor-test');
 expect(queries.some(q=>q.hostname.endsWith('wikipedia.org'))).toBe(false)
});
