import materials from './materials.json' with {type:'json'};
import domestic from './domestic.json' with {type:'json'};
import professional from './profession.json' with {type:'json'};
import readings from './reading.json' with {type:'json'};
import {atlasMatch,crossSection,entriesByKey,hierarchy,locations,type Place} from './handbook.js';
import {norm,head,identity,lookupName,findMap,builtins,type Citation,type Sheet} from './presentation.js';

type Match=ReturnType<typeof atlasMatch>;
type Row=string[];
type Section=Sheet['sections'][number];
const exact=new Map<string,Row>(),markets=new Map<string,Row>();
const families:{test:RegExp;area?:string;data:Row}[]=[];
const grouped=new Map<string,Place[]>();
const links=new Map<string,Place[]>();
const available=new WeakMap<Sheet[],Set<string>>();
export function bindShelf(maps:Sheet[],ids:string[]){available.set(maps,new Set(ids));return maps}
export function shelf(maps:Sheet[]){return [...available.get(maps)||[]]}
export const focusTopics:string[]=[];
for(const data of materials){
 const key=data[0];
 if(key.startsWith('^')){
  const [expr,area]=key.split('@');
  families.push({test:new RegExp(expr,'u'),area,data});
 }else if(/^a\d+\.\d+$/.test(key))markets.set(key,data);
 else{
  const names=key.split('=');
  focusTopics.push(names[0]);
  for(const n of names)exact.set(norm(n),data)
 }
}
const keyOf=(s:string)=>norm(identity(s));
const add=(m:Map<string,Place[]>,k:string,p:Place)=>{const a=m.get(k)||[];a.push(p);m.set(k,a)};
const parentKey=(k:string)=>k.includes('.')?k.slice(0,k.lastIndexOf('.')):'';
const areaKey=(p:Place)=>p.key.split('.').slice(0,2).join('.');
const dropMeta=(s:string)=>lookupName(s).replace(/\s+\[\d+-\d+-\d\]$/u,'').trim();
function stem(s:string){
 const v=dropMeta(s);
 return v.replace(/\s+[A-Za-z][a-zA-Z0-9 /₀-₉-]*$/u,'').replace(/[（(](?:见S-|→|经|[a-zA-Z0-9₀-₉ -]+\)).*$/u,'').trim()||v
}
const split=(s:string)=>s.split(';').filter(Boolean).map(r=>r.split('>'));
const distinct=<T>(values:T[])=>[...new Set(values)];
for(const p of entriesByKey.values()){
 add(grouped,parentKey(p.key),p);
 const s=stem(p.term);
 if(s.length>=2)add(links,keyOf(s),p)
}
const children=(p:Place)=>grouped.get(p.key)||[];
const familyRow=(name:string,p?:Place)=>families.find(x=>(!x.area||p?.key.startsWith(x.area+'.'))&&x.test.test(name))?.data;
const matchRow=(name:string)=>exact.get(norm(name))||exact.get(keyOf(name));
export function canFocus(term:string){
 return !!(matchRow(term)||familyRow(term)||locations(term).length||links.get(keyOf(term))?.length)
}
// Index only complete material names. Keep lists of simultaneous inputs intact.
type Segment={up:boolean;path:string[];owner:Row};
const segments=new Map<string,Segment[]>();
for(const row of new Set(exact.values())){
 const name=row[0].split('=')[0];
 for(const side of [1,2])for(const r of split(row[side])){
  const path=side===1?[...r,name]:[name,...r];
  path.forEach((v,i)=>{
   const word=head(v),k=keyOf(word);
   if(v===name||/[＋、与或]/.test(word)||word.length<2||/^(分离|提纯|精制|回收|中和|酯化|原料|改性|配方|加工|还原|聚合|分选|电芯|电极|中间体|添加剂|辅助材料|胺液)$/.test(word))return;
   const a=segments.get(k)||[];
   if(i>0)a.push({up:true,path:path.slice(0,i),owner:row});
   if(i<path.length-1)a.push({up:false,path:path.slice(i+1),owner:row});
   segments.set(k,a)
  })
 }
}
// Negative numbers address a figure, nonnegative triples encode chapter and UTF-16 offsets.
// Neither the EPUB nor any of its image bytes are shipped.
export function readingList(terms:string[],books?:Set<string>){
 const out:Citation[]=[],seen=new Set<string>();
 for(const term of distinct(terms)){
  const index:Record<string,number[]>=readings.terms;
  if(!Object.hasOwn(index,term))continue;
  const r=index[term];
  for(let i=0;i<r.length;){
   const k=r[i++];
   const [id,no,a,b,file,caption]=k<0?readings.figures[-k-1]:readings.chapters[k];
   const [book,title]=readings.books[Number(id)];
   const seq=Number(no),lo=k<0?Number(a):r[i++],hi=k<0?Number(b):r[i++];
   if(books&&!books.has(book))continue;
   const sig=book+':'+seq+':'+lo;
   if(seen.has(sig))continue;
   seen.add(sig);
   out.push({title:'《'+title+'》 · '+(k<0?caption:a),match:term,at:{book,seq,lo,hi},...(k<0?{asset:String(file)}:{})})
  }
 }
 return out.sort((a,b)=>Number(!!b.asset)-Number(!!a.asset)).slice(0,7)
}
function publicRefs(rows:Row[]){
 const dictionary:Record<string,string[]>=professional;
 return distinct(rows.map(x=>x[4]).filter(k=>k&&Object.hasOwn(dictionary,k))).map(k=>({title:dictionary[k][0],url:dictionary[k][1]}))
}
const words=(r:string[][])=>distinct(r.flat().map(head)).slice(0,5).join('、');
const routeText=(r:string[][])=>distinct(r.slice(0,4).map(row=>row.map(head).join(' → '))).join('，或走');
const label=(p:Place)=>dropMeta(p.term).replace(/[~\n]/g,' ').trim();
const stages=(p:Place)=>hierarchy(p).slice(2);
const named=(r:string[][])=>distinct(r.map(x=>head(x.at(-1)!))).slice(0,6).join('、');
function pick(paths:string[][],exclude:Set<string>,cap=28){
 const used=new Set<string>();
 const good:string[][]=[];
 for(const row of paths){
  const keys=row.map(x=>keyOf(head(x))),k=keys.join('|');
  if(!row.length||used.has(k)||keys.some(s=>!s||exclude.has(s))||new Set(keys).size<keys.length)continue;
  used.add(k);good.push(row);if(good.length>=cap)break
 }
 return good
}
function subjectKeys(name:string){
 const raw=stem(name),keys=[name,raw];
 const formula:Record<string,string>={Li2CO3:'碳酸锂',LiF:'氟化锂',LiOH:'氢氧化锂',Li2O:'氧化锂','Na₂SO₄':'硫酸钠','小苏打（碳酸氢钠）NaHCO₃':'小苏打','乙烯-醋酸乙烯共聚树脂':'EVA','漂白剂-双氧水':'过氧化氢','N-甲基吡咯烷酮 NMP':'N-甲基吡咯烷酮'};
 if(Object.hasOwn(formula,name))keys.push(formula[name]);
 const suffix=raw.match(/^(?:有机化学原料|无机盐|化学纤维|无机酸|涂料|油墨|合成树脂|合成橡胶|复混肥料|钾肥|氮肥|磷肥|工业颜料|染料|化学农药)-(.+)$/);
 if(suffix)keys.push(suffix[1]);
 if(/^高吸水性树脂 SAP/.test(name))keys.push('高吸水性树脂');
 const qualified=raw.match(/^([^（]+?)（(?:见S-|经|块状|纤维级|聚丙烯酸盐|工业|工业防|保护气|→|直链烷基|脂肪醇|脂肪酸|甲基丙烯酸|聚醚醚酮|用于)/);
 if(qualified)keys.push(qualified[1].trim());
 const alt=raw.match(/^([^（）]{2,})（([^（）]+)）$/u);
 if(alt&&(/^[A-Z0-9-]+$/i.test(alt[1])||/^[A-Z0-9-]+$/i.test(alt[2])))keys.push(alt[1],alt[2]);
 return distinct(keys)
}
function examples(p:Place){
 const items=children(p),out:string[][]=[];
 for(const child of items){
  const sub=children(child);
  if(!sub.length||items.length>10)out.push([label(child)]);
  else for(const g of sub.slice(0,4))out.push([label(child),label(g)])
 }
 return out
}
// The directory also contains industries, methods and grades. For them keep
// applicable inputs and end markets separate from material transformations.
function application(term:string,p:Place,places:Place[],refs:Citation[],extra:Section[],topic?:Sheet):Sheet{
 const a=p.key.startsWith('a'),line=hierarchy(p),level=line.length;
 const market=markets.get(areaKey(p));
 const stage=a&&level<=3;
 const detail=examples(p);
 const left:string[][]=[],right:string[][]=[];
 const segments:Section[]=[];
 const avoid=new Set([keyOf(term)]);
 if(stage){
  for(const row of detail){
   const end=children(p).find(v=>label(v)===row[0]);
   if(end&&['product','byproduct','use'].includes(end.role))right.push(row);
   else left.push(row.slice().reverse())
  }
  if(market){
   if(left.length<2)left.push(...split(market[1]));
   right.push(...split(market[2]))
  }
 }else{
  for(const v of places){
   const path=hierarchy(v);
   if(v.key.startsWith('s')){
    const source=path.slice(0,-1).slice(-3).map(label);
    if(source.length)left.push(source);
   }else if(path.length>=4){
    const uses=path.slice(2,-1).reverse().map(label);
    if(uses.length)right.push(uses)
   }
  }
  if(a)left.push(...detail.map(r=>r.slice().reverse()));
  else right.push(...detail)
 }
 // A grouped label may explicitly list several distinct substances. Keep
 // examples on separate paths, with their named intermediates visible.
 if(!a&&!right.length&&/[\/→]/.test(term)&&!term.includes('见S-')){
  const terms=distinct(term.split(/[\/→（）]/u).map(x=>x.trim().replace(/(?<=[\u3400-\u9fff])[A-Z]{2,6}$/,'')).filter(x=>x.length>=2&&x!==term));
  const details:string[]=[];
  for(const product of terms){
   const data=matchRow(product);
   const direct=findMap(product);
   const use=data?split(data[2]):direct?.down;
   if(!use?.length||keyOf(product)===keyOf(term))continue;
   const short=use.slice(0,2);
   for(const path of short)right.push([product,...path]);
   if(data)refs.push(...publicRefs([data]));
   details.push(product+'可沿'+routeText(short)+'追到下游。');
  }
  if(details.length)segments.push({title:'各品种分别流向哪里',body:details.join('')})
 }
 const family=topic?.topic;
 const scenarios=distinct(places.filter(v=>v.key[0]==='a').map(v=>stages(v)[0]).filter(Boolean).map(label)).filter(s=>keyOf(s)!==keyOf(term));
 const parent=line.at(-2);
 if(!left.length&&parent&&!a)left.push([label(parent)]);
 const samples=children(p).slice(0,5).map(label).join('、');
 const upstream=pick(left,avoid,18),downstream=pick(right,avoid,24);
 const using=scenarios.slice(0,5).join('、');
 const stageName=line[2]&&label(line[2]);
 const parentName=parent&&label(parent);
 const context=a&&!stage&&parentName&&parentName!==stageName?parentName:'';
 const detailPhrase=samples?'涉及'+samples+'等环节或品种。':'';
 const lead=stage?'看'+term+'，可以先把'+(words(upstream)||'生产用料')+'分开跟踪。':
 using?term+'可从'+using+'等应用查起。'+(context?'在'+stageName+'中，重点看'+context+'环节。':''):
 parentName?term+'在'+parentName+'这一支。':term+'连接了多个生产和加工环节。';
 if(upstream.length)segments.push({title:stage?'生产中要看哪些用料':'从哪里查供应',body:stage?
  '跟踪'+term+'时，先查'+words(upstream)+'。'+(market?.[3]||'按具体产品区分主要材料、配方辅料和生产耗材。'):
  '与'+term+'有关的'+(a?'配套项':'来源线索')+'包括'+words(upstream)+'。'+(a?'按现场实际使用的配方拆开询价。':'沿这条线查找供应商时，还要核对具体工艺或产品等级。')});
 if(downstream.length)segments.push({title:stage?'制品和服务去向':using?'在哪里使用':'相关工艺和品种',body:stage?
  '从'+term+'往后看，可跟踪'+named(downstream)+'。这些市场的订单节奏和材料标准可能不同。':
  using?'在'+using+'中，可以沿'+routeText(downstream.slice(0,2))+'定位用料方。'+(market?.[3]||''):
  '展开'+term+'能看到'+words(downstream)+'。这些是并列或分级的应用线索，分别核对各分支的采购方。'});
 if(!stage&&a&&!downstream.length&&market)segments.push({title:'使用场景',body:market[3]});
 if(topic){
  const s=topic.sections.find(x=>x.body.includes(stem(term)));
  if(s)segments.push(s)
 }
 return {topic:term,family:'用料与应用',catalog:true,contextual:true,aliases:[],up:upstream,down:downstream,
  subtitle:'相关用料、工艺与使用场景',summary:lead+detailPhrase,sections:[...segments,...extra],references:refs,
  sources:['按'+line.map(label).join(' › ')+'梳理。虚线表示工序、品种或使用场景。'+(family?'可对照《'+family+'》查看主链。':'')]}
}
export function centered(m:Match,maps:Sheet[]=builtins):Sheet|undefined{
 if(m.mode==='product')return;
 const term=m.term;
 const keys=subjectKeys(term);
 const chosen=m.node||m.hits[0]||links.get(keyOf(term))?.[0];
 const places=distinct([...(chosen?[chosen]:[]),...m.hits,...(links.get(keyOf(term))||[])]);
 const rows=keys.map(matchRow);
 if(term==='碳源'&&chosen?.key.startsWith('a4.0.0.'))rows.unshift(matchRow('污水处理碳源'));
 const cross=crossSection(m);
 const fullBranch=cross?.card?.up.length&&cross.card.down.length;
 const row=rows.find(Boolean)||(!fullBranch?keys.map(s=>familyRow(s,chosen)).find(Boolean):undefined);
 const namedRow=row&&!row[0].startsWith('^')?row[0].split('='):[];
 const omit=new Set([...keys,...namedRow].map(keyOf));
 const refs=readingList([...keys,...namedRow.slice(0,1)],available.get(maps));
 const segmentsFound=keys.flatMap(k=>segments.get(keyOf(k))||[]);
 const origin=keys.slice(1).map(s=>findMap(s,maps)).find(Boolean);
 const sources=distinct([...(row?[row]:[]),...segmentsFound.map(x=>x.owner)]);
 const up:string[][]=[],down:string[][]=[];
 if(row){up.push(...split(row[1]));down.push(...split(row[2]))}
 if(origin){up.push(...origin.up);down.push(...origin.down)}
 // If a highlighted occurrence is a mixture, never give it the mixture's upstream.
 for(const x of cross?.paths||[]){
  const at=head(x.row[x.up?x.row.length-1:0]);
  if(/[、＋]/.test(at)&&!omit.has(keyOf(at)))continue;
  if(x.up)up.push(x.row.slice(0,-1));else down.push(x.row.slice(1))
 }
 for(const s of segmentsFound)(s.up?up:down).push(s.path);
 const before=pick(up,omit,20),after=pick(down,omit,30);
 const references:Citation[]=[...officialNotes(term).map(({title,url})=>({title,url})),...publicRefs(sources),...refs,...origin?.references||[],...cross?.card?.references||[]];
 if(!before.length&&!after.length){
  if(chosen)return application(term,chosen,places,references,[],m.sheet);
  return
 }
 const sections:Section[]=[];
 const family=!!row?.[0].startsWith('^');
 const summary=(row?.[3]||origin?.summary||cross?.card?.summary||
  (before.length?term+'的来源可沿'+words(before)+'追溯。':'')+(after.length?'沿着'+term+'向下游看，可以到达'+named(after)+'。':''));
 if(before.length)sections.push({title:'上游从哪里来',body:'从'+term+'往前追溯，'+(before.length>1?'要分别看几条供应线。':'可沿这条线看。')+
  before.slice(0,4).map(r=>r.map(head).join(' → ')).join('，以及')+'。'+(before.some(r=>r.some(x=>x.includes('＋')))?'同一格里的多种原料需要配套考察。':'')});
 if(after.length)sections.push({title:'谁在用，最终用在哪里',body:after.slice(0,4).map((a,i)=>{
  const r=a.map(head);
  if(r.length===1)return (i?'另一支连到':'从'+term+'可以追到')+r[0]+'。';
  return [r[0]+'这条线通向', '从'+r[0]+'往下看，可以追到', '还可以沿'+r[0]+'追到', '在'+r[0]+'这一支，后续环节包括'][i]+r.slice(1).join('、')+'。'
 }).join('')});
 const applications=distinct(places.filter(x=>x.key.startsWith('a')&&stages(x).length>1).map(x=>label(stages(x)[0])));
 if(applications.length)sections.push({title:'在哪些行业继续找',body:term+'还可从'+applications.slice(0,6).join('、')+'这些场景查起。按实际投料位置区分自行加工、委托加工和采购成品的企业。'});
 const notes=origin?.sections||cross?.card?.sections||[];
 sections.push(...notes.slice(0,4));
 const owners=distinct([...(origin?[origin.topic]:[]),...cross?.sources.map(x=>x.topic)||[],...segmentsFound.map(x=>x.owner[0].split('=')[0])]).filter(t=>!omit.has(keyOf(t)));
 const used=new Set<string>();
 return {topic:term,aliases:namedRow.filter(n=>n!==term),family:family?'同类工艺':'品种与用途',typical:family,up:before,down:after,
  subtitle:'供应、加工与应用',summary,sections,
  sources:[...(owners.length?['关联专题为'+owners.slice(0,7).join('、')+'。']:[]),'资料按品种整理。原书线索可回到对应版本核对，具体牌号的适用性以工艺要求为准。'],
  references:references.filter(c=>{const k=c.url||JSON.stringify(c.at)||c.title;if(used.has(k))return false;used.add(k);return true}).slice(0,14)}
}

export function officialNotes(term:string){
 const k=keyOf(term);
 return domestic.filter(d=>d.terms.some(t=>keyOf(t)===k))
}
