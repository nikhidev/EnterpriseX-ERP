import {randomUUID} from "node:crypto";
import {hashPassword} from "../api/auth.mjs";
import {one,pool,transaction} from "../api/db.mjs";
const roles = ["procurement","warehouse","sales","finance","manager","admin"];
const passwords=process.env.ACCOUNT_PASSWORDS?JSON.parse(process.env.ACCOUNT_PASSWORDS):Object.fromEntries(roles.map(role=>[role,process.env.DEMO_PASSWORD]));
const publicSignup=process.env.PUBLIC_SIGNUP==="true";
const minimum=publicSignup?16:12;
if(roles.some(role=>typeof passwords[role]!=="string"||passwords[role].length<minimum||passwords[role].length>128))throw new Error("Supply a valid password for each assigned account.");
if(publicSignup&&new Set(roles.map(role=>passwords[role])).size!==roles.length)throw new Error("Public deployments require different passwords for assigned accounts.");
try{
 await transaction(async db=>{
  if(await one(db,"SELECT 1 FROM members WHERE email='procurement@enterprisex.test'"))return;
  const org=await one(db,"INSERT INTO organizations(name) VALUES('Northstar Supply') RETURNING id");
  const branch=await one(db,"INSERT INTO branches(org_id,name) VALUES($1,'Central branch') RETURNING id",[org.id]);
  const warehouse=await one(db,"INSERT INTO warehouses(org_id,branch_id,name) VALUES($1,$2,'Central warehouse') RETURNING id",[org.id,branch.id]);
  const accounts={};
  for(const role of roles){
   const item=await one(db,"INSERT INTO members(email,password_hash,role,org_id,branch_id,department,warehouse_id,approval_limit) VALUES($1,$2,$3,$4,$5,'Operations',$6,$7) RETURNING id",[role+"@enterprisex.test",hashPassword(passwords[role]),role,org.id,branch.id,role==="warehouse"?warehouse.id:null,role==="manager"?2500000:role==="admin"?1000000000:0]);
   accounts[role]=item.id;
  }
  const supplier=await one(db,"INSERT INTO vendors(org_id,name,email) VALUES($1,'Atlas Supplies','orders@atlas.example') RETURNING id",[org.id]);
  const item=await one(db,"INSERT INTO items(org_id,sku,name) VALUES($1,'BX-120','Packing boxes') RETURNING id",[org.id]);
  const cables=await one(db,"INSERT INTO items(org_id,sku,name) VALUES($1,'CB-200','Cable bundles') RETURNING id",[org.id]);
  const period=await one(db,"INSERT INTO periods(org_id,period) VALUES($1,date_trunc('month',current_date)::date) RETURNING period::text",[org.id]);
  await db.query("INSERT INTO accounts VALUES('3000','Opening equity') ON CONFLICT DO NOTHING");
  for(const [product,qty,value] of [[item,35,52500],[cables,12,36000]]){
   const key=randomUUID();
   const journal=await one(db,"INSERT INTO journals(org_id,branch_id,period,source_type,source_id) VALUES($1,$2,$3,'opening',$4) RETURNING id",[org.id,branch.id,period.period,key]);
   await db.query("INSERT INTO journal_lines(journal_id,account_code,debit_cents,credit_cents) VALUES($1,'1200',$2,0),($1,'3000',0,$2)",[journal.id,value]);
   await db.query("INSERT INTO stock VALUES($1,$2,$3,$4,$5,$6)",[warehouse.id,product.id,org.id,branch.id,qty,value]);
   await db.query("INSERT INTO movements(warehouse_id,item_id,qty_delta,value_delta,source_type,source_id,journal_id) VALUES($1,$2,$3,$4,'opening',$5,$6)",[warehouse.id,product.id,qty,value,key,journal.id]);
  }
  await db.query("INSERT INTO purchases(org_id,branch_id,warehouse_id,department,vendor_id,item_id,created_by,qty,unit_cents,status) VALUES($1,$2,$3,'Operations',$4,$5,$6,20,1500,'submitted')",[org.id,branch.id,warehouse.id,supplier.id,item.id,accounts.procurement]);
  await db.query("INSERT INTO sales(org_id,branch_id,warehouse_id,item_id,customer,qty,unit_cents) VALUES($1,$2,$3,$4,'Juniper Studio',4,2500)",[org.id,branch.id,warehouse.id,item.id]);
 });
}finally{await pool.end();}
