import {DOMParser} from '@xmldom/xmldom';
import {parse,serializeOuter} from 'parse5';
import {unzipSync,strFromU8} from 'fflate';
import {createHash} from 'node:crypto';
import {writeFileSync} from 'node:fs';
import path from 'node:path';
import {textMatches} from './text-matches.js';
export const sha=(a:string|Uint8Array)=>createHash('sha256').update(a).digest('hex');
export type Part={tag:string;attrs:Record<string,string>;children:(string|Part)[]};
export type Chapter={seq:number;href:string;title:string;body:string;tree:(Part|string)[];terms:string[]};
export type Toc={seq:number;label:string;target?:string};
export type Edition={title:string;author:string;chapters:Chapter[];images:number;toc:Toc[]};
export const fold=(s:string)=>s.normalize('NFKC').toLowerCase();
export function grams(s:string){
 const a=Array.from(fold(s)), set=new Set<string>();
 for(let i=0;i<a.length;i++){set.add(a[i]);if(i)set.add(a[i-1]+a[i])}
 return [...set];
}
export function hits(s:string,q:string){return textMatches(s,[q])}
const tags=new Set(('article section aside div p span blockquote pre code h1 h2 h3 h4 h5 h6 ol ul li dl dt dd a b i strong em small ins del ruby rt rp sub sup br hr img figure figcaption table tr th td tbody thead tfoot caption col colgroup math mrow mi mo mn ms mspace mtext mfrac msup msub msubsup munderover mover munder mroot msqrt mtable mtr mtd mfenced mpadded mstyle semantics').split(' '));
const blocks=new Set('article section div p aside pre blockquote h1 h2 h3 h4 h5 h6 li dt dd br hr tr th td figcaption caption'.split(' '));
const skip=new Set('script style link noscript iframe template audio video object embed input form button head title meta base canvas annotation annotation-xml'.split(' '));
const attrs=(n:any):Record<string,string>=>Object.fromEntries((n.attrs||[]).map((a:any)=>[a.name,a.value]));
const children=(n:any):any[]=>n.childNodes??[];
function find(n:any,tag:string):any[]{return [...(n.tagName===tag?[n]:[]),...children(n).flatMap(c=>find(c,tag))]}
function words(n:any):string{return n.nodeName==='#text'?n.value:children(n).map(words).join('')}
function resolve(base:string,q:string){
 let [part,hash]=q.split('#'); try{part=decodeURIComponent(part);hash=decodeURIComponent(hash||'')}catch{return {file:'',target:''}}
 if(/^[a-z][\w+.-]*:|^\/\/|\\|\0/i.test(part))return {file:'',target:''};
 const file=part?path.posix.normalize(part.startsWith('/')?part.slice(1):path.posix.join(path.posix.dirname(base),part)):base;
 return {file:file.startsWith('../')?'':file,target:hash||''}
}
function xml(s:string){
 if(/<!ENTITY\s/i.test(s))throw Error('不支持带自定义实体的 EPUB 目录');
 return new DOMParser({errorHandler:{warning:()=>{},error:()=>{},fatalError:()=>{throw Error('EPUB 目录不完整')}}}).parseFromString(s,'application/xml')
}
function nodes(n:any,tag:string):any[]{return Array.from(n.getElementsByTagNameNS('*',tag))}
const suffixes:Record<string,string>={'image/png':'png','image/jpeg':'jpg','image/gif':'gif','image/webp':'webp','image/svg+xml':'svg','image/avif':'avif','image/bmp':'bmp'};
export function readEpub(bytes:Uint8Array,dir:string):Edition{
 let total=0,count=0;
 const files=unzipSync(bytes,{filter:f=>{
  if(++count>40000||f.originalSize>128*1024*1024||(total+=f.originalSize)>900*1024*1024)throw Error('解压后体积或文件数超限');
  return !f.name.endsWith('/')&&!f.name.includes('..'+'/')&&!f.name.startsWith('/')&&!/\.(ttf|otf|woff2?|mp3|mp4|mov)$/i.test(f.name)
 }});
 function content(file:string){
  if(!Object.hasOwn(files,file))throw Error('原书缺少章节或清单 '+file);
  let s=strFromU8(files[file]).replaceAll('\0','');
  if(s.includes('\uFFFD')){const enc=s.slice(0,500).match(/(?:encoding|charset)\s*=\s*['"]?([\w-]+)/i)?.[1];if(enc&&/^(gbk|gb2312|gb18030|big5)$/i.test(enc))s=new TextDecoder(enc).decode(files[file])}
  return s
 }
 const opf=nodes(xml(content('META-INF/container.xml')),'rootfile')[0]?.getAttribute('full-path');
 if(!opf)throw Error('未找到 EPUB 包描述文件');
 const pack=xml(content(opf)),title=nodes(pack,'title')[0]?.textContent?.trim()||'未命名图书',author=nodes(pack,'creator').map(n=>n.textContent).join('、');
 const items=new Map<string,string>(),assets=new Map<string,string>();
 let nav='',ncx='',images=0;
 function image(data:Uint8Array,ext:string){
  const name=sha(data)+'.'+ext;writeFileSync(path.join(dir,name),data);images++;return name
 }
 for(const it of nodes(pack,'item')){
  const name=resolve(opf,it.getAttribute('href')||'').file, type=it.getAttribute('media-type')||'';
  items.set(it.getAttribute('id'),name);
  if(/\bnav\b/.test(it.getAttribute('properties')||''))nav=name;
  if(type.includes('dtbncx'))ncx=name;
  if(Object.hasOwn(suffixes,type)&&Object.hasOwn(files,name))assets.set(name,image(files[name],suffixes[type]))
 }
 const spine=nodes(pack,'itemref').map(n=>items.get(n.getAttribute('idref'))||'');
 if(!spine.length||spine.includes(''))throw Error('原书阅读顺序不完整');
 const toc:Toc[]=[];
 function add(base:string,href:string,label:string){
  const {file,target}=resolve(base,href),seq=spine.indexOf(file);
  if(seq>=0&&label.trim())toc.push({seq,label:label.trim(),target})
 }
 if(nav&&Object.hasOwn(files,nav)){
  const doc=parse(content(nav)), vv=find(doc,'nav'),tocNode=vv.find(n=>attrs(n)['epub:type']==='toc')||vv[0]||doc;
  for(const a of find(tocNode,'a'))add(nav,attrs(a).href||'',words(a));
 }
 if(!toc.length&&ncx&&Object.hasOwn(files,ncx))for(const point of nodes(xml(content(ncx)),'navPoint'))add(ncx,nodes(point,'content')[0]?.getAttribute('src')||'',nodes(point,'text')[0]?.textContent||'');
 const chapters=spine.map((href,seq):Chapter=>{
  let body='';
  function inject(s:string){body+=s;return s}
  function walk(n:any):Array<Part|string>{
   if(n.nodeName==='#text')return [inject(n.value)];
   let tag=n.tagName;if(!tag||skip.has(tag))return [];
   const p=attrs(n),a:Record<string,string>={};
   if(p.id||p.name)a.anchor=p.id||p.name;
   if(tag==='svg'){
    const x=find(n,'image');
    if(x.length===1&&!find(n,'path').length&&!find(n,'text').length)p.src=attrs(x[0]).href;
    else a.asset=image(Buffer.from(serializeOuter(n).replace(/^<svg(?![^>]* xmlns=)/,'<svg xmlns="http://www.w3.org/2000/svg"')),'svg');
    tag='img'
   }
   if(tag==='img'){
    a.alt=p.alt||'原书插图';
    if(!a.asset&&p.src){
     const data=p.src.match(/^data:image\/(png|jpeg|gif|webp);base64,([\s\S]+)$/i);
     a.asset=data?image(Buffer.from(data[2],'base64'),data[1].toLowerCase().replace('jpeg','jpg')):assets.get(resolve(href,p.src).file)||''
    }
   }
   if(tag==='a'&&p.href){const to=resolve(href,p.href),i=spine.indexOf(to.file);if(i>=0){a.to=String(i);a.target=to.target}}
   if(tag==='td'||tag==='th')for(const key of ['rowspan','colspan'])if(/^\d{1,3}$/.test(p[key]))a[key]=p[key];
   if(!tags.has(tag))tag='span';
   const list=children(n).flatMap(walk);
   const part={tag,attrs:a,children:list};
   return blocks.has(tag)?[part,inject('\n')]:[part]
  }
  const doc=parse(content(href)), root=find(doc,'body')[0]||doc;
  const tree=children(root).flatMap(walk);
  const title=toc.find(t=>t.seq===seq)?.label||words(find(doc,'title')[0]||{}).trim()||words(find(doc,'h1')[0]||{}).trim()||'章节 '+(seq+1);
  return {seq,href,title,body,tree,terms:grams(body)}
 });
 return {title,author,images,chapters,toc}
}
