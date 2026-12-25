import {afterEach,describe,expect,it,vi} from 'vitest';
import {configOf,setModel,vectorAction} from '../src/library/semantic.js';
import {bundleTables,core} from '../src/library/transfer-tables.js';
import {header} from '../src/library/project-dump.js';

const provider={base:'http://127.0.0.1:11434/v1',model:'bge-m3'};
afterEach(()=>{setModel(null);vi.unstubAllGlobals()});
describe('project transfer',()=>{
 it('exports only the selected project to DUMP, with nullable legacy values as text',()=>{
  for(const t of core)expect(t.sql).toContain('$1');
  const chunks=core.find(t=>t.name==='source_chunks')!;
  expect(chunks.sql).toContain('embedding::text');
  expect(chunks.sql).not.toMatch(/embedding is not null/i);
  expect(header(chunks.name,chunks.columns)).toContain('COPY sag_project.source_chunks (');
  expect(core.map(t=>t.name)).not.toContain('atlas_library_state');
  expect(bundleTables(true).find(t=>t.name==='atlas_library_state')?.sql).toContain("key like 'map28:%'");
  for(const t of bundleTables(true))expect(t.columns).not.toMatch(/password|api_key|credential/i);
 });
 it('separates model revisions, independent of keys and an optional route suffix',()=>{
  const {engine}=configOf(provider);
  expect(configOf({...provider,base:provider.base+'/embeddings',key:'dummy'}).engine).toBe(engine);
  for(const change of [{model:'other'},{revision:'v2'},{base:'https://example.org/v1'}]){
   expect(configOf({...provider,...change}).engine).not.toBe(engine);
  }
  expect(()=>configOf({...provider,base:'http://example.org'})).toThrow();
  expect(()=>configOf({...provider,base:'https://example.org/?key=invalid'})).toThrow();
 });
 it('never contacts a provider before manual action and never exposes saved credentials',async()=>{
  const db=await import('../src/db/pool.js');
  const probe=vi.spyOn(db.pool,'query').mockResolvedValue({rowCount:0} as never);
  const fetch=vi.fn(async()=>Response.json({data:[{index:0,embedding:[1,0.1,0.2]}]}));
  vi.stubGlobal('fetch',fetch);
  await expect(vectorAction('test',{})).rejects.toThrow('配置');
  expect(setModel({...provider,key:'dummy'})).not.toHaveProperty('key');
  expect(await vectorAction('progress',{})).toBeNull();
  expect(fetch).not.toHaveBeenCalled();
  expect(await vectorAction('test',{})).toEqual({dims:3});
  probe.mockRestore();expect(fetch).toHaveBeenCalledTimes(1);
  expect(fetch).toHaveBeenCalledWith(provider.base+'/embeddings',expect.objectContaining({
   body:JSON.stringify({model:provider.model,input:['同一原料经不同工艺可得到多种产品。']}),redirect:'error'
  }));
 });
 it('rejects malformed or all-zero embeddings',async()=>{
  setModel(provider);
  for(const data of [[],[{embedding:[0,0]}],[{index:1,embedding:[2]}],[{embedding:[null]}]]){
   vi.stubGlobal('fetch',async()=>Response.json({data}));
   await expect(vectorAction('test',{})).rejects.toThrow();
  }
 });
});
