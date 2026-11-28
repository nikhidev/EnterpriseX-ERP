import assert from "node:assert/strict";
import {randomUUID} from "node:crypto";
import {test,after} from "node:test";
import request from "supertest";
import {pool,one,transaction} from "../api/db.mjs";
process.env.NODE_ENV="test";
const {app}=await import("../api/server.mjs");
const {hashPassword}=await import("../api/auth.mjs");
const root="/api/v1",password=randomUUID();
let org,branch,warehouse,otherWarehouse,item,vendor;
async function user(role,opts={}){
 const email=randomUUID()+"@qa.example";
 const member=await one(pool,"INSERT INTO members(email,password_hash,role,org_id,branch_id,department,warehouse_id,approval_limit) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id",[email,hashPassword(password),role,org,branch,opts.department??"Operations",opts.warehouse??null,opts.limit??0]);
 const client=request.agent(app);
 await client.post(root+"/auth/login").send({email,password}).expect(200);
 return {client,id:member.id};
}
after(async()=>{
 try{
  if(!org)return;
  await transaction(async db=>{
   await db.query("DELETE FROM sessions WHERE account_id IN (SELECT id FROM members WHERE org_id=$1)",[org]);
   await db.query("DELETE FROM documents WHERE purchase_id IN (SELECT id FROM purchases WHERE org_id=$1)",[org]);
   await db.query("DELETE FROM payments WHERE invoice_id IN (SELECT id FROM invoices WHERE org_id=$1)",[org]);
   await db.query("DELETE FROM invoices WHERE org_id=$1",[org]);
   await db.query("DELETE FROM movements WHERE warehouse_id IN (SELECT id FROM warehouses WHERE org_id=$1)",[org]);
   await db.query("DELETE FROM approvals WHERE purchase_id IN (SELECT id FROM purchases WHERE org_id=$1)",[org]);
   await db.query("DELETE FROM journal_lines WHERE journal_id IN (SELECT id FROM journals WHERE org_id=$1)",[org]);
   for(const table of ["journals","audit","outbox","stock","purchases","sales","vendors","items","members","warehouses","periods","branches"])await db.query("DELETE FROM "+table+" WHERE org_id=$1",[org]);
   await db.query("DELETE FROM organizations WHERE id=$1",[org]);
  });
 }finally{await pool.end();}
});
test("purchase-to-pay and order-to-cash keep stock, invoices, and journals consistent",async()=>{
 org=(await one(pool,"INSERT INTO organizations(name) VALUES('Synthetic QA') RETURNING id")).id;
 branch=(await one(pool,"INSERT INTO branches(org_id,name) VALUES($1,'QA') RETURNING id",[org])).id;
 warehouse=(await one(pool,"INSERT INTO warehouses(org_id,branch_id,name) VALUES($1,$2,'QA A') RETURNING id",[org,branch])).id;
 otherWarehouse=(await one(pool,"INSERT INTO warehouses(org_id,branch_id,name) VALUES($1,$2,'QA B') RETURNING id",[org,branch])).id;
 item=(await one(pool,"INSERT INTO items(org_id,sku,name) VALUES($1,'QA-1','QA Item') RETURNING id",[org])).id;
 vendor=(await one(pool,"INSERT INTO vendors(org_id,name,email) VALUES($1,'QA vendor','vendor@qa.example') RETURNING id",[org])).id;
 const period=(await one(pool,"INSERT INTO periods(org_id,period) VALUES($1,date_trunc('month',current_date)::date) RETURNING period::text",[org])).period;
 const unbalanced=randomUUID();
 await assert.rejects(transaction(async db=>{
  const entry=await one(db,"INSERT INTO journals(org_id,branch_id,period,source_type,source_id) VALUES($1,$2,$3,'test',$4) RETURNING id",[org,branch,period,unbalanced]);
  await db.query("INSERT INTO journal_lines(journal_id,account_code,debit_cents) VALUES($1,'1200',100)",[entry.id]);
 }),{code:"23514"});
 assert.equal((await pool.query("SELECT id FROM journals WHERE source_id=$1",[unbalanced])).rowCount,0);
 const buyer=(await user("procurement")).client;
 const manager=(await user("manager",{limit:100000})).client;
 const wrongDept=(await user("manager",{department:"Other",limit:100000})).client;
 const low=(await user("manager",{limit:1})).client;
 const wh=(await user("warehouse",{warehouse})).client;
 const wrongWh=(await user("warehouse",{warehouse:otherWarehouse})).client;
 const finance=(await user("finance")).client;
 const seller=(await user("sales")).client;
 const payload={warehouseId:warehouse,itemId:item,vendorId:vendor,qty:10,unitCents:101};
 const purchase=(await buyer.post(root+"/purchases").send(payload).expect(201)).body;
 const path=root+"/purchases/"+purchase.id;
 await wh.post(path+"/receive").send({}).expect(409);
 await buyer.post(path+"/submit").send({}).expect(200);
 await wrongDept.post(path+"/approve").send({}).expect(404);
 await low.post(path+"/approve").send({}).expect(403);
 await manager.post(path+"/approve").send({}).expect(200);
 await wrongWh.get(path).expect(404);
 await finance.post(root+"/periods").send({period,closed:true}).expect(200);
 await wh.post(path+"/receive").send({}).expect(409);
 assert.equal((await wh.get(root+"/stock").expect(200)).body.length,0);
 assert.equal((await finance.get(root+"/journals").expect(200)).body.length,0);
 await finance.post(root+"/periods").send({period,closed:false}).expect(200);

 const previous=process.env.ANALYTICS_URL;
 try{
  process.env.ANALYTICS_URL="http://127.0.0.1:1";
  await wh.post(path+"/receive").send({}).expect(503);
 }finally{
  if(previous===undefined)delete process.env.ANALYTICS_URL;else process.env.ANALYTICS_URL=previous;
 }
 assert.equal((await wh.get(root+"/stock").expect(200)).body.length,0);
 await Promise.all([1,2].map(()=>wh.post(path+"/receive").send({}).expect(200)));
 assert.equal((await wh.get(root+"/stock").expect(200)).body[0].qty,10);
 await finance.post(path+"/invoice").send({reference:"QA-AP",subtotalCents:1009,taxBps:500}).expect(409);
 assert.equal((await finance.get(root+"/journals").expect(200)).body.length,1);
 const invoicePayload={reference:"QA-AP",subtotalCents:1010,taxBps:500};
 const duplicate=await Promise.all([1,2].map(()=>finance.post(path+"/invoice").send(invoicePayload).expect(200)));
 assert.equal(duplicate[0].body.id,duplicate[1].body.id);
 assert.deepEqual(duplicate.map(x=>x.body.replayed).sort(),[false,true]);
 const bill=duplicate[0].body;
 assert.equal(Number(bill.tax_cents),51);
 const payPath=root+"/invoices/"+bill.id+"/pay";
 await finance.post(payPath).send({reference:"QA-PAY",amountCents:1060}).expect(409);
 const payment=await Promise.all([1,2].map(()=>finance.post(payPath).send({reference:"QA-PAY",amountCents:1061}).expect(200)));
 assert.equal(payment[0].body.id,payment[1].body.id);

 const sale=(await seller.post(root+"/sales").send({warehouseId:warehouse,itemId:item,customer:"QA customer",qty:3,unitCents:200}).expect(201)).body;
 const salePath=root+"/sales/"+sale.id;
 await wh.post(salePath+"/ship").send({}).expect(200);
 const customer=(await finance.post(salePath+"/invoice").send({reference:"QA-AR",subtotalCents:600,taxBps:500}).expect(200)).body;
 await finance.post(root+"/invoices/"+customer.id+"/pay").send({reference:"QA-REC",amountCents:630}).expect(200);
 const stock=(await wh.get(root+"/stock").expect(200)).body[0];
 assert.equal(stock.qty,7);assert.equal(Number(stock.value_cents),707);
 const report=(await finance.get(root+"/report").expect(200)).body;
 assert.equal(report.journal_delta_cents,0);assert.equal(report.inventory_variance_cents,0);assert.equal(report.sales_cents,600);

 const next=(await buyer.post(root+"/purchases").send({...payload,qty:2}).expect(201)).body;
 const nextPath=root+"/purchases/"+next.id;
 await buyer.post(nextPath+"/submit").send({}).expect(200);
 await manager.post(nextPath+"/approve").send({}).expect(200);
 await wh.post(nextPath+"/receive").send({}).expect(200);
 await wh.post(nextPath+"/reverse").send({}).expect(200);
 await wh.post(nextPath+"/reverse").send({}).expect(200);
 assert.equal(Number((await wh.get(root+"/stock").expect(200)).body[0].value_cents),707);
 const log=(await finance.get(root+"/journals").expect(200)).body;
 assert.equal(log.length,8);
 for(const entry of log)assert.equal(entry.lines.reduce((sum,line)=>sum+Number(line.debit)-Number(line.credit),0),0);
 const mixed=(await buyer.post(root+"/purchases").send({...payload,qty:3,unitCents:200}).expect(201)).body;
 const mixedPath=root+"/purchases/"+mixed.id;
 await buyer.post(mixedPath+"/submit").send({}).expect(200);
 await manager.post(mixedPath+"/approve").send({}).expect(200);
 await wh.post(mixedPath+"/receive").send({}).expect(200);
 const newSale=(await seller.post(root+"/sales").send({warehouseId:warehouse,itemId:item,customer:"Weighted QA",qty:4,unitCents:250}).expect(201)).body;
 await wh.post(root+"/sales/"+newSale.id+"/ship").send({}).expect(200);
 const mixedStock=(await wh.get(root+"/stock").expect(200)).body[0];
 assert.equal(mixedStock.qty,6);
 assert.equal(Number(mixedStock.value_cents),784);
 const mixedReport=(await finance.get(root+"/report").expect(200)).body;
 assert.equal(mixedReport.inventory_variance_cents,0);
 assert.equal(mixedReport.journal_delta_cents,0);
 const backup=await finance.get(root+"/ledger/export").expect(200);assert.match(backup.text,/Inventory/);
 await finance.post(root+"/journal/preview").send({csvText:"account,debit,credit\n1200,200,0\n2100,0,200"}).expect(200);
});
