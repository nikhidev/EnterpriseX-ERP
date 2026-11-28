import {one} from "./db.mjs";
import {credit,debit,journal,lockedStock,movement,processing,reject} from "./ledger.mjs";

export async function receive(db,purchase){
 if(["received","invoiced","paid"].includes(purchase.status))return purchase;
 if(purchase.status!=="approved")reject(409,"Only an approved purchase can be received.");
 await lockedStock(db,purchase);
 const value=purchase.qty*purchase.unit_cents;
 const posting=await journal(db,purchase,"receipt",purchase.id,[debit("1200",value),credit("2100",value)]);
 await movement(db,purchase,"receipt",purchase.qty,value,posting);
 return one(db,"UPDATE purchases SET status='received' WHERE id=$1 RETURNING *",[purchase.id]);
}
export async function reverseReceipt(db,purchase){
 if(purchase.status==="reversed")return purchase;
 if(purchase.status!=="received")reject(409,"Only an uninvoiced receipt can be reversed.");
 const stock=await lockedStock(db,purchase);
 const latest=await one(db,"SELECT source_type,source_id FROM movements WHERE warehouse_id=$1 AND item_id=$2 ORDER BY sequence DESC LIMIT 1",[purchase.warehouse_id,purchase.item_id]);
 const value=purchase.qty*purchase.unit_cents;
 if(latest?.source_type!=="receipt"||latest.source_id!==purchase.id||stock.qty<purchase.qty||Number(stock.value_cents)<value)reject(409,"Later stock activity prevents reversing this receipt.");
 const posting=await journal(db,purchase,"receipt_reversal",purchase.id,[debit("2100",value),credit("1200",value)]);
 await movement(db,purchase,"receipt_reversal",-purchase.qty,-value,posting);
 return one(db,"UPDATE purchases SET status='reversed' WHERE id=$1 RETURNING *",[purchase.id]);
}
export async function ship(db,sale){
 if(["shipped","invoiced","paid"].includes(sale.status))return sale;
 if(sale.status!=="draft")reject(409,"Only draft sales can ship.");
 const stock=await lockedStock(db,sale);
 if(stock.qty<sale.qty)reject(409,"Insufficient stock.");
 const total=BigInt(stock.value_cents), quantity=BigInt(sale.qty), available=BigInt(stock.qty);
 const cost=Number((2n*total*quantity+available)/(2n*available));
 if(!Number.isSafeInteger(cost)||cost<=0)reject(409,"Stock valuation cannot support this posting.");
 const posting=await journal(db,sale,"shipment",sale.id,[debit("5000",cost),credit("1200",cost)]);
 await movement(db,sale,"shipment",-sale.qty,-cost,posting);
 return one(db,"UPDATE sales SET status='shipped' WHERE id=$1 RETURNING *",[sale.id]);
}
export async function invoice(db,record,kind,input){
 const purchase=kind==="purchase", key=purchase?"purchase_id":"sale_id";
 const old=await one(db,`SELECT * FROM invoices WHERE ${key}=$1`,[record.id]);
 if(old){
  if(old.reference!==input.reference||old.tax_bps!==input.taxBps||Number(old.subtotal_cents)!==input.subtotalCents)reject(409,"An invoice already exists with different details.");
  return {...old,replayed:true};
 }
 const required=purchase?"received":"shipped";
 if(record.status!==required)reject(409,"Complete the warehouse step before invoicing.");
 const subtotal=record.qty*record.unit_cents;
 if(subtotal!==input.subtotalCents)reject(409,"Invoice subtotal does not match the order.");
 const {tax_cents:tax}=await processing("/tax",{subtotal_cents:subtotal,tax_bps:input.taxBps});
 const gross=subtotal+tax;
 const lines=purchase?[debit("2100",subtotal),...(tax?[debit("1300",tax)]:[]),credit("2000",gross)]:[debit("1100",gross),credit("4000",subtotal),...(tax?[credit("2200",tax)]:[])];
 const posting=await journal(db,record,kind+"_invoice",record.id,lines);
 const item=await one(db,`INSERT INTO invoices(org_id,branch_id,${key},reference,subtotal_cents,tax_cents,tax_bps,journal_id)
 VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[record.org_id,record.branch_id,record.id,input.reference,subtotal,tax,input.taxBps,posting]);
 await db.query(`UPDATE ${purchase?"purchases":"sales"} SET status='invoiced' WHERE id=$1`,[record.id]);
 return {...item,replayed:false};
}
export async function pay(db,item,input){
 const old=await one(db,"SELECT * FROM payments WHERE invoice_id=$1",[item.id]);
 if(old){
  if(old.reference!==input.reference||Number(old.amount_cents)!==input.amountCents)reject(409,"Payment already recorded with different details.");
  return {...old,replayed:true};
 }
 const amount=Number(item.subtotal_cents)+Number(item.tax_cents);
 if(amount!==input.amountCents)reject(409,"Payment must match the invoice total.");
 const purchase=!!item.purchase_id;
 const lines=purchase?[debit("2000",amount),credit("1000",amount)]:[debit("1000",amount),credit("1100",amount)];
 const posting=await journal(db,item,"payment",item.id,lines);
 const payment=await one(db,"INSERT INTO payments(invoice_id,reference,amount_cents,journal_id) VALUES($1,$2,$3,$4) RETURNING *",[item.id,input.reference,amount,posting]);
 await db.query(`UPDATE ${purchase?"purchases":"sales"} SET status='paid' WHERE id=$1`,[item.purchase_id??item.sale_id]);
 return {...payment,replayed:false};
}
