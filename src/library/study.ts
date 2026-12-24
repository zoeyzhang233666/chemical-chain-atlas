import {head,norm,type Sheet} from './presentation.js';
import type {Study,Route} from './shared-paths.js';

const key=(s:string)=>norm(head(s));
const pathKey=(row:string[])=>JSON.stringify(row.map(key));
const includes=(path:string[],part:string[])=>{
 let i=0;
 for(const v of path)if(i<part.length&&key(v)===key(part[i]))i++;
 return i===part.length
};

// Prefer paths covering the selection, but never let a high-degree hub crowd out
// the other selected branches. A click order is never a material flow.
export function branchContext(routes:Route[],ids:number[]){
 const wanted=new Set(ids.filter(i=>i!==0));
 if(!wanted.size)return [];
 const relevant=routes.map(r=>({r,hits:r.ids.filter(i=>wanted.has(i))})).filter(x=>x.hits.length)
   .sort((a,b)=>b.hits.length-a.hits.length);
 const paths:string[][]=[],seen=new Set<string>();
 for(const {r,hits} of relevant){
  if(!hits.some(i=>wanted.has(i)))continue;
  const row=r.labels.map(head),id=pathKey(row);
  if(!seen.has(id)&&row.length<=9){
   paths.push(row);seen.add(id)
  }
  hits.forEach(i=>wanted.delete(i));
  if(paths.length>=32||!wanted.size)break
 }
 return paths
}

// Use only a real, ordered slice of the parent. If the user changes the hub,
// never connect two unrelated branches through it. Those remain Wiki evidence.
export function anchors(study:Study){
 const up:string[][]=[],down:string[][]=[];
 const chosen=new Set(study.path.map(key));
 const paths=study.mode||study.path.length===1?study.branches||[]:[study.path];
 for(const path of paths){
  const pivot=path.findIndex(n=>key(n)===key(study.focus));
  if(pivot<0||!path.some(n=>chosen.has(key(n))))continue;
  if(pivot>0)up.push(path.slice(0,pivot));
  if(pivot<path.length-1)down.push(path.slice(pivot+1))
 }
 return {up,down}
}

// Used for generated previews and saves only. Never rewrite a historical import.
// Drop an exact duplicate or a redundant prefix, not distinct process routes.
export function studyRoutes(study:Study,paths:{up:string[][];down:string[][]}){
 const base=anchors(study);
 function combine(side:'up'|'down',limit:number){
  const output:string[][]=[];
  const orient=(r:string[])=>side==='up'?[...r].reverse():r;
  const starts=(a:string[],b:string[])=>a.length>=b.length&&b.every((v,i)=>key(v)===key(a[i]));
  const root=key(study.focus);
  for(const original of [...base[side],...paths[side]]){
   const path=orient(original);
   if(key(path[0]||'')===root)path.shift();
   const names=path.map(key);
   if(!names.length||names.includes(root)||new Set(names).size!==names.length)continue;
   // An enriched path can insert detail between two original endpoints.
   const prev=output.findIndex(row=>starts(path,row)||
    (row.length>1&&path.length>row.length&&includes(path,row)));
   if(study.mode&&study.path.length>=3&&includes(path,study.path)&&
      !base[side].some(r=>includes([study.focus,...orient(r)],study.path)))continue;
   if(prev>=0){
    if(output[prev].length<path.length||path.some(v=>v.includes('~')))output[prev]=path
   }else if(output.length<limit&&!output.some(row=>starts(row,path)))output.push(path)
  }
  return output.map(orient)
 }
 return {up:combine('up',18),down:combine('down',48)}
}

export function checkScope(segment:Study,rows:string[][],text:string){
 const {focus,path}=segment;
 if(!rows.length)throw Error('深研图缺少可核对的路径，请围绕选中品种给出有依据的路线');
 if(segment.mode==='selection'){
  const covered=new Set(rows.flat().map(key));
  const missing=path.filter(n=>!covered.has(key(n))&&!text.includes(key(n)));
  if(missing.length)throw Error('请在图中或 Wiki 正文覆盖选中品种，无法确认关联的说明边界：'+missing.slice(0,10).join('、'))
 }else{
  if(path.length>17)throw Error('选中链段过长');
  const at=path.indexOf(focus);
  if(at<0||!rows.some(r=>includes(r,path.slice(0,at+1)))||!rows.some(r=>includes(r,path.slice(at))))
   throw Error('深研图未覆盖选中链段，请保留所选节点的名称与先后顺序')
 }
}

export function studiesOf(owner:string,maps:Sheet[]){
 return maps.filter(m=>m.study&&norm(m.study.owner)===norm(owner)&&norm(m.topic)!==norm(owner))
   .sort((a,b)=>(b.created||'').localeCompare(a.created||''))
}

// Follow ownership rather than matches in a label or Wiki. Repeated references
// and malformed cycles cannot pull siblings into a subtree.
export function studyTree(root:Sheet,maps:Sheet[]){
 const seen=new Set([norm(root.topic)]);
 const group=[root];
 for(const entry of group)for(const child of studiesOf(entry.topic,maps)){
  const k=norm(child.topic);
  if(!seen.has(k)){seen.add(k);group.push(child)}
 }
 return group
}
