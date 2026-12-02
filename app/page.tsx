"use client";

import {useState,type FormEvent,type ReactNode} from "react";
import {QueryClient,QueryClientProvider,useQuery,useQueryClient} from "@tanstack/react-query";

type User={id:string;email:string;role:string;department:string;approval_limit:string};
type Cat={items:{id:string;sku:string;name:string}[];warehouses:{id:string;name:string}[];vendors:{id:string;name:string;email:string}[]};
type Order={id:string;item_id:string;warehouse_id:string;vendor_id?:string;customer?:string;qty:number;unit_cents:number;status:string};
type Bill={id:string;reference:string;purchase_id?:string;sale_id?:string;subtotal_cents:string;tax_cents:string;payment_id?:string};
type Report={active_purchases:number;paid_sales:number;inventory_cents:number;sales_cents:number;unpaid_vendor_cents:number;journal_delta_cents:number;inventory_variance_cents:number};
type Mutation=(path:string,data:object,success?:string)=>Promise<boolean>;
const base="/api/v1", formatter=new Intl.NumberFormat("en-US",{style:"currency",currency:"USD"});
const money=(cents:number|string)=>formatter.format(Number(cents)/100);
const val=(f:FormData,key:string)=>String(f.get(key)??"");
const cents=(f:FormData,key:string)=>Math.round(Number(val(f,key))*100);
const currentMonth=()=>new Date().toISOString().slice(0,7);
let refreshing:Promise<Response>|null=null;
async function request<T>(path:string,body?:object,retry=true):Promise<T>{
 const response=await fetch(base+path,body===undefined?{}:{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
 if(response.status===401&&retry&&!path.startsWith("/auth/")){
  refreshing??=fetch(base+"/auth/refresh",{method:"POST",headers:{"Content-Type":"application/json"},body:"{}"}).finally(()=>{refreshing=null;});
  if((await refreshing).ok)return request<T>(path,body,false);
 }
 if(response.status===204)return undefined as T;
 const data=await response.json();if(!response.ok)throw new Error(data.error??"Request failed.");return data;
}
function useData<T>(path:string,enabled=true){return useQuery({queryKey:[path],queryFn:()=>request<T>(path),retry:false,enabled});}
function Panel({title,children}:{title:string;children:ReactNode}){return <section className="panel" aria-label={title}><h2>{title}</h2>{children}</section>;}
function Metric({title,value}:{title:string;value:number|string}){return <div className="metric"><p>{title}</p><strong>{value}</strong></div>;}
function Field({name,label,type="text",initial,step}:{name:string;label:string;type?:string;initial?:string;step?:string}){return <label>{label}<input name={name} type={type} defaultValue={initial} step={step} required/></label>;}
function Select({name,label,options}:{name:string;label:string;options:[string,string][]}){return <label>{label}<select defaultValue="" name={name} required><option value="">Choose…</option>{options.map(([id,title])=><option key={id} value={id}>{title}</option>)}</select></label>;}
function send(action:Mutation,path:string,body:(f:FormData)=>object,message?:string){
 return (event:FormEvent<HTMLFormElement>)=>{event.preventDefault();const form=event.currentTarget;void action(path,body(new FormData(form)),message).then(ok=>{if(ok)form.reset();});};
}
function GridTable({heads,rows}:{heads:string[];rows:ReactNode[][]}){
 return <div className="table"><table><thead><tr>{heads.map(head=><th key={head}>{head}</th>)}</tr></thead><tbody>{rows.map((row,index)=><tr key={index}>{row.map((cell,i)=><td key={i}>{cell}</td>)}</tr>)}</tbody></table>{rows.length===0&&<p className="muted">No records to display.</p>}</div>;
}

function Portal(){
 const query=useQueryClient();
 const [tab,setTab]=useState("Overview"),[status,setStatus]=useState(""),[busy,setBusy]=useState(false);
 const [creating,setCreating]=useState(false);
 const registration=useData<{registrationEnabled:boolean}>("/auth/config");
 const session=useData<User>("/me"),user=session.data;
 const catalog=useData<Cat>("/catalog",!!user);
 const report=useData<Report>("/report",!!user&&["admin","finance","manager"].includes(user.role));
 const action:Mutation=async(path,body,success="Saved.")=>{
  setBusy(true);setStatus("");
  try{
   const result=await request<{replayed?:boolean}>(path,body);
   if(path==="/auth/logout"){setTab("Overview");query.clear();query.setQueryData(["/me"],null);}else await query.invalidateQueries();
   setStatus(result?.replayed?"The matching posting was already recorded.":success);return true;
  }catch(error){setStatus((error as Error).message);return false;}finally{setBusy(false);}
 };
 if(session.isPending)return <main><p>Loading EnterpriseX…</p></main>;
 if(!user)return <main className="login"><div className="brand"><span className="mark">X</span>EnterpriseX</div><Panel title={creating?"Create a sales workspace":"Sign in"}>{status&&<p className="status" role="status">{status}</p>}<form key={String(creating)} onSubmit={send(action,creating?"/auth/register":"/auth/login",f=>({email:val(f,"email"),password:val(f,"password")}),"")}><Field name="email" label="Email address" type="email"/><Field name="password" label="Password" type="password"/>{creating&&<p>Use a password with at least 12 characters.</p>}<button className="primary" disabled={busy}>{creating?"Create account":"Sign in"}</button>{registration.data?.registrationEnabled&&<button type="button" disabled={busy} onClick={()=>{setCreating(!creating);setStatus("");}}>{creating?"Back to sign in":"Create an account"}</button>}</form></Panel></main>;
 const options=[["Overview",["procurement","warehouse","sales","finance","manager","admin"]],["Purchasing",["procurement","warehouse","finance","manager","admin"]],["Inventory",["warehouse","finance","manager","sales","admin"]],["Sales",["sales","warehouse","finance","manager","admin"]],["Vendors",["procurement","finance","manager","admin"]],["Finance",["finance","admin"]],["Audit",["finance","manager","admin"]]] as const;
 return <div className="frame"><aside><div className="brand"><span className="mark">X</span>EnterpriseX</div><nav aria-label="Workspace">{options.filter(([,roles])=>(roles as readonly string[]).includes(user.role)).map(([title])=><button key={title} aria-current={tab===title?"page":undefined} onClick={()=>{setTab(title);setStatus("");}}>{title}</button>)}</nav><div className="profile"><strong>{user.department}</strong><p>{user.email}</p></div></aside>
 <div><header><strong>Operations workspace</strong><div className="row"><span className="badge">{user.role}</span><button className="secondary" onClick={()=>void action("/auth/logout",{},"Signed out.")} disabled={busy}>Sign out</button></div></header>
 <main><div className="hero"><h1>{tab==="Overview"?"Executive overview":tab}</h1>{tab==="Overview"&&<p className="muted">Purchasing, inventory, sales and finance in one workspace.</p>}</div>{status&&<p role="status" className="status">{status}</p>}
 {tab==="Overview"&&<div className="stack">{report.isError&&<p role="alert">{report.error.message}</p>}{report.data?<><div className="metrics"><Metric title="Active purchases" value={report.data.active_purchases}/><Metric title="Inventory value" value={money(report.data.inventory_cents)}/><Metric title="Invoiced sales" value={money(report.data.sales_cents)}/><Metric title="Vendor invoices due" value={money(report.data.unpaid_vendor_cents)}/></div><Panel title="Ledger reconciliation"><div className="grid"><Metric title="Journal imbalance" value={money(report.data.journal_delta_cents)}/><Metric title="Inventory variance" value={money(report.data.inventory_variance_cents)}/><Metric title="Paid sales" value={report.data.paid_sales}/></div></Panel></>:<Panel title="Your workspace"><p>Choose a permitted module from the navigation.</p></Panel>}</div>}
 {tab==="Purchasing"&&<Orders key="purchases" kind="purchases" role={user.role} catalog={catalog.data} action={action} busy={busy}/>}
 {tab==="Sales"&&<Orders key="sales" kind="sales" role={user.role} catalog={catalog.data} action={action} busy={busy}/>}
 {tab==="Inventory"&&<Inventory role={user.role}/>}
 {tab==="Vendors"&&<Vendors catalog={catalog.data} role={user.role} action={action} busy={busy}/>}
 {tab==="Finance"&&<Finance action={action} busy={busy}/>}
 {tab==="Audit"&&<Audit role={user.role} action={action} busy={busy}/>}
 </main></div></div>;
}
function Orders({kind,role,catalog,action,busy}:{kind:"purchases"|"sales";role:string;catalog?:Cat;action:Mutation;busy:boolean}){
 const [selected,setSelected]=useState("");
 const data=useData<Order[]>("/"+kind);
 const item=data.data?.find(x=>x.id===selected);
 const buy=kind==="purchases", canCreate=role==="admin"||role===(buy?"procurement":"sales");
 const nameFor=(id:string)=>catalog?.items.find(x=>x.id===id)?.name??"Item";
 const wareFor=(id:string)=>catalog?.warehouses.find(x=>x.id===id)?.name??"Warehouse";
 return <div className="stack">
 {canCreate&&<Panel title={buy?"New purchase order":"New sales order"}><form onSubmit={send(action,"/"+kind,f=>({
  warehouseId:val(f,"warehouse"),itemId:val(f,"item"),qty:Number(val(f,"qty")),unitCents:cents(f,"price"),
  ...(buy?{vendorId:val(f,"vendor")}:{customer:val(f,"customer")})
 }))}><div className="grid"><Select name="warehouse" label="Warehouse" options={(catalog?.warehouses??[]).map(w=>[w.id,w.name])}/><Select name="item" label="Item" options={(catalog?.items??[]).map(i=>[i.id,i.sku+" · "+i.name])}/>
 {buy?<Select name="vendor" label="Vendor" options={(catalog?.vendors??[]).map(v=>[v.id,v.name])}/>:<Field name="customer" label="Customer"/>}
 <Field name="qty" label="Quantity" type="number" initial="1" step="1"/><Field name="price" label="Unit price in USD" type="number" step=".01"/></div><button className="primary" disabled={busy}>Create order</button></form></Panel>}
 <Panel title={buy?"Purchase orders":"Sales orders"}>{data.isError&&<p role="alert">{data.error.message}</p>}<GridTable heads={["Reference","Item","Warehouse","Units","Subtotal","Status"]} rows={(data.data??[]).map(x=>[
 <button className="link" key={x.id} onClick={()=>setSelected(x.id)}>{buy?("PO-"+x.id.slice(0,8)):(x.customer??"Order")}</button>,nameFor(x.item_id),wareFor(x.warehouse_id),x.qty,money(x.qty*x.unit_cents),<span className="badge" key="status">{x.status}</span>])}/></Panel>
 {item&&<OrderDetail key={item.id} kind={kind} order={item} itemName={nameFor(item.item_id)} action={action} role={role} busy={busy}/>}
 </div>;
}
function OrderDetail({kind,order,itemName,role,action,busy}:{kind:"purchases"|"sales";order:Order;itemName:string;role:string;action:Mutation;busy:boolean}){
 const buy=kind==="purchases",path="/"+kind+"/"+order.id;
 const subtotal=order.qty*order.unit_cents;
 const docs=useData<{id:string;filename:string}[]>(path+"/documents",buy);
 const [error,setError]=useState("");
 const stage=order.status;
 const warehouse=role==="warehouse"||role==="admin",finance=role==="finance"||role==="admin";
 const allowed:[string,string][]=[];
 if(buy&&stage==="draft"&&(role==="procurement"||role==="admin"))allowed.push(["submit","Submit for approval"]);
 if(buy&&stage==="submitted"&&(role==="manager"||role==="admin"))allowed.push(["approve","Approve purchase"]);
 if(buy&&stage==="approved"&&warehouse)allowed.push(["receive","Receive goods"]);
 if(buy&&stage==="received"&&warehouse)allowed.push(["reverse","Reverse receipt"]);
 if(!buy&&stage==="draft"&&warehouse)allowed.push(["ship","Ship order"]);
 return <div className="stack"><Panel title={buy?"Purchase order detail":"Sales order detail"}>
 <p>{itemName} · {order.qty} units · {money(subtotal)} · {stage}</p>
 <div className="row spaced">{allowed.map(([endpoint,title])=><button key={endpoint} className={endpoint==="reverse"?"secondary":"primary"} disabled={busy} onClick={()=>void action(path+"/"+endpoint,{},"Order updated.")}>{title}</button>)}</div>
 {finance&&stage===(buy?"received":"shipped")&&<form className="spaced" onSubmit={send(action,path+"/invoice",f=>({reference:val(f,"reference"),subtotalCents:cents(f,"subtotal"),taxBps:Math.round(Number(val(f,"tax"))*100)}),"Invoice posted.")}><div className="grid"><Field name="reference" label="Invoice reference"/><Field name="subtotal" label="Invoice subtotal in USD" type="number" initial={String(subtotal/100)} step=".01"/><Field name="tax" label="Tax percentage" type="number" initial="5" step=".01"/></div><button className="primary" disabled={busy}>Post invoice</button></form>}</Panel>
 {buy&&<Panel title="Purchase documents">{(docs.data??[]).map(doc=><p className="timeline" key={doc.id}><a className="link" href={base+"/documents/"+doc.id+"/download"}>{doc.filename}</a></p>)}{["procurement","finance","admin"].includes(role)&&<form onSubmit={async event=>{
  event.preventDefault();const form=event.currentTarget;const file=new FormData(form).get("attachment");
  if(!(file instanceof File)||!file.size||file.size>1048576){setError("Select a file from 1 byte to 1 MiB.");return;}
  setError("");const bytes=new Uint8Array(await file.arrayBuffer());const contents=btoa(Array.from(bytes,byte=>String.fromCharCode(byte)).join(""));
  if(await action(path+"/documents",{filename:file.name,contents},"Document uploaded."))form.reset();
 }}><Field name="attachment" label="Upload document" type="file"/><button className="small" disabled={busy}>Attach document</button></form>}{error&&<p role="alert">{error}</p>}</Panel>}</div>;
}
function Inventory({role}:{role:string}){
 const stock=useData<{sku:string;name:string;warehouse:string;qty:number;value_cents:string}[]>("/stock");
 const moves=useData<{id:string;sku:string;warehouse:string;qty_delta:number;value_delta:string;source_type:string}[]>("/movements",role!=="sales");
 return <div className="stack"><Panel title="Stock by warehouse"><GridTable heads={["SKU","Item","Warehouse","Quantity","Value"]} rows={(stock.data??[]).map(x=>[x.sku,x.name,x.warehouse,x.qty,money(x.value_cents)])}/></Panel>{role!=="sales"&&<Panel title="Stock ledger"><GridTable heads={["SKU","Warehouse","Movement","Units","Value change"]} rows={(moves.data??[]).map(x=>[x.sku,x.warehouse,x.source_type,x.qty_delta,money(x.value_delta)])}/></Panel>}</div>;
}
function Vendors({catalog,role,action,busy}:{catalog?:Cat;role:string;action:Mutation;busy:boolean}){
 return <div className="stack"><Panel title="Vendor directory"><GridTable heads={["Vendor","Email"]} rows={(catalog?.vendors??[]).map(v=>[v.name,v.email])}/></Panel>{["procurement","admin"].includes(role)&&<div className="grid"><Panel title="Add vendor"><form onSubmit={send(action,"/vendors",f=>({name:val(f,"name"),email:val(f,"email")}))}><Field name="name" label="Vendor name"/><Field name="email" label="Vendor email" type="email"/><button className="primary" disabled={busy}>Save vendor</button></form></Panel><Panel title="Vendor sandbox"><form onSubmit={send(action,"/vendors/mock-import",f=>({partner:val(f,"partner")}))}><Select name="partner" label="Mock vendor" options={[["paperworks","Paperworks"],["supplyco","SupplyCo"]]}/><button className="small" disabled={busy}>Import mock vendor</button></form></Panel></div>}</div>;
}
function Finance({action,busy}:{action:Mutation;busy:boolean}){
 const ledger=useData<{code:string;name:string;debit:string;credit:string}[]>("/ledger"), journals=useData<{id:string;period:string;source_type:string;lines:{account:string;debit:number;credit:number}[]}[]>("/journals");
 const invoices=useData<Bill[]>("/invoices"),periods=useData<{period:string;closed:boolean}[]>("/periods");
 const [chosen,setChosen]=useState(""),[csvStatus,setCsvStatus]=useState("");
 const invoice=invoices.data?.find(i=>i.id===chosen);
 return <div className="stack"><Panel title="Invoices and payments"><GridTable heads={["Invoice","Type","Subtotal","Tax","Status"]} rows={(invoices.data??[]).map(b=>[<button className="link" key={b.id} onClick={()=>setChosen(b.id)}>{b.reference}</button>,b.purchase_id?"Vendor":"Customer",money(b.subtotal_cents),money(b.tax_cents),b.payment_id?"Paid":"Open"])}/>
 {invoice&&!invoice.payment_id&&<form className="spaced" key={invoice.id} onSubmit={send(action,"/invoices/"+invoice.id+"/pay",f=>({reference:val(f,"reference"),amountCents:cents(f,"total")}),"Payment recorded.")}><div className="grid"><Field name="reference" label="Payment reference"/><Field name="total" label="Payment in USD" type="number" initial={String((Number(invoice.subtotal_cents)+Number(invoice.tax_cents))/100)} step=".01"/></div><button className="primary" disabled={busy}>Record payment</button></form>}</Panel>
 <Panel title="Chart of accounts and trial balance"><a className="link" href={base+"/ledger/export"}>Download trial balance CSV</a><GridTable heads={["Code","Account","Debits","Credits"]} rows={(ledger.data??[]).map(a=>[a.code,a.name,money(a.debit),money(a.credit)])}/></Panel>
 <Panel title="Posted journals">{(journals.data??[]).map(j=><details className="timeline" key={j.id}><summary>{j.source_type} · {j.period.slice(0,7)}</summary><GridTable heads={["Account","Debit","Credit"]} rows={j.lines.map(l=>[l.account,money(l.debit),money(l.credit)])}/></details>)}</Panel>
 <div className="grid"><Panel title="Financial periods">{(periods.data??[]).map(p=><p key={p.period} className="timeline">{p.period.slice(0,7)} · {p.closed?"Closed":"Open"}</p>)}<form className="spaced" onSubmit={send(action,"/periods",f=>({period:val(f,"period")+"-01",closed:val(f,"state")==="closed"}))}><Field name="period" label="Financial month" type="month" initial={currentMonth()}/><Select name="state" label="Period state" options={[["open","Open"],["closed","Closed"]]}/><button className="small" disabled={busy}>Save period</button></form></Panel>
 <Panel title="Journal import preview"><form onSubmit={async event=>{
  event.preventDefault();const form=new FormData(event.currentTarget);
  try{const preview=await request<{balanced:boolean;debit_cents:number}>("/journal/preview",{csvText:val(form,"csv")});setCsvStatus("Balanced journal · "+money(preview.debit_cents)+" per side.");}catch(error){setCsvStatus((error as Error).message);}
 }}><label>Accounting CSV<textarea name="csv" defaultValue={"account,debit,credit\n1200,200,0\n2100,0,200"} required/></label><button className="small">Validate CSV</button></form>{csvStatus&&<p role="status" className="spaced">{csvStatus}</p>}</Panel></div></div>;
}
function Audit({role,action,busy}:{role:string;action:Mutation;busy:boolean}){
 const log=useData<{action:string;record_id:string;created_at:string}[]>("/audit"),notice=useData<{id:string;subject:string;attempts:number;error?:string;delivered_at?:string}[]>("/notices",role==="admin");
 return <div className="grid"><Panel title="Audit trail"><GridTable heads={["Action","Record","Time"]} rows={(log.data??[]).map(x=>[x.action,x.record_id?.slice(0,8)??"—",new Date(x.created_at).toLocaleString()])}/></Panel>{role==="admin"&&<Panel title="Notification jobs">{(notice.data??[]).map(n=><div className="timeline row spread" key={n.id}><span>{n.subject} · {n.delivered_at?"Delivered":n.error??"Queued"}</span>{!n.delivered_at&&n.attempts>=5&&<button className="small" disabled={busy} onClick={()=>void action("/notices/"+n.id+"/retry",{})}>Retry</button>}</div>)}{!notice.data?.length&&<p>No notifications yet.</p>}</Panel>}</div>;
}
export default function Page(){const [client]=useState(()=>new QueryClient({defaultOptions:{queries:{staleTime:4000}}}));return <QueryClientProvider client={client}><Portal/></QueryClientProvider>;}
