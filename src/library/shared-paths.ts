export type Route={ids:number[];labels:string[]};
export type Study={owner:string;path:string[];focus:string;mode?:"selection";branches?:string[][]};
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
