
import {pool} from '../db/pool.js';
import type {Part} from './epub.js';

type Figure={at:number;asset?:string;alt?:string;cells?:string[][]};
type Section={book:string;seq:number;lo:number;hi:number;figures?:Figure[]};
export function figuresIn(tree:(string|Part)[]){
 const figures:Figure[]=[];let pos=0;
 function walk(n:string|Part,table?:string[][]){
  if(typeof n==='string'){pos+=n.length;return}
  const at=pos;
  if(n.tag==='img'&&n.attrs.asset)figures.push({at,asset:n.attrs.asset,alt:n.attrs.alt});
  if(n.tag==='table'){table=[];figures.push({at,cells:table})}
  if(n.tag==='tr'&&table&&table.length<6)table.push([]);
  if((n.tag==='td'||n.tag==='th')&&table?.length){
   const row=table[table.length-1];
   const text=(item:string|Part):string=>typeof item==='string'?item:item.children.map(text).join('');
   if(row.length<6)row.push(text(n).replace(/\s+/gu,' ').trim().slice(0,48))
  }
  n.children.forEach(child=>walk(child,table))
 }
 tree.forEach(x=>walk(x));
 return figures.filter(f=>f.asset||f.cells?.some(r=>r.some(Boolean)))
}
const cache=new Map<string,Figure[]>();
export async function illustrate(rows:Section[]){
 const keys=[...new Set(rows.map(r=>r.book+':'+r.seq))];
 const missing=keys.filter(key=>!cache.has(key));
 if(missing.length){
  const list=missing.map(k=>{const [book,seq]=k.split(':');return {book,seq:+seq}});
  const result=await pool.query(`select book,seq,tree from atlas_chapters join jsonb_to_recordset($1::jsonb) as x(book text,seq int) using(book,seq)`,[JSON.stringify(list)]);
  for(const ch of result.rows){
   const key=ch.book+':'+ch.seq;
   cache.set(key,figuresIn(ch.tree));
   if(cache.size>200)cache.delete(cache.keys().next().value!)
  }
 }
 for(const row of rows){
  const all=cache.get(row.book+':'+row.seq)||[];
  const distance=(a:Figure)=>Math.max(row.lo-a.at,a.at-row.hi,0);
  row.figures=all.filter(f=>f.at>=row.lo-88&&f.at<=row.hi+110).sort((a,b)=>distance(a)-distance(b)).slice(0,3)
 }
}
