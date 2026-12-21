
import dagre from '@dagrejs/dagre';
type Node={id:string;label:string;role:string;x:number;y:number;width:number;height:number;lines:string[];route?:string};
const escape=(s:string)=>s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,'').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
const colors:Record<string,string[]>={
 focus:['#143b5e','#ffffff','#143b5e'],input:['#fff3e4','#934706','#efc296'],product:['#e6f1ff','#165798','#9fbce1'],
 process:['#e3f6f0','#146856','#a0d8c9'],use:['#f0edff','#6746a5','#c7bcec'],pending:['#fff7dd','#855615','#dcc077']
};
export function diagram(focus:string,rows:any[]){
 const g=new dagre.graphlib.Graph().setGraph({rankdir:'LR',nodesep:15,ranksep:52,marginx:24,marginy:20,ranker:'tight-tree'}).setDefaultEdgeLabel(()=>({}));
 const raw=new Map<string,Node>();
 function add(label:string,role:string,route?:string){
  const id=route?'p:'+route:'m:'+label;
  if(label===focus&&!route)role='focus';
  const existing=raw.get(id);
  if(existing){
   if(existing.role==='input'&&role==='product')existing.role=role;
   return id
  }
  const lines:string[]=[];let line='',w=0;
  for(const c of label){const n=/[^\x00-\xff]/.test(c)?2:1;if(w+n>20){lines.push(line);w=0;line=''}line+=c;w+=n}
  if(line)lines.push(line);
  const width=Math.max(109,Math.min(181,Math.max(...lines.map(s=>s.replace(/[^\x00-\xff]/g,'xx').length))*7.4+28)),height=lines.length*19+(route?34:22);
  const n={id,label,x:0,y:0,role,route,lines,width,height};raw.set(id,n);g.setNode(id,{width,height});return id
 }
 add(focus,'focus');
 for(const row of rows){
  const p=add(row.process,row.draft?'pending':'process',row.id);
  const dotted=row.role==='品级'||row.draft||/助剂|溶剂/.test(row.role);
  for(const m of row.inputs)g.setEdge(add(m,'input'),p,{dotted});
  for(const m of row.outputs)g.setEdge(p,add(m,row.role==='应用'?'use':'product'),{dotted});
  for(const m of row.joint||[])g.setEdge(p,add(m,'product'),{dotted:true,joint:true});
  for(const m of row.auxiliary||[])if(!row.inputs.includes(m))g.setEdge(add(m,'input'),p,{dotted:true});
  if(row.process===focus&&!row.inputs.includes(focus)&&!row.outputs.includes(focus))g.setEdge('m:'+focus,p,{dotted:true});
  for(const m of [...row.intermediate||[],...row.grade||[]])if(m===focus&&!row.inputs.includes(m)&&!row.outputs.includes(m))g.setEdge('m:'+m,p,{dotted:true})
 }
 dagre.layout(g);
 const w=Math.max(800,Math.ceil(g.graph().width!)),h=Math.ceil(g.graph().height!)+104;
 const top=84,dx=(w-g.graph().width!)/2;
 const out=[`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" font-family="PingFang SC, Microsoft YaHei, sans-serif"><rect width="100%" height="100%" rx="12" fill="#f7f9fc"/><defs><marker id="arrow" markerWidth="6" markerHeight="6" refX="5" refY="3" orient="auto"><path d="M0 0 L6 3 L0 6 Z" fill="#758da4"/></marker></defs><text x="25" y="34" font-size="20" font-weight="600" fill="#15354f">${escape(Array.from(focus).slice(0,32).join(''))} · 产业链</text><text x="25" y="62" font-size="13" fill="#526579">原料 → 工艺 → 产品 → 用途　 ·　虚线表示候选、联产、品级或辅助关系　 ·　局部覆盖</text>`];
 for(const edge of g.edges()){
  const data:any=g.edge(edge),points=data.points.map((p:any)=>[p.x+dx,p.y+top]);
  out.push(`<polyline points="${points.map((p:number[])=>p.join(',')).join(' ')}" fill="none" stroke="#758da4" stroke-width="1.45" stroke-linejoin="round" marker-end="url(#arrow)" ${data.dotted?'stroke-dasharray="4 4"':''}/>`);
  if(data.joint){const [x,y]=points[Math.floor(points.length/2)];out.push(`<text x="${x-12}" y="${y-5}" font-size="11" fill="#426483">联产</text>`)}
 }
 for(const n of raw.values()){
  const pos=g.node(n.id);n.x=pos.x+dx;n.y=pos.y+top;
  const [fill,color,stroke]=colors[n.role],start=n.y-(n.lines.length-1)*9.5+(n.route?11:5);
  out.push(`<g><title>${escape(n.label)}</title><rect x="${n.x-n.width/2}" y="${n.y-n.height/2}" width="${n.width}" height="${n.height}" rx="${n.route?7:14}" fill="${fill}" stroke="${stroke}"/>`);
  if(n.route)out.push(`<text x="${n.x}" y="${n.y-n.height/2+15}" text-anchor="middle" font-size="10" fill="${color}">${n.role==='pending'?'待核 · ':''}${escape(n.route.slice(0,10))}</text>`);
  n.lines.forEach((line,i)=>out.push(`<text text-anchor="middle" x="${n.x}" y="${start+i*19}" font-size="14" font-weight="550" fill="${color}">${escape(line)}</text>`));out.push('</g>')
 }
 return {svg:out.join('')+'</svg>',layout:{w,h,nodes:[...raw.values()]}}
}
