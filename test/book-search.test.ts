import {describe,expect,it} from 'vitest';
import {question,chapterMatches} from '../src/library/book-search.js';

function find(q:string,body:string,chapter='概述'){
 return chapterMatches(question(q),{book:'a',title:'手册',seq:2,chapter,body,href:'test.html'});
}
describe('book questions',()=>{
 it.each([
  ['请问钛白粉市场需求有多大？','钛白粉',[]],
  ['影响纯碱价格的因素有哪些','纯碱',[]],
  ['甲醇的价格受哪些因素影响','甲醇',[]],
  ['钛白粉在涂料中的应用','钛白粉',['涂料']],
  ['1,3-丁二烯价格影响因素','1,3-丁二烯',[]],
  ['钛白粉的需求或者产能供应','钛白粉',[]],
  ['钛白粉的遮盖力','钛白粉',['遮盖力']],
  ['防蜡剂在原油里的作用','防蜡剂',['原油']],
  ['特种树脂ZQ的产能供应','特种树脂zq',[]]
 ])('separates product from intent in %s',(q,product,extra)=>{
   expect(question(q)).toMatchObject({product,extra});
 });
 it('ranks price close to product above coincidental mentions and avoids duplicate windows',()=>{
  const body='纯碱主要产于本地。该企业生产的其他多种产品售价下调。'+'甲'.repeat(160)
    +'。纯碱价格与原盐、燃料成本相关，同期纯碱的销售情况有变。';
  const rows=find('影响纯碱价格的因素有哪些',body);
  expect(rows).toHaveLength(2);
  expect(rows[0].terms).toContain('成本');
  expect(rows[0].lo).toBe(body.indexOf('纯碱价格'));
 });
 it('keeps the literal book occurrence when returning aliases and length-changing Unicode',()=>{
   const body='🌙 ㎏，配方示例\n②　㎏ 二氧化钛消费量增加。';
   const [row]=find('钛白粉需求',body);
   expect(row.match).toBe('二氧化钛');
   expect(row.terms).toContain('消费');
   expect(body.slice(row.lo,row.hi)).toBe(row.match);
   expect(find('特种树脂ZQ的产能供应','每年投产的特种树脂ＺＱ')).toMatchObject([{match:'特种树脂ＺＱ'}]);
 });
 it('uses the title when appropriate and keeps different chemical names apart',()=>{
   expect(find('乙烯的需求','国内消费量增加。','乙烯')).toMatchObject([{reason:'品种见章节标题',match:'消费'}]);
   expect(find('乙烯的需求','国内消费量增加。','聚乙烯')).toEqual([]);
   expect(find('乙烯的需求','聚乙烯需求放缓。')).toEqual([]);
   expect(find('钛白粉在涂料中的应用','钛白粉的主要用途是塑料着色。')).toEqual([]);
 });
});
