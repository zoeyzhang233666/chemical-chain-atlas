import { buildHttpServer } from './dist/src/api/server.js';
import { closePool } from './dist/src/db/pool.js';

import {transferProject} from './dist/src/library/transfer.js';
import {vectorAction,pauseVectors,indexing} from './dist/src/library/semantic.js';

const app = buildHttpServer();
let moving;
process.on('message',async message=>{
 if(message?.type==='stop-transfer'){moving?.abort();return}
 if(!['transfer','vectors'].includes(message?.type))return;
 const {id,type,data}=message;
 const send=reply=>{if(process.connected)process.send({type:'desktop-result',id,...reply})};
 try{
  if(type==='vectors'){
   if(moving&&data.action==='start')throw Error('迁移完成后再启动向量任务。');
   send({result:await vectorAction(data.action,data.value)});return
  }
  if(moving||indexing())throw Error('请先暂停向量化或等待当前迁移结束。');
  moving=new AbortController();
  try{
   send({result:await transferProject(data,(percent,message)=>send({progress:{percent,message}}),moving.signal)})
  }finally{moving=undefined}
 }catch(e){
  send({error:e?.name==='ZodError'?'输入内容或参数不符合要求。':e?.code?'本机数据库操作未完成。':String(e?.message||'本机操作未完成。').slice(0,260)})
 }
});
let closing = false;

async function shutdown() {
  if (closing) return;
  closing = true;
  pauseVectors();moving?.abort();
  const deadline = setTimeout(() => process.exit(1), 8000);
  deadline.unref();
  try {
    await app.close();
    await closePool();
    process.exit(0);
  } catch (error) {
    console.error(error);
    process.exit(1);
  }
}

process.on('message', message => { if (message?.type === 'shutdown') void shutdown(); });
process.on('disconnect', () => void shutdown());
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());

try {
  await app.listen({ host: '127.0.0.1', port: 0 });
  const { port } = app.server.address();
  process.send({ type: 'ready', port });
} catch (error) {
  console.error(error);
  process.exit(1);
}
