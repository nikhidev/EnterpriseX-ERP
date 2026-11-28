import {Queue,Worker} from "bullmq";
import {pool,rows,transaction} from "./db.mjs";
const local=process.env.LOCAL_WORKER==="true";
const connection={host:process.env.REDIS_HOST??"127.0.0.1",maxRetriesPerRequest:null};
const queue=local?null:new Queue("enterprisex-outbox",{connection});
async function deliver(id){
 try {
  await transaction(async db=>{
   await db.query("UPDATE outbox SET delivered_at=now(),attempts=attempts+1,error=NULL WHERE id=$1 AND delivered_at IS NULL AND attempts<5 AND due_at<=now()",[id]);
  });
 }catch(error){
  await pool.query("UPDATE outbox SET attempts=attempts+1,error='Delivery failed',due_at=now()+(power(2,attempts)*5)*interval '1 second' WHERE id=$1 AND delivered_at IS NULL",[id]);
  throw error;
 }
}
const worker=local?null:new Worker("enterprisex-outbox",job=>deliver(job.data.id),{connection});
worker?.on("error",error=>console.error("Worker:",error.name));
queue?.on("error",error=>console.error("Queue:",error.name));
let busy=false;
const timer=setInterval(async()=>{
 if(busy)return;busy=true;
 try{
  const due=await rows(pool,"SELECT id FROM outbox WHERE delivered_at IS NULL AND attempts<5 AND due_at<=now() ORDER BY due_at LIMIT 30");
  for(const {id} of due){
   if(queue)await queue.add("deliver",{id},{jobId:id,removeOnComplete:true,removeOnFail:true});
   else await deliver(id);
  }
 }catch(error){console.error("Notification dispatch:",error.name);}finally{busy=false;}
},1500);
for(const signal of ["SIGINT","SIGTERM"])process.once(signal,async()=>{clearInterval(timer);await worker?.close();await queue?.close();await pool.end();});
