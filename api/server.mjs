import express from "express";
import helmet from "helmet";
import cookieParser from "cookie-parser";
import {randomUUID} from "node:crypto";
import {z,ZodError} from "zod";
import {pool,one,rows,transaction} from "./db.mjs";
import {authRoutes,currentAccount} from "./auth.mjs";
import {processing,reconcile,reject} from "./ledger.mjs";
import {receive,reverseReceipt,ship,invoice,pay} from "./workflows.mjs";

const app=express(),root="/api/v1";
const route=fn=>(req,res,next)=>Promise.resolve().then(()=>fn(req,res)).catch(next);
const allow=(user,...roles)=>{if(!roles.includes(user.role))reject(403,"This action requires a different role.");};
const uuid=z.uuid(),title=z.string().trim().min(1).max(150), quantity=z.number().int().min(1).max(100000), unit=z.number().int().min(1).max(10000000), amount=z.number().int().min(1).max(2000000000000);
const invoiceInput=z.object({reference:title,subtotalCents:amount,taxBps:z.number().int().min(0).max(10000)});
const purchaseRoles=["procurement","warehouse","manager","finance","admin"];
const saleRoles=["sales","warehouse","finance","admin","manager"];
const id=req=>uuid.parse(req.params.id);
const scope=u=>[u.org_id,u.branch_id,u.role];
const warehouseScope=u=>[...scope(u),u.warehouse_id,u.department];
const scoped=(table)=>`org_id=$1 AND ($3='admin' OR branch_id=$2) AND ($3<>'warehouse' OR warehouse_id=$4)
 ${table==="purchases"?"AND ($3 NOT IN ('procurement','manager') OR department=$5)":"AND ($5::text IS NOT NULL)"}`;
