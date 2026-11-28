import {one,rows} from "./db.mjs";
export function reject(status,message){throw Object.assign(new Error(message),{status});}
export async function processing(path,body){
 let response;
 try{response=await fetch((process.env.ANALYTICS_URL??"http://127.0.0.1:44182")+path,{
   method:"POST",headers:{"Content-Type":"application/json","X-Service-Key":process.env.SERVICE_KEY??""},
   body:JSON.stringify(body),signal:AbortSignal.timeout(3000)});
 }catch{reject(503,"Finance processing is unavailable.");}
 if(response.status===422)reject(409,"Finance validation rejected the proposed posting.");
 if(!response.ok)reject(503,"Finance processing is unavailable.");
 return response.json();
}
export const debit=(account,amount)=>({account,debit:amount,credit:0});
export const credit=(account,amount)=>({account,debit:0,credit:amount});
export async function journal(db,record,type,source,lines){
 const period=await one(db,"SELECT period::text,closed FROM periods WHERE org_id=$1 AND period=date_trunc('month',current_date)::date FOR SHARE",[record.org_id]);
 if(!period||period.closed)reject(409,"The current financial period is closed or missing.");
 await processing("/journal",{lines});
 const head=await one(db,"INSERT INTO journals(org_id,branch_id,period,source_type,source_id) VALUES($1,$2,$3,$4,$5) RETURNING id",[record.org_id,record.branch_id,period.period,type,source]);
 for(const line of lines)await db.query("INSERT INTO journal_lines(journal_id,account_code,debit_cents,credit_cents) VALUES($1,$2,$3,$4)",[head.id,line.account,line.debit,line.credit]);
 return head.id;
}
export async function lockedStock(db,record){
 const args=[record.warehouse_id,record.item_id,record.org_id,record.branch_id];
 await db.query("INSERT INTO stock(warehouse_id,item_id,org_id,branch_id,qty,value_cents) VALUES($1,$2,$3,$4,0,0) ON CONFLICT DO NOTHING",args);
 return one(db,"SELECT qty,value_cents FROM stock WHERE warehouse_id=$1 AND item_id=$2 FOR UPDATE",args.slice(0,2));
}
export async function movement(db,record,type,quantity,value,journalId){
 await db.query("UPDATE stock SET qty=qty+$1,value_cents=value_cents+$2 WHERE warehouse_id=$3 AND item_id=$4",[quantity,value,record.warehouse_id,record.item_id]);
 await db.query("INSERT INTO movements(warehouse_id,item_id,qty_delta,value_delta,source_type,source_id,journal_id) VALUES($1,$2,$3,$4,$5,$6,$7)",[record.warehouse_id,record.item_id,quantity,value,type,record.id,journalId]);
}
export async function reconcile(db,args){
 const totals=await rows(db,`SELECT a.code,a.name,COALESCE(sum(l.debit_cents),0)::text AS debit,COALESCE(sum(l.credit_cents),0)::text AS credit
 FROM accounts a LEFT JOIN (journal_lines l JOIN journals j ON j.id=l.journal_id AND j.org_id=$1 AND ($3='admin' OR j.branch_id=$2)) ON l.account_code=a.code
 GROUP BY a.code,a.name ORDER BY a.code`,args);
 return totals;
}
