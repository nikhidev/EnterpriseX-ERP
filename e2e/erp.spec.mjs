import {test,expect} from "@playwright/test";
async function login(page,role){
 await page.goto("/");
 await page.getByLabel("Email address").fill(role+"@enterprisex.test");
 await page.getByLabel("Password").fill(process.env.DEMO_PASSWORD);
 await page.getByRole("button",{name:"Sign in",exact:true}).click();
 await expect(page.getByRole("heading",{name:"Executive overview"})).toBeVisible();
}
test("finance reviews reconciliation and trial balance",async({page})=>{
 await login(page,"finance");
 await expect(page.getByRole("region",{name:"Ledger reconciliation"})).toContainText("$0.00");
 if(process.env.ERP_CAPTURE==="true")await page.screenshot({path:"output/evidence/dashboard.png"});
 await page.getByRole("button",{name:"Finance",exact:true}).click();
 await expect(page.getByRole("region",{name:"Chart of accounts and trial balance"})).toContainText("Inventory");
 await page.getByRole("button",{name:"Validate CSV"}).click();
 await expect(page.getByRole("status")).toHaveText(/Balanced journal/);
});
test("procurement sees purchase orders and vendor sandbox without finance controls",async({page})=>{
 await page.setViewportSize({width:390,height:844});
 await login(page,"procurement");
 await expect(page.getByRole("button",{name:"Finance",exact:true})).toHaveCount(0);
 await page.getByRole("button",{name:"Purchasing",exact:true}).click();
 await expect(page.getByRole("region",{name:"Purchase orders"})).toContainText("submitted");
 await page.getByRole("button",{name:"Vendors",exact:true}).click();
 await expect(page.getByRole("region",{name:"Vendor directory"})).toContainText("Atlas Supplies");
 expect(await page.evaluate(()=>document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
