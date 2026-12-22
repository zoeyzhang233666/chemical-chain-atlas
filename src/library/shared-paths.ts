import dagre from '@dagrejs/dagre';
import type {Point} from './presentation.js';

export type Link={from:number;to:number;points:{x:number;y:number}[]};
export type Route={ids:number[];labels:string[]};
export type Study={owner:string;path:string[];focus:string};
export type Relation={from:string;to:string;description:string};

// In a DAG, merely reaching a node does not prove that two branches form one
// published route. Use the original rows for selection, explanations and export.
export function segments(routes:Route[],start:number,end:number){
 const options:Route[]=[];
 const seen=new Set<string>();
 function consider(row:Route){
  const a=row.ids.indexOf(start),b=row.ids.indexOf(end);
  if(a<0||b<0)return;
  const lo=Math.min(a,b),hi=Math.max(a,b)+1;
  const ids=row.ids.slice(lo,hi),labels=row.labels.slice(lo,hi);
  const key=JSON.stringify([ids,labels]);
  if(!seen.has(key)){seen.add(key);options.push({ids,labels})}
 }
 for(const row of routes)consider(row);
 if(!options.length&&start!==end){
  const hasEnd=(row:Route)=>row.ids.includes(start)||row.ids.includes(end);
  const inputs=routes.filter(r=>r.ids.at(-1)===0&&hasEnd(r));
  const outputs=routes.filter(r=>r.ids[0]===0&&hasEnd(r));
  for(const u of inputs)for(const d of outputs)consider({ids:[...u.ids,...d.ids.slice(1)],labels:[...u.labels,...d.labels.slice(1)]})
 }
 return options
}

export function arrange(points:Point[],routes:Route[]){
 const graph=new dagre.graphlib.Graph().setGraph({
  rankdir:'LR',ranksep:54,nodesep:14,edgesep:13,marginx:23,marginy:20,ranker:'tight-tree'
 }).setDefaultEdgeLabel(()=>({}));
 for(const p of points)graph.setNode(String(p.id),{width:p.w,height:p.h});
 for(const {ids} of routes)for(let i=1;i<ids.length;i++)graph.setEdge(String(ids[i-1]),String(ids[i]));
 dagre.layout(graph);
 const width=Math.ceil(Math.max(graph.graph().width!,690)),height=Math.ceil(graph.graph().height!+55);
 const offset=(width-graph.graph().width!)/2;
 for(const p of points){
  const {x,y}=graph.node(String(p.id));
  p.x=x+offset;p.y=y+55
 }
 // Odd dummy columns are gutters; even columns are occupied by boxes or
 // free passthrough points. Route vertically only in gutters. Split / join
 // edges may share a rail, unrelated vertical strokes get separate lanes.
 const rails=new Map<number,Map<string,number>>();
 const pending=graph.edges().map(edge=>{
  const from=Number(edge.v),to=Number(edge.w);
  const line=graph.edge(edge).points.map(({x,y})=>({x:x+offset,y:y+55}));
  const a=points[from],b=points[to];
  line[0]={x:a.x+a.w/2,y:a.y};line[line.length-1]={x:b.x-b.w/2,y:b.y};
  const legs=[];
  for(let i=1;i<line.length-1;i+=2){
   const x=line[i].x,start=line[i-1],end=line[i+1];
   const key=i===1&&a.children.length>1?'out:'+from:i===line.length-2?'in:'+to:from+':'+to;
   const lanes=rails.get(x)||new Map<string,number>();
   if(start.y!==end.y&&!lanes.has(key))lanes.set(key,lanes.size);
   rails.set(x,lanes);
   legs.push({x,start,end,key,lanes})
  }
  return {from,to,line,legs}
 });
 const links:Link[]=pending.map(({from,to,line,legs})=>{
  const points=[line[0]];
  for(const {x,start,end,key,lanes} of legs){
   if(start.y===end.y)continue;
   const mid=x+((lanes.get(key)??0)-(lanes.size-1)/2)*Math.min(7,30/lanes.size);
   points.push({x:mid,y:start.y},{x:mid,y:end.y})
  }
  points.push(line.at(-1)!);
  return {from,to,points}
 });
 return {nodes:points,width,height,links,routes,center:points[0],split:false,lhs:0,rhs:0}
}

export function reaches(source:Point,target:Point){
 const queue=[source],seen=new Set<number>();
 while(queue.length){
  const n=queue.pop()!;
  if(n===target)return true;
  if(seen.has(n.id))continue;
  seen.add(n.id);queue.push(...n.children)
 }
 return false
}
