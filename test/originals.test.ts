
import {it,expect,describe} from 'vitest';
import {mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {strToU8,zipSync} from 'fflate';
import {readEpub,hits} from '../src/library/epub.js';
import {locator} from '../src/library/anchors.js';
import {infer,canonical} from '../src/library/routes.js';
import {diagram} from '../src/library/diagram.js';
import {proposals} from '../src/library/research.js';

describe('original EPUB',()=>{
 it('renders structural content and suppresses scripts and remote URLs',()=>{
  const tmp=mkdtempSync(join(tmpdir(),'epub-'));
  const bytes=zipSync({
   'META-INF/container.xml':strToU8('<container><rootfile full-path="book.opf"/></container>'),
   'book.opf':strToU8('<package><title>测试书</title><manifest><item id="a" href="a.xhtml"/><item id="pic" href="x.png" media-type="image/png"/><item id="t" href="nav.xhtml" properties="nav"/></manifest><spine><itemref idref="a"/></spine></package>'),
   'x.png':Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=','base64'),
   'nav.xhtml':strToU8('<nav><a href="a.xhtml#intro">原书目录</a></nav>'),
   'a.xhtml':strToU8('<body><p id="intro">原书测试 <b>标题</b> 水 H<sub>2</sub>O</p><p><img src="x.png" onload="bad()"></p><img src="https://example.org/x"/><script>bad()</script><table><tr><td colspan="2">一</td></tr></table><math><msup><mi>x</mi><mn>2</mn></msup></math></body>')
  });
  try{
   const b=readEpub(bytes,tmp),c=b.chapters[0];expect(b.toc[0].target).toBe('intro');
   expect(c.body).toContain('H2O');expect(c.body).not.toContain('bad');
   expect(JSON.stringify(c.tree)).toContain('colspan');expect(JSON.stringify(c.tree)).toContain('msup');
   expect(JSON.stringify(c.tree)).not.toMatch(/https:|onload|bad\(/);
   if(process.env.ATLAS_FIXTURE)writeFileSync(join(process.env.ATLAS_FIXTURE,'sample.epub'),bytes)
  }finally{rmSync(tmp,{recursive:true,force:true})}
 });
 it('preserves exact original offsets',()=>{
  const text='😀 碱 Na₂CO₃，硅酸钠';const r=hits(text,'NA2co3')[0];expect(text.slice(r.from,r.to)).toBe('Na₂CO₃')
 });
 const repeated='本章用作示例的文字内容具有一定的长度';
 const sections=[0,1].map(seq=>({body:repeated,href:seq+'.html',seq,title:'测试章节目录'+seq}));
 it('does not auto-link ambiguous or very short strings',()=>{
  const find=locator(sections,'a');expect(find(repeated,'')).toBeNull();expect(find('本章','')).toBeNull();
  expect(find(repeated,sections[1].title)?.seq).toBe(1)
 });
 it('checks fingerprint, chapter and exact range of import hints',()=>{
  const find=locator(sections,'a');const anchor={book:'a',lo:0,hi:repeated.length,seq:0};
  expect(find(repeated,'',anchor)?.method).toBe('anchor');
  expect(find(repeated,'',{...anchor,book:'b'})).toBeNull();expect(find(repeated,'',{...anchor,lo:1})).toBeNull()
 });
 it('requires both book entry title and actual field to match',()=>{
  const t='A003 示例化工品',s='【别名】某个例子用名称';
  const find=locator([{seq:0,href:'c',title:t,body:t+'\n其他字段\n'+s}],'a');
  expect(find(t+'：'+s,'')?.method).toBe('entry');expect(find('A002 示例化工品：'+s,'')).toBeNull()
 });
});
describe('evidence routes',()=>{
 it('rejects co-occurrence, negation and multiple target products',()=>{
  const parts=[['甲醇','物质','原料'],['甲醛','物质','产品']];
  expect(infer(parts,'用于生产','甲醛')).toHaveLength(1);
  expect(infer(parts,'不能使用','甲醛')).toHaveLength(0);
  expect(infer([...parts,['醋酸','物质','产品']],'制备','甲醛')).toHaveLength(0);
  expect(infer([['甲醇','物质','溶剂'],parts[1]],'制备','甲醛')).toHaveLength(0)
 });
 it('separates process from multiple inputs and products and escapes labels',()=>{
  const rows=[{id:'S',process:'法',inputs:['甲','乙'],outputs:['丙'],role:'生产',joint:['丁']}];
  const a=diagram('丙',rows);expect(a.layout.nodes).toHaveLength(5);expect(a.svg).toEqual(diagram('丙',rows).svg);
  expect(diagram('<script>',[]).svg).not.toContain('<script>');
  expect(canonical('Na₂CO₃')).toBe('纯碱')
 });
 it('rejects web proposals lacking evidence or containing local file URLs',()=>{
  const x={query:'甲醇',routes:[{inputs:['甲醇'],product:'甲醛',process:'工艺',role:'生产',note:'核对这条候选资料',web:[{url:'file:///tmp/local',title:'原文',date:'2026-12-17'}]}]};
  expect(proposals.safeParse(x).success).toBe(false);
  expect(proposals.safeParse({query:'甲醇',routes:[]}).success).toBe(false)
 })
})
