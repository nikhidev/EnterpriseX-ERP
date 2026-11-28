# EnterpriseX ERP

EnterpriseX connects procurement, warehouse operations, sales, invoicing, and accounting. The capstone workflow uses atomic stock and journal postings, matching invoice and payment checks, and an auditable reversal for eligible receipts.

**[Submission PDF](output/pdf/EnterpriseX-ERP-Submission.pdf)** · **[Architecture and ER diagrams](docs/ARCHITECTURE.md)** · **[OpenAPI](docs/openapi.json)** · **[Assessment evidence](#assessment-evidence)**

![EnterpriseX executive reconciliation dashboard](docs/executive-overview.png)

## What EnterpriseX does

| Module | Workflow |
| --- | --- |
| Purchasing | Create a purchase order, submit it, and approve it within a department limit |
| Warehouse | Receive or ship stock and inspect its weighted-average value |
| Sales | Create customer orders and track fulfillment and invoicing |
| Finance | Match invoices, record simulated settlements, and export a trial balance |
| Administration | Review reconciliations and audit events, and retry failed notifications |

A receipt commits its stock movement and journal together. If the accounting period is closed or finance processing fails, PostgreSQL rolls back the receipt. Repeated invoice and payment requests return the original matching posting. See the architecture guide for account mappings and reversal rules.

## Review the local application

Open [EnterpriseX](http://127.0.0.1:44180/). The setup script generates the local `DEMO_PASSWORD` in `.env`. The seeded organization is **Northstar Supply**.

| Role | Account | What to try |
| --- | --- | --- |
| Procurement officer | procurement@enterprisex.test | Create a vendor and purchase order and submit for approval |
| Department manager | manager@enterprisex.test | Approve a submitted purchase within the department's limit |
| Warehouse operator | warehouse@enterprisex.test | Receive goods, ship sales orders and inspect warehouse movements |
| Sales user | sales@enterprisex.test | Create a customer order and review its progress |
| Finance officer | finance@enterprisex.test | Match invoices, record synthetic payments and export the trial balance |
| Administrator | admin@enterprisex.test | Review reconciliation, audit and retry failed notices, and process scoped cross-module workflows |

### Purchase-to-pay demo

1. Open **Purchasing** as the manager. Approve the submitted order for 20 packing boxes from Atlas Supplies.
2. Open the same order as the warehouse operator and choose **Receive goods**. Inventory increases and the receipt posts a matching accrual.
3. As finance, open the received order and post an invoice for **$300.00** before tax. A 5% synthetic tax rate gives a **$315.00** total. A mismatched subtotal is rejected.
4. Open **Finance**, select the invoice, and record the simulated payment. The expected amount is prefilled.
5. In **Overview**, check zero journal imbalance and zero inventory variance. The sales-to-cash flow uses **Sales** to create, ship, and invoice an order before finance records payment.

To demonstrate compensation, receive a separate approved purchase and reverse it while it is the latest uninvoiced receipt on its warehouse/item balance.

## Run locally

On Windows, install Node.js 20.20+, PostgreSQL 16 command-line tools, Python 3.12 and uv. Add their commands to PATH. From PowerShell:

```powershell
git clone https://github.com/nikhidev/EnterpriseX-ERP.git
Set-Location .\EnterpriseX-ERP
.\scripts\setup-local.ps1
.\scripts\start-local.ps1
```

The launcher uses port 44180 for the portal, 44181 for Express, 44182 for finance processing, and 55442 for the dedicated PostgreSQL instance. The setup script generates local secrets and loads synthetic fixtures. Stop application processes with `.\scripts\stop-local.ps1`.

For Docker, set the variables from `.env.example`, run `docker compose up -d --build`, and seed with `docker compose run --rm api node db/seed.mjs`. Compose includes private PostgreSQL and Redis services, a FastAPI processing service and a BullMQ worker. The Windows launcher uses a local PostgreSQL outbox poller.

## Verification

```powershell
npm.cmd run typecheck
.runtime\venv\Scripts\python.exe -m pytest -q python
npm.cmd run test:api
$env:PLAYWRIGHT_BROWSERS_PATH = "$PWD/.runtime/playwright"
npm.cmd exec playwright install chromium
node --env-file=.env node_modules/@playwright/test/cli.js test
npm.cmd run build
```

Start the local stack before integration and browser tests. See [Postman](docs/EnterpriseX.postman_collection.json) and the [incident review](docs/INCIDENT-REVIEW.md).

The Next.js production build, PostgreSQL integration scenario, three pytest cases and two Playwright browser cases passed locally. The integration test exercised replay, rollback, receipt reversal, deferred journal balance and mixed-cost stock. The restore check recovered the seeded purchase and two opening journals with zero imbalance. Local results are in output/evidence/.

## Assessment evidence

| # | Assessment | Evidence and remaining work |
| --- | --- | --- |
| 01 | ERP frontend | Role-aware purchasing, inventory, sales, finance, vendor and executive screens. |
| 02 | ERP backend | Express routes separate workflow orchestration, stock postings and ledger construction. |
| 03 | ERP database | Organization/branch/warehouse relations, periods, approvals, inventory, journals, invoices and payments. |
| 04 | ERP authorization | Session rotation and revocation, branch and warehouse scopes, department approvals, role boundaries and audit. |
| 05 | Finance processing | Decimal tax, journal validation, stock-to-ledger reconciliation, CSV export and import preview. |
| 06 | Business reporting | Repeatable-read rollups for procurement, inventory, sales and finance. |
| 07 | Workflow engine | Atomic receiving and shipping, matching invoices, idempotent payment and eligible compensating receipts. |
| 08 | Integrations | Vendor sandbox, protected attachments, in-app notices and accounting exchange validation. Hosted email and storage integrations remain. |
| 09 | Docker | Compose services, private networks, persistent volumes and health checks. Container execution remains to be verified. |
| 10 | Governance | Migrations, CODEOWNERS and review template. Hosted approvals, protection rules and release tags remain. |
| 11 | CI/CD | Workflow for tests, compilation, database migration, security audit and container builds. Hosted execution and release gates remain. |
| 12 | Workflow testing | Purchase-to-pay, order-to-cash, valuation, invoice replay, journal balance and failure recovery checks. |
| 13 | API documentation | OpenAPI, Postman and FastAPI docs. State transitions and posting rules are in the architecture guide. |
| 14 | Deployment | HTTPS overlay and backup/restore scripts. Public hosting, DNS and monitoring evidence remain. |
| 15 | Incident simulation | Local reproduction notes for rollback, replay, compensation, valuation and mismatched invoices. Hosted incident drills remain. |

Orders in this review build contain one item line. Invoices match a complete receipt or shipment, and payment recording settles the entire invoice. All records are synthetic. The application records simulated settlements and initiates no transfers.
