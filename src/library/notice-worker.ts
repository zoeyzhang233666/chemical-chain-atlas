// Read one small public announcement in a short-lived worker. No links or scripts are executed.
import {parentPort,workerData} from 'node:worker_threads';
import {getDocumentProxy} from 'unpdf';

async function readPassage(bytes:Uint8Array,term:string,focus=""){
 const doc=await getDocumentProxy(bytes,{disableFontFace:true,useSystemFonts:false,useWasm:false});
 let best:{page:number;text:string;score:number}|undefined;
 const query=term.replace(/\s+/g,'').toLowerCase();
 if(!query)throw Error('Missing query');
 try{
  for(let page=1;page<=Math.min(doc.numPages,14);page++){
   const pdfPage=await doc.getPage(page);
   const {items}=await pdfPage.getTextContent();
   const text=items.map(item=>'str'in item?item.str:'').join('').replace(/[\u0000-\u001f]/g,'').replace(/(?<=[\u3400-\u9fff])\s+(?=[\u3400-\u9fff])/gu,'').slice(0,26000);
   pdfPage.cleanup();
   const body=text.toLowerCase();
   let at=-1;
   while((at=body.indexOf(query,at+1))>=0){
    const start=Math.max(0,at-100),end=Math.min(text.length,at+165);
    const passage=text.slice(start,end);
    const matches=new Set(passage.match(/主要产品|工艺|原材料|原料|用于|应用|生产|加工|副产|联产|销售|需求|上下游|下游|上游|产能|产量|装置|产业链|产品结构|配套|消耗|客户|供应|合成|采购/g));
    const score=matches.size+3*focus.split(/\s+/).filter(k=>k&&passage.includes(k)).length-Number(/审议通过|股票代码|股东大会|担保|期货|套期保值/.test(passage))*3;
    if(score>0&&(!best||score>best.score))best={page,text:(start?'…':'')+passage+(end<text.length?'…':''),score};
   }
  }
  return best
 }finally{await doc.loadingTask.destroy()}
}
if(parentPort)parentPort.postMessage(await readPassage(workerData.bytes,workerData.term,workerData.focus));