async function getOrder(db,u,table,order,lock=false){
 const record=await one(db,`SELECT * FROM ${table} WHERE ${scoped(table)} AND id=$6 ${lock?"FOR UPDATE":""}`,[...warehouseScope(u),order]);
 if(!record)reject(404,"Order unavailable.");return record;
}
const audit=(db,u,action,record,branch=u.branch_id)=>db.query("INSERT INTO audit(org_id,branch_id,actor_id,action,record_id) VALUES($1,$2,$3,$4,$5)",[u.org_id,branch,u.id,action,record]);
const enqueue=(db,u,subject)=>db.query("INSERT INTO outbox(org_id,subject) VALUES($1,$2)",[u.org_id,subject]);
function get(path,fn){app.get(root+path,route(async(req,res)=>res.json(await fn(req,req.user))));}
function post(path,fn,status=200){app.post(root+path,route(async(req,res)=>res.status(status).json(await fn(req,req.user))));}
app.disable("x-powered-by");
app.use(helmet(),cookieParser(),(req,res,next)=>{
 const start=Date.now();req.requestId=randomUUID();res.set("X-Request-Id",req.requestId).set("Cache-Control","no-store");
 res.on("finish",()=>console.log(JSON.stringify({requestId:req.requestId,method:req.method,path:req.path,status:res.statusCode,ms:Date.now()-start})));
 if(req.method==="POST"&&!req.is("application/json"))return next(Object.assign(new Error("Send JSON."),{status:415}));
 next();
},express.json({limit:"2mb"}));
app.get("/health",(_req,res)=>res.json({status:"ok"}));
app.get("/ready",route(async(_req,res)=>{await pool.query("SELECT 1 FROM organizations LIMIT 1");res.json({status:"ready"});}));
const attempts=new Map();
app.use([root+"/auth/login",root+"/auth/register"],(req,res,next)=>{
 const now=Date.now();for(const [ip,entry] of attempts)if(entry.until<=now)attempts.delete(ip);
 const entry=attempts.get(req.ip)??{until:now+60000,count:0};entry.count++;attempts.set(req.ip,entry);
 if(entry.count>25)return res.status(429).json({error:"Try again in one minute."});next();
});
authRoutes(app,route,reject);
app.use(root,(req,_res,next)=>currentAccount(req).then(user=>{if(!user)reject(401,"Sign in to continue.");req.user=user;next();}).catch(next));
get("/me",(_req,u)=>u);
get("/catalog",async(_req,u)=>{
 const [items,warehouses,vendors]=await Promise.all([
  rows(pool,"SELECT id,sku,name FROM items WHERE org_id=$1 ORDER BY sku LIMIT 100",[u.org_id]),
  rows(pool,"SELECT id,name FROM warehouses WHERE org_id=$1 AND branch_id=$2 AND ($3<>'warehouse' OR id=$4) ORDER BY name",[u.org_id,u.branch_id,u.role,u.warehouse_id]),
  ["procurement","finance","manager","admin"].includes(u.role)?rows(pool,"SELECT id,name,email FROM vendors WHERE org_id=$1 ORDER BY name LIMIT 100",[u.org_id]):[],
 ]);
 return {items,warehouses,vendors};
});
post("/vendors",(req,u)=>transaction(async db=>{
 allow(u,"procurement","admin");const v=z.object({name:title,email:z.email().max(254).toLowerCase()}).parse(req.body);
 const item=await one(db,"INSERT INTO vendors(org_id,name,email) VALUES($1,$2,$3) RETURNING id",[u.org_id,v.name,v.email]);
 await audit(db,u,"vendor.created",item.id);return item;
}),201);
post("/vendors/mock-import",(req,u)=>transaction(async db=>{
 allow(u,"procurement","admin");const {partner}=z.object({partner:z.enum(["paperworks","supplyco"])}).parse(req.body);
 const catalog={paperworks:["Paperworks Mock","orders@paperworks.example"],supplyco:["SupplyCo Mock","orders@supplyco.example"]};
 const [name,email]=catalog[partner];
 const item=await one(db,"INSERT INTO vendors(org_id,name,email) VALUES($1,$2,$3) ON CONFLICT(org_id,email) DO NOTHING RETURNING id",[u.org_id,name,email]);
 if(item)await audit(db,u,"vendor.mock_imported",item.id);
 return item??await one(db,"SELECT id FROM vendors WHERE org_id=$1 AND email=$2",[u.org_id,email]);
}));
const orderFields=z.object({warehouseId:uuid,itemId:uuid,qty:quantity,unitCents:unit});
async function verifyRefs(db,u,v){
 if(!await one(db,"SELECT id FROM warehouses WHERE org_id=$1 AND branch_id=$2 AND id=$3",[u.org_id,u.branch_id,v.warehouseId]))reject(404,"Warehouse unavailable.");
 if(!await one(db,"SELECT id FROM items WHERE org_id=$1 AND id=$2",[u.org_id,v.itemId]))reject(404,"Item unavailable.");
}
const page=req=>(z.coerce.number().int().min(1).max(1000).parse(req.query.page??1)-1)*100;
for(const [table,roles] of [["purchases",purchaseRoles],["sales",saleRoles]]){
 get("/"+table,(req,u)=>{
  allow(u,...roles);
  return rows(pool,`SELECT * FROM ${table} WHERE ${scoped(table)} ORDER BY created_at DESC,id LIMIT 100 OFFSET $6`,[...warehouseScope(u),page(req)]);
 });
 get("/"+table+"/:id",(req,u)=>{allow(u,...roles);return getOrder(pool,u,table,id(req));});
}
post("/purchases",(req,u)=>transaction(async db=>{
 allow(u,"procurement","admin");const v=orderFields.extend({vendorId:uuid}).parse(req.body);
 await verifyRefs(db,u,v);
 if(!await one(db,"SELECT id FROM vendors WHERE org_id=$1 AND id=$2",[u.org_id,v.vendorId]))reject(404,"Vendor unavailable.");
 const item=await one(db,"INSERT INTO purchases(org_id,branch_id,warehouse_id,department,vendor_id,item_id,created_by,qty,unit_cents) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *",[u.org_id,u.branch_id,v.warehouseId,u.department,v.vendorId,v.itemId,u.id,v.qty,v.unitCents]);
 await audit(db,u,"purchase.created",item.id);return item;
}),201);
post("/purchases/:id/submit",(req,u)=>transaction(async db=>{
 allow(u,"procurement","admin");const item=await getOrder(db,u,"purchases",id(req),true);
 if(item.status==="submitted")return item;if(item.status!=="draft")reject(409,"Only a draft can be submitted.");
 const result=await one(db,"UPDATE purchases SET status='submitted' WHERE id=$1 RETURNING *",[item.id]);
 await audit(db,u,"purchase.submitted",item.id,item.branch_id);return result;
}));
post("/purchases/:id/approve",(req,u)=>transaction(async db=>{
 allow(u,"manager","admin");const item=await getOrder(db,u,"purchases",id(req),true);
 if(item.created_by===u.id)reject(403,"You cannot approve your own purchase.");
 const total=item.qty*item.unit_cents;
 if(total>Number(u.approval_limit))reject(403,"This purchase exceeds your approval limit.");
 if(item.status==="approved")return item;if(item.status!=="submitted")reject(409,"Only a submitted purchase can be approved.");
 await db.query("INSERT INTO approvals(purchase_id,approved_by,amount_cents) VALUES($1,$2,$3)",[item.id,u.id,total]);
 const result=await one(db,"UPDATE purchases SET status='approved' WHERE id=$1 RETURNING *",[item.id]);
 await audit(db,u,"purchase.approved",item.id,item.branch_id);await enqueue(db,u,"Purchase approved");return result;
}));
for(const [action,service] of [["receive",receive],["reverse",reverseReceipt]]){
 post("/purchases/:id/"+action,(req,u)=>transaction(async db=>{
  allow(u,"warehouse","admin");const item=await getOrder(db,u,"purchases",id(req),true);
  const result=await service(db,item);
  if(result.status!==item.status)await audit(db,u,"purchase."+action,item.id,item.branch_id);
  return result;
 }));
}
post("/sales",(req,u)=>transaction(async db=>{
 allow(u,"sales","admin");const v=orderFields.extend({customer:title}).parse(req.body);
 await verifyRefs(db,u,v);
 const item=await one(db,"INSERT INTO sales(org_id,branch_id,warehouse_id,item_id,customer,qty,unit_cents) VALUES($1,$2,$3,$4,$5,$6,$7) RETURNING *",[u.org_id,u.branch_id,v.warehouseId,v.itemId,v.customer,v.qty,v.unitCents]);
 await audit(db,u,"sale.created",item.id);return item;
}),201);
post("/sales/:id/ship",(req,u)=>transaction(async db=>{
 allow(u,"warehouse","admin");const item=await getOrder(db,u,"sales",id(req),true);
 const result=await ship(db,item);
 if(result.status!==item.status)await audit(db,u,"sale.shipped",item.id,item.branch_id);
 return result;
}));
for(const [table,kind] of [["purchases","purchase"],["sales","sale"]]){
 post("/"+table+"/:id/invoice",(req,u)=>transaction(async db=>{
  allow(u,"finance","admin");const v=invoiceInput.parse(req.body);
  const item=await getOrder(db,u,table,id(req),true);
  const result=await invoice(db,item,kind,v);
  if(!result.replayed){await audit(db,u,kind+".invoiced",item.id,item.branch_id);await enqueue(db,u,"Invoice posted");}
  return result;
 }));
}
get("/invoices",(req,u)=>{
 allow(u,"finance","admin");
 return rows(pool,"SELECT i.*,p.id AS payment_id FROM invoices i LEFT JOIN payments p ON p.invoice_id=i.id WHERE i.org_id=$1 AND ($3='admin' OR i.branch_id=$2) ORDER BY i.reference LIMIT 100 OFFSET $4",[...scope(u),page(req)]);
});
post("/invoices/:id/pay",(req,u)=>transaction(async db=>{
 allow(u,"finance","admin");const v=z.object({reference:title,amountCents:amount}).parse(req.body);
 const item=await one(db,"SELECT * FROM invoices WHERE org_id=$1 AND ($3='admin' OR branch_id=$2) AND id=$4 FOR UPDATE",[...scope(u),id(req)]);
 if(!item)reject(404,"Invoice unavailable.");
 const result=await pay(db,item,v);
 if(!result.replayed)await audit(db,u,"invoice.payment",item.id,item.branch_id);
 return result;
}));
get("/stock",(req,u)=>{
 allow(u,"warehouse","finance","manager","sales","admin");
 return rows(pool,`SELECT s.qty,s.value_cents,i.name,i.sku,w.name AS warehouse FROM stock s JOIN items i ON i.id=s.item_id JOIN warehouses w ON w.id=s.warehouse_id
 WHERE s.org_id=$1 AND ($3='admin' OR s.branch_id=$2) AND ($3<>'warehouse' OR s.warehouse_id=$4) ORDER BY w.name,i.sku LIMIT 100 OFFSET $5`,[...scope(u),u.warehouse_id,page(req)]);
});
get("/movements",(req,u)=>{
 allow(u,"warehouse","finance","manager","admin");
 return rows(pool,`SELECT m.id,i.sku,w.name AS warehouse,m.qty_delta,m.value_delta,m.source_type,m.created_at FROM movements m
 JOIN stock s USING(warehouse_id,item_id) JOIN items i ON i.id=m.item_id JOIN warehouses w ON w.id=m.warehouse_id
 WHERE s.org_id=$1 AND ($3='admin' OR s.branch_id=$2) AND ($3<>'warehouse' OR s.warehouse_id=$4)
 ORDER BY m.sequence DESC LIMIT 100 OFFSET $5`,[...scope(u),u.warehouse_id,page(req)]);
});
get("/ledger",async(_req,u)=>{
 allow(u,"finance","admin");return reconcile(pool,scope(u));
});
get("/journals",(req,u)=>{
 allow(u,"finance","admin");
 return rows(pool,`SELECT j.id,j.period::text,j.source_type,j.created_at,json_agg(json_build_object('account',l.account_code,'debit',l.debit_cents,'credit',l.credit_cents) ORDER BY l.id) AS lines
 FROM journals j JOIN journal_lines l ON l.journal_id=j.id WHERE j.org_id=$1 AND ($3='admin' OR j.branch_id=$2)
 GROUP BY j.id ORDER BY j.created_at DESC,j.id LIMIT 100 OFFSET $4`,[...scope(u),page(req)]);
});
get("/periods",(_req,u)=>{
 allow(u,"finance","admin");return rows(pool,"SELECT period::text,closed FROM periods WHERE org_id=$1 ORDER BY period DESC LIMIT 100",[u.org_id]);
});
post("/periods",(req,u)=>transaction(async db=>{
 allow(u,"finance","admin");const v=z.object({period:z.iso.date(),closed:z.boolean()}).parse(req.body);
 if(!v.period.endsWith("-01"))reject(400,"Choose the first day of the month.");
 const result=await one(db,"INSERT INTO periods(org_id,period,closed) VALUES($1,$2,$3) ON CONFLICT(org_id,period) DO UPDATE SET closed=$3 RETURNING period::text,closed",[u.org_id,v.period,v.closed]);
 await audit(db,u,v.closed?"period.closed":"period.opened",null);return result;
}));
app.get(root+"/ledger/export",route(async(req,res)=>{
 allow(req.user,"finance","admin");
 const data=await processing("/export",{accounts:await reconcile(pool,scope(req.user))});
 await audit(pool,req.user,"ledger.exported",null);
 res.attachment("enterprisex-trial-balance.csv").type("text/csv").send(data.csv);
}));
post("/journal/preview",(req,u)=>{
 allow(u,"finance","admin");
 const {csvText}=z.object({csvText:z.string().min(1).max(100000)}).parse(req.body);
 return processing("/import",{csv_text:csvText});
});
get("/report",async(_req,u)=>{
 allow(u,"finance","manager","admin");
 const snapshot=await transaction(async db=>{
 await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
 const data=await one(db,`SELECT
 (SELECT count(*)::int FROM purchases WHERE org_id=$1 AND ($3='admin' OR branch_id=$2) AND ($3<>'manager' OR department=$4) AND status IN ('submitted','approved','received','invoiced')) AS active_purchases,
 (SELECT count(*)::int FROM sales WHERE org_id=$1 AND ($3='admin' OR branch_id=$2) AND status='paid') AS paid_sales,
 (SELECT COALESCE(sum(value_cents),0)::text FROM stock WHERE org_id=$1 AND ($3='admin' OR branch_id=$2)) AS inventory_cents,
 (SELECT COALESCE(sum(subtotal_cents),0)::text FROM invoices WHERE org_id=$1 AND ($3='admin' OR branch_id=$2) AND sale_id IS NOT NULL) AS sales_cents,
 (SELECT COALESCE(sum(subtotal_cents+tax_cents),0)::text FROM invoices i WHERE org_id=$1 AND ($3='admin' OR branch_id=$2) AND purchase_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM payments p WHERE p.invoice_id=i.id)) AS unpaid_vendor_cents`,[...scope(u),u.department]);
 return {...data,accounts:await reconcile(db,scope(u))};
 });
 return processing("/report",snapshot);
});
get("/audit",(req,u)=>{
 allow(u,"finance","manager","admin");
 return rows(pool,"SELECT action,record_id,created_at FROM audit WHERE org_id=$1 AND ($3='admin' OR branch_id=$2) ORDER BY id DESC LIMIT 100 OFFSET $4",[...scope(u),page(req)]);
});
get("/notices",(_req,u)=>{
 allow(u,"admin");return rows(pool,"SELECT id,subject,attempts,delivered_at,error FROM outbox WHERE org_id=$1 ORDER BY created_at DESC LIMIT 100",[u.org_id]);
});
post("/notices/:id/retry",(req,u)=>transaction(async db=>{
 allow(u,"admin");const item=await one(db,"UPDATE outbox SET attempts=0,error=NULL,due_at=now() WHERE org_id=$1 AND id=$2 AND delivered_at IS NULL AND attempts>=5 RETURNING id",[u.org_id,id(req)]);
 if(!item)reject(404,"Exhausted notification unavailable.");await audit(db,u,"notice.retried",item.id);return item;
}));
get("/purchases/:id/documents",async(req,u)=>{
 allow(u,...purchaseRoles);const item=await getOrder(pool,u,"purchases",id(req));
 return rows(pool,"SELECT id,filename FROM documents WHERE purchase_id=$1 ORDER BY filename",[item.id]);
});
post("/purchases/:id/documents",(req,u)=>transaction(async db=>{
 allow(u,"procurement","finance","admin");const item=await getOrder(db,u,"purchases",id(req),true);
 const v=z.object({filename:z.string().regex(/^[\w .-]{1,120}$/),contents:z.base64().max(1398104)}).parse(req.body);
 const data=Buffer.from(v.contents,"base64");if(!data.length||data.length>1048576)reject(400,"Upload at most 1 MiB.");
 const doc=await one(db,"INSERT INTO documents(purchase_id,filename,content) VALUES($1,$2,$3) RETURNING id",[item.id,v.filename,data]);
 await audit(db,u,"document.uploaded",doc.id,item.branch_id);return doc;
}),201);
app.get(root+"/documents/:id/download",route(async(req,res)=>{
 const user=req.user;allow(user,...purchaseRoles);
 const doc=await one(pool,"SELECT id,purchase_id,filename,content FROM documents WHERE id=$1",[id(req)]);
 if(!doc)reject(404,"Document unavailable.");
 await getOrder(pool,user,"purchases",doc.purchase_id);
 res.attachment(doc.filename).type("application/octet-stream").send(doc.content);
}));
app.use((_req,res)=>res.status(404).json({error:"Endpoint unavailable."}));
app.use((error,req,res,_next)=>{
 if(error instanceof ZodError)return res.status(400).json({error:"Invalid input.",fields:error.issues.map(x=>x.path.join(".")),requestId:req.requestId});
 const status=error.status??(error.code==="23505"?409:error.code==="23514"?400:500);
 if(status>=500)console.error(JSON.stringify({requestId:req.requestId,code:error.code??error.name}));
 res.status(status).json({error:error.status&&status<500?error.message:status===409?"A related record already exists.":status===400?"Invalid posting.":"Service could not finish the request.",requestId:req.requestId});
});
export {app};
if(process.env.NODE_ENV!=="test"){
 const server=app.listen(Number(process.env.API_PORT??44181),process.env.API_HOST??"127.0.0.1");
 for(const signal of ["SIGINT","SIGTERM"])process.once(signal,()=>server.close(()=>pool.end()));
}
