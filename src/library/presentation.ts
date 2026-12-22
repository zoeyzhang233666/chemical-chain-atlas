import {arrange,reaches,type Link,type Route,type Relation,type Study} from './shared-paths.js';
import chemistry from '../data/chain-chemicals.json' with {type:'json'};
import refining from './refining.json' with {type:'json'};
import standard from './panoramas.json' with {type:'json'};

export type Citation={title:string;support?:string;match?:string;asset?:string;event?:string;url?:string;at?:{book:string;seq:number;lo:number;hi:number}};
export type Sheet=Omit<typeof standard[number],'references'> & {study?:Study;relations?:Relation[];catalog?:boolean;contextual?:boolean;typical?:boolean;created?:string;model?:string;revision?:string;references?:Citation[]};
export const builtins:Sheet[]=[...standard,...refining];
export const norm=(s:string)=>s.normalize('NFKC').trim().toLowerCase().replace(/\s+/g,'');
// Resolve only unambiguous names or identifiers. Molecular formula alone can be an isomer group.
const identities=new Map<string,string>();
for(const c of chemistry)for(const v of [c.cas,c.name,c.english,...c.aliases||[]]){
 if(!v||/^(DME|玻璃|苏打)$/i.test(v))continue;
 const k=norm(v);
 identities.set(k,identities.has(k)&&identities.get(k)!==c.name?'':c.name)
}
identities.set(norm('食用香精'),'食品香精');
identities.set(norm('食品用香精'),'食品香精');
// Some catalog labels carry source annotations. Preserve the complete title
// for navigation and remove only its separate left-arrow suffix during lookup.
export const lookupName=(s:string)=>s.split(/\s+←\s+/u,1)[0].trim()||s.trim();
export const identity=(s:string)=>identities.get(norm(lookupName(s)))||lookupName(s);
export const head=(s:string)=>s.split('~')[0];
export function findMap(s:string,items=builtins){
 const name=norm(lookupName(s)),short=name.replace(/[（(].*?[)）]$/,'');
 const match=items.find(d=>[d.topic,...d.aliases].some(a=>norm(a)===name));
 if(match)return match;
 const alias=identity(s);
 if(alias!==s.trim()){
  const exact=items.find(d=>[d.topic,...d.aliases].some(a=>norm(a)===norm(alias)));
  if(exact)return exact
 }
 return items.find(d=>norm(d.topic)===short&&d.aliases.some(a=>name===short+'('+norm(a)+')'))
}
export function relatives(d:Sheet,items=builtins){
 const names=new Set([...d.up,...d.down].flat().flatMap(x=>head(x).split(/[、＋]/)).map(norm));
 return items.filter(m=>m.topic!==d.topic&&[m.topic,...m.aliases].some(a=>names.has(norm(a)))).slice(0,9)
}
export function markdown(d:Sheet,items=builtins){
 const more=relatives(d,items).map(m=>'[['+m.topic+']]').join(' · ');
 return ['# '+d.topic+'产业链',d.summary,...d.sections.flatMap(s=>['## '+s.title,s.body]),
 ...(d.study?['## 深研链段',d.study.owner+' · '+d.study.path.join(' → ')]:[]),
 ...(d.relations?.length?['## 关系解读',...d.relations.map(r=>'- '+r.from+' → '+r.to+'　'+r.description)]:[]),
 ...(more?['## 延伸阅读',more]:[]),'## 图文说明',...d.sources,...(d.references||[]).map(x=>'- '+(x.support?x.support+'　':'')+x.title+(x.url?'  '+x.url:'')),
 ...(d.model?['由 '+d.model+' 辅助编写。请核对原始资料后再用于业务判断。']:[])].join('\n\n')+'\n'
}
export function labelMatches(label:string,term:string){
 const raw=head(label);
 return [raw,...raw.split(/[、＋]/),...label.split('~').slice(1).filter(t=>/^[a-zA-Z0-9-]+$/.test(t))].some(x=>norm(x)===norm(term)||norm(identity(x))===norm(identity(term)))
}
type Place={sheet:Sheet;label:string;up:boolean;index:number};
function lookupIndex(items:Sheet[]){
 const members=new Map<string,Place[]>();
 for(const sheet of items)for(const up of [false,true]){
  for(const row of up?sheet.up:sheet.down)row.forEach((label,i)=>{
   const raw=head(label);
   for(const name of new Set([raw,...raw.split(/[、＋]/),...label.split('~').slice(1).filter(t=>/^[a-zA-Z0-9-]+$/.test(t))])){
    const k=norm(identity(name));if(!k)continue;
    let r=members.get(k);if(!r)members.set(k,r=[]);
    if(!r.some(m=>m.sheet===sheet))r.push({sheet,label,up,index:up?row.length-i:i})
   }
  })
 }
 for(const r of members.values())r.sort((a,b)=>+a.up-+b.up||a.index-b.index);
 return members
}
const normalIndex=lookupIndex(builtins);
const indexes=new WeakMap<Sheet[],typeof normalIndex>();
export function directory(items:Sheet[]){
 const map=items===builtins?normalIndex:indexes.get(items)||lookupIndex(items);
 if(items!==builtins)indexes.set(items,map);
 return (name:string)=>map.get(norm(identity(name)))||[]
}
export const knownMember=directory(builtins);
const esc=(s:string)=>s.replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;').replaceAll("'",'&apos;');
const measure=(s:string)=>Array.from(s).reduce((n,c)=>n+(/[\u0000-\u007f]/.test(c)?.63:1),0);
function lines(s:string,max:number){
 const rows:string[]=[];let current='';
 for(const part of s.match(/[A-Za-z\d.-]+|./gu)||[]){
  if(current&&measure(current+part)>max&&!/^[，。、）！？]/u.test(part)){rows.push(current);current=''}
  current+=part
 }
 if(current)rows.push(current);
 return rows
}
export type Point={id:number;label:string;parent:number;depth:number;children:Point[];x:number;y:number;w:number;h:number;span:number;rows:string[];small:string;size:number};
export function layout(d:Sheet){
 const nodes:Point[]=[];
 function node(label:string,depth:number,parent=-1):Point{
  const [title,small='']=label.split('~');
  const rows=lines(title,depth===0?8:9);
  const size=depth===0?21:depth===1?16:15;
  const w=Math.ceil(Math.max(depth===0?94:66,Math.max(...rows.map(measure))*size+21,measure(small)*12+16));
  const h=Math.ceil(rows.length*(size+3)+(small?16:0)+(depth===0?20:10));
  const p={id:nodes.length,label,parent,depth,children:[],x:0,y:0,w,h,span:h,rows,small,size};
  nodes.push(p);return p
 }
 const center=node(d.study?.focus||d.topic,0);
 const routes:Route[]=[];
 const variants=new Map<number,Set<string>>();
 const shared=!!d.model;
 for(const dir of [-1,1]){
  const byName=new Map<string,Point[]>();
  for(const path of dir===-1?d.up:d.down){
   let p=center;
   const ids=[0],labels=[center.label];
   for(const s of dir===-1?[...path].reverse():path){
    // Do not merge across the main product, across an explicit grade, or
    // where reversing the processing order would introduce a cycle.
    const k=norm(head(s));
    const candidates=byName.get(k)||[];
    let c:Point|undefined=shared?candidates.find(q=>!reaches(q,p)):p.children.find(q=>q.depth===p.depth+dir&&q.label===s);
    if(!c){
     c=node(s,p.depth+dir,p.id);
     byName.set(k,[...candidates,c]);
    }
    if(!p.children.includes(c))p.children.push(c);
    ids.push(c.id);labels.push(s);
    if(shared){
     let notes=variants.get(c.id);
     if(!notes)variants.set(c.id,notes=new Set());
     notes.add(s.split('~')[1]||'')
    }
    p=c
   }
   routes.push(dir===-1?{ids:ids.reverse(),labels:labels.reverse()}:{ids,labels})
  }
 }
 if(shared){
  for(const [id,notes] of variants){
   if(notes.size<2)continue;
   const p=nodes[id],joined=[...notes].filter(Boolean).join('、');
   if(!p.small)p.h+=16;
   p.small=measure(joined)<=12&&!notes.has('')?joined:'分支说明见解读';
   p.w=Math.max(p.w,Math.ceil(measure(p.small)*12+18));
   p.label=head(p.label)
  }
  return arrange(nodes,routes)
 }
 // A shared trunk represents a split or a join. Only merge common path segments.
 const rowGap=(c:Point)=>Math.abs(c.depth)===1?12:6;
 function span(children:Point[]):number{
  if(!children.length)return 0;
  return children.reduce((n,c)=>{c.span=Math.max(c.h,span(c.children));return n+c.span+rowGap(c)},-rowGap(children[0]))
 }
 const west=center.children.filter(c=>c.depth<0),east=center.children.filter(c=>c.depth>0);
 const lhs=span(west),rhs=span(east);
 // Distribute the longer product families on both sides of the hub for wide screens.
 // Input lines enter from above, product lines leave to the right and below.
 const columns=(group:Point[],dir:number)=>{
  let width=0;const sizes=new Map<number,number>();
  const walk=(p:Point)=>{const i=Math.abs(p.depth);sizes.set(i,Math.max(sizes.get(i)||0,p.w));p.children.forEach(walk)};
  group.forEach(walk);
  const mid:number[]=[0];
  for(let i=1;i<=sizes.size;i++){
   const w=sizes.get(i)!;
   width+=i===1?45:30;mid.push(width+w/2);width+=w
  }
  const assign=(p:Point)=>{p.x=center.x+dir*(center.w/2+mid[Math.abs(p.depth)]);p.children.forEach(assign)};
  return {width,apply:()=>group.forEach(assign)}
 };
 const length=(a:Point[])=>a.reduce((n,c,i)=>n+c.span+(i?12:0),0);
 const supply=columns(west,-1);
 const original=columns(east,1);
 const spectrum={score:Infinity,lo:[] as Point[],hi:east};
 const originalWidth=supply.width+original.width+center.w+44;
 if(!d.catalog&&west.length&&originalWidth/(rhs+80)<1.64&&east.length>=3&&rhs-lhs>300){
  for(let start=1;start<east.length;start++)for(let stop=start+1;stop<=east.length;stop++){
   const lo=east.slice(start,stop),hi=east.filter(a=>!lo.includes(a));
   const ha=lhs+length(lo)+58,hb=length(hi);
   const w=columns(hi,1).width+Math.max(supply.width,columns(lo,-1).width)+center.w+44;
   const score=Math.max(ha,hb,w/2.12)+.14*Math.abs(ha-hb)+w*.045;
   if(score<spectrum.score&&Math.max(ha,hb)<rhs*.88){spectrum.score=score;spectrum.lo=lo;spectrum.hi=hi}
  }
 }
 const {lo,hi}=spectrum;
 const split=lo.length>0;
 const out=columns(hi,1),back=columns(lo,-1);
 center.x=22+Math.max(supply.width,back.width,d.catalog||!d.up.length?140:0)+center.w/2;
 const width=Math.ceil(center.x+center.w/2+Math.max(out.width,d.catalog||!d.down.length?185:0)+22);
 const height=Math.ceil(Math.max(lhs+(split?length(lo)+58:0),length(hi),center.h,320)+80);
 const midline=48+(height-64)/2;
 center.y=split?midline+(lhs-length(lo))/2:midline;
 supply.apply();out.apply();back.apply();
 function position(children:Point[],mid:number,size:number){
  let y=mid-size/2;
  for(const c of children){
   c.y=y+c.span/2;
   const sub=c.children.reduce((n,a,i)=>n+a.span+(i?rowGap(a):0),0);
   position(c.children,c.y,sub);
   y+=c.span+rowGap(c)
  }
 }
 position(west,split?center.y-29-lhs/2:midline,lhs);
 position(hi,midline,length(hi));position(lo,center.y+29+length(lo)/2,length(lo));
 return {nodes,width,height,lhs,rhs,center,split,routes,links:undefined as Link[]|undefined}
}
export type Chart=ReturnType<typeof layout>;
export function vector(d:Sheet,chart=layout(d),selected=-1,segment?:number[]){
 const {width,height,nodes,center,lhs,split}=chart;
 const trace=new Set<number>();
 const edges=new Set<string>();
 if(segment||chart.links&&selected>0){
  const paths=segment?[segment]:chart.routes.filter(row=>row.ids.includes(selected)).map(row=>row.ids);
  for(const ids of paths)ids.forEach((id,i)=>{trace.add(id);if(i)edges.add(ids[i-1]+':'+id)})
 }else if(selected>0&&nodes[selected]){
  function collect(p:Point){trace.add(p.id);p.children.forEach(collect)}
  collect(nodes[selected]);
  for(const other of nodes.filter(n=>head(n.label)===head(nodes[selected].label))){
   collect(other);
   for(let p=other.parent;p!==-1;p=nodes[p].parent)trace.add(p)
  }
 }
 const compact=!d.catalog&&(!d.up.length||!d.down.length);
 const font='-apple-system, BlinkMacSystemFont, PingFang SC, Microsoft YaHei, Noto Sans CJK SC, sans-serif';
 const text=(x:number,y:number,t:string,size:number,color:string,bold=450,align='start')=>`<text x="${x}" y="${y}" text-anchor="${align}" font-size="${size}" font-weight="${bold}" fill="${color}">${esc(t)}</text>`;
 let svg=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" width="${width}" height="${height}" font-family="${font}" role="img"><title>${esc(d.topic)}产业链</title><rect width="100%" height="100%" fill="#fff"/>`;
 const rule=(x1:number,y1:number,x2:number,y2:number,stroke='#dfe6ea')=>`<path d="M${x1},${y1} L${x2},${y2}" stroke="${stroke}" fill="none"/>`;
 if(chart.links){
  svg+=rule(24,47,width-24,47)+text(24,30,'上游 · 原料与加工',15,'#ac5329',650)+text(width/2,30,measure(d.topic)>15?'产业链全图':d.topic+'产业链',17,'#16374d',670,'middle')+text(width-24,30,'下游 · 产品与终端',15,'#09786d',650,'end')
 }else if(compact){
  svg+=rule(24,47,width-24,47)+text(18,30,lhs?'上游来源':'起点',14,'#ac5329',650)+text(center.x,30,'品种路径',15,'#203c54',650,'middle')+text(width-18,30,d.down.length?'下游与应用':'终点',14,'#09786d',650,'end')
 }else if(d.contextual){
  svg+=rule(24,47,width-24,47)+text(18,30,d.up.length?'相关来源与用料':'',14,'#ac5329',650)+text(center.x,30,'工艺与应用',15,'#203c54',650,'middle')+text(width-18,30,d.down.length?'相关品种与去向':'',14,'#09786d',650,'end')
 }else if(d.catalog){
  svg+=rule(24,47,width-24,47)+text(20,30,lhs?'上级与来源目录':'目录起点',14,'#ac5329',650)+text(center.x,30,'当前分类',15,'#203c54',650,'middle')+text(width-20,30,'收录分项与场景',14,'#09786d',650,'end')
 }else svg+=rule(24,47,width-24,47)+text(25,30,split?'上游　/　原料与制备':'上游 · 来源与制备',14,'#ac5329',650)+text(center.x,30,measure(d.topic)>7?'核心品种':d.topic+'产业链',16,'#203c54',650,'middle')+text(center.x+Math.max(105,Math.min(measure(d.topic),7)*9+66),30,'下游 · 衍生品、加工与终端用途',14,'#09786d',650);
 if(!chart.links&&!compact&&!d.catalog&&width-center.x-center.w/2>482)svg+=text(width-24,30,d.model?'AI 辅助编写':'CHEMCLOUD   /   '+d.family,12,'#698096',600,'end');
 if(split)svg+=text(24,center.y+6,'衍生品与应用　←',14,'#09786d',650)+rule(167,center.y+1,center.x-center.w/2-22,center.y+1);
 const leftRoom=(split?Math.min(...nodes.filter(p=>p.depth<0).map(p=>p.x-p.w/2)):center.x-center.w/2)-46;
 const top=center.y-lhs/2;
 const aside=(y:number,limit:number,title:string,body:string,sz:number)=>{
  if(chart.links)return;
  const prose=lines(body,Math.floor((leftRoom-8)/15));
  if(leftRoom<215||prose.length*24+sz+38>limit)return;
  svg+=text(26,y+sz,title,sz,'#18354a',650);
  prose.forEach((s,i)=>{svg+=text(26,y+sz+32+i*24,s,15,'#516778')});
 };
 if(split&&leftRoom>=225&&measure(d.topic)*22+72<leftRoom)aside(72,center.y-88,d.topic+'产业链',d.summary,22);
 if(!d.catalog&&!split&&top>185&&measure(d.topic)*26+84<leftRoom)aside(73,top-78,d.topic+'产业链',d.summary,26);
 const bottom=center.y+lhs/2;
 if(!split&&height-bottom>190&&d.sections.length&&measure(d.sections[0].title)*18<=leftRoom)aside(bottom+55,height-bottom-70,d.sections[0].title,d.sections[0].body,18);
 if(chart.links){
  // Fill only verified free space to the left. Long lines that bypass
  // intermediate ranks count as occupied space, just like product boxes.
  const room=Math.min(840,center.x-center.w/2-90);
  const bound=room+55;
  const westY=nodes.filter(n=>n.x-n.w/2<bound).flatMap(n=>[n.y-n.h/2,n.y+n.h/2]);
  for(const link of chart.links)for(const p of link.points)if(p.x<=bound)westY.push(p.y);
  const inset=(y:number,end:number,title:string,body:string)=>{
   if(!body||room<365||measure(title)*21>room-50)return;
   const copy=lines(body,Math.floor((room-65)/16));
   if(copy.length*25+70>end-y||copy.some(t=>measure(t)*16>room-40))return;
   svg+=`<rect x="24" y="${y}" width="${room}" height="${copy.length*25+66}" rx="10" fill="#f5f8fa"/>`;
   svg+=text(45,y+32,title,19,'#18354a',650);
   copy.forEach((s,i)=>{svg+=text(45,y+62+i*25,s,16,'#455e72')});
  };
  inset(74,Math.min(...westY)-25,d.topic+'产业链',d.summary);
  if(d.sections[0])inset(Math.max(...westY)+30,height-15,d.sections[0].title,d.sections[0].body)
 }
 if(chart.links){
  const active=(link:Link)=>edges.has(link.from+':'+link.to);
  for(const edge of [...chart.links].sort((a,b)=>Number(active(a))-Number(active(b)))){
   const {from,to,points}=edge;
   const color=active(edge)?'#df591c':trace.size?'#dfe6e9':nodes[from].depth<0?'#be8156':'#638a94';
   const description=d.relations?.find(r=>r.from===head(nodes[from].label)&&r.to===head(nodes[to].label))?.description;
   const end=points.at(-1)!;
   let command=points[0].x+','+points[0].y;
   for(let i=1;i<points.length-1;i++){
    const p=points[i],a=points[i-1],b=points[i+1];
    const r=Math.min(5,(Math.abs(a.x-p.x)+Math.abs(a.y-p.y))/2,(Math.abs(b.x-p.x)+Math.abs(b.y-p.y))/2);
    command+=' L'+(p.x+r*Math.sign(a.x-p.x))+','+(p.y+r*Math.sign(a.y-p.y))+' Q'+p.x+','+p.y+' '+(p.x+r*Math.sign(b.x-p.x))+','+(p.y+r*Math.sign(b.y-p.y))
   }
   command+=' H'+(end.x-5);
   svg+=`<path fill="none" stroke="${color}" stroke-linejoin="round" stroke-width="${active(edge)?2.5:1.45}" d="M${command}">${description?'<title>'+esc(description)+'</title>':''}</path><path fill="${color}" transform="translate(${end.x} ${end.y})" d="M0,0l-7,-3.7v7.4z"/>`
  }
 }else for(const c of nodes.slice(1).sort((a,b)=>+trace.has(a.id)-+trace.has(b.id))){
  const parent=nodes[c.parent];
  const reverse=c.depth>0&&c.x<center.x;
  const polarity=reverse?-1:1;
  const [a,b]=c.depth<0?[c,parent]:[parent,c];
  const x1=a.x+polarity*a.w/2,x2=b.x-polarity*b.w/2;
  const brothers=parent.children.filter(k=>Math.sign(k.depth)===Math.sign(c.depth)&&(k.x<center.x)===(c.x<center.x));
  const edge=c.depth<0||reverse?Math.max(...brothers.map(s=>s.x+s.w/2)):Math.min(...brothers.map(s=>s.x-s.w/2));
  const mid=((c.depth<0?x2:x1)+edge)/2;
  const color=trace.has(c.id)&&(!segment||trace.has(parent.id))?'#de531b':trace.size?'#dfe6e9':c.depth<0?'#be8156':'#648891';
  const dy=Math.sign(b.y-a.y),r=Math.min(5,Math.abs(b.y-a.y)/2);
  const stem=split&&parent.id===0&&c.x<center.x;
  let dx=x2,dyEnd=b.y;
  let path=`M${x1},${a.y} H${mid-polarity*r} q${polarity*r},0 ${polarity*r},${r*dy} V${b.y-r*dy} q0,${r*dy} ${polarity*r},${r*dy} H${x2-polarity*5}`;
  if(stem){
   if(reverse)path=`M${center.x},${center.y+center.h/2} V${c.y-5} q0,5 -5,5 H${x2+5}`;
   else{
    dx=center.x;dyEnd=center.y-center.h/2;
    path=`M${x1},${c.y} H${center.x-5} q5,0 5,5 V${dyEnd-5}`;
   }
  }
  if(d.catalog){svg+=`<path fill="none" stroke="${color}" stroke-width="1.7" stroke-dasharray="5 3" d="${path} H${x2}"/>`;continue}
  svg+=`<path fill="none" stroke="${color}" stroke-width="${trace.has(c.id)?2.6:1.5}" d="${path}"/><path fill="${color}" transform="translate(${dx} ${dyEnd}) rotate(${stem&&!reverse?90:reverse?180:0})" d="M0,0l-7,-3.7v7.4z"/>`
 }
 for(const n of nodes){
  const focus=!n.depth,up=n.depth<0,big=n.depth===1,end=!up&&!n.children.length,hot=selected===n.id||!!segment?.includes(n.id);
  const [fill,stroke,ink]=focus?['#16374d','#16374d','#fff']:up?['#fff6ec','#e7b896','#88431c']:big?['#dff4ef','#81c8b7','#055d52']:end?['#f2f6fb','#dae4ee','#345170']:['#fff','#b3c8cd','#173d47'];
  svg+=`<g opacity="${trace.size&&!trace.has(n.id)?.48:1}"><rect x="${n.x-n.w/2}" y="${n.y-n.h/2}" width="${n.w}" height="${n.h}" rx="${focus?10:5}" fill="${hot&&!focus?'#fff2db':fill}" stroke="${hot?'#e05416':stroke}" stroke-width="${hot?2.5:1.1}"/>`;
  const y=n.y-(n.small?8:0)-(n.rows.length-1)*(n.size+3)/2+n.size*.35;
  n.rows.forEach((t,i)=>{svg+=text(n.x,y+i*(n.size+3),t,n.size,ink,focus||big?670:500,'middle')});
  if(n.small)svg+=text(n.x,n.y+n.h/2-7,n.small,12,up?'#976745':'#426a73',430,'middle');
  svg+='</g>'
 }
 return svg+'</svg>'
}
