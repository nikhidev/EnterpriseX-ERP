# EnterpriseX architecture

```mermaid
flowchart LR
  Browser -->|Same-origin session| Next
  Next -->|Versioned REST| Express
  Express -->|Atomic business postings| PostgreSQL
  Express -->|Protected validation and reporting| FastAPI
  PostgreSQL -->|Durable notices| Worker
  Worker -->|Compose dispatch| Redis
  Worker -->|Delivery state| PostgreSQL
```

Next.js owns presentation. Express owns workflow transitions, permissions and journal construction. PostgreSQL is authoritative for purchasing, inventory, invoicing, payment records and the ledger. FastAPI validates proposed journal lines, rounds tax using Decimal, reconciles ledger snapshots and returns deterministic CSV. The worker uses PostgreSQL outbox rows locally and BullMQ dispatch with Redis in Compose.

```mermaid
erDiagram
  ORGANIZATION ||--o{ BRANCH : contains
  BRANCH ||--o{ WAREHOUSE : contains
  ORGANIZATION ||--o{ VENDOR : manages
  VENDOR ||--o{ PURCHASE : supplies
  PURCHASE ||--o| APPROVAL : requires
  WAREHOUSE ||--o{ STOCK : holds
  ITEM ||--o{ STOCK : identifies
  STOCK ||--o{ MOVEMENT : records
  WAREHOUSE ||--o{ SALE : fulfills
  PURCHASE ||--o| INVOICE : matches
  SALE ||--o| INVOICE : bills
  INVOICE ||--o| PAYMENT : settles
  PERIOD ||--o{ JOURNAL : groups
  JOURNAL ||--o{ JOURNAL_LINE : contains
  ACCOUNT ||--o{ JOURNAL_LINE : classifies
  JOURNAL ||--o| MOVEMENT : posts
```

## Business rules

| Step | Debit | Credit |
| --- | --- | --- |
| Purchase receipt | Inventory | Goods received not invoiced |
| Matched vendor invoice | Goods received not invoiced and recoverable tax | Accounts payable |
| Recorded vendor payment | Accounts payable | Cash |
| Shipment | Cost of goods sold | Inventory |
| Customer invoice | Accounts receivable | Sales revenue and tax payable |
| Recorded customer payment | Cash | Accounts receivable |
| Uninvoiced receipt reversal | Goods received not invoiced | Inventory |

Approval and warehouse operations lock the order. Stock postings then lock one warehouse/item balance. The current financial period is read under a shared lock, which serializes posting with closing the period. FastAPI validation and the deferred PostgreSQL balance check must pass before commit. Numbered movement rows represent posting order. Shipments use moving weighted-average cost in integer cents with half-up rounding. A reversal is an equal and opposite posting and is allowed only for the latest uninvoiced receipt on that stock balance.

Invoice and payment uniqueness protects against concurrency and replay. The API returns the earlier result for a matching request and rejects a conflicting invoice or payment. Each step is its own transaction. An invalid invoice leaves a valid prior receipt reconciled and awaiting matching. A rollback of a failed receipt removes both stock and accounting changes.

## Scope and reporting

The account organization is the tenant boundary. Non-admin staff use their assigned branch. Procurement and managers are further scoped by department for purchasing. Warehouse staff are scoped to their assigned warehouse. A manager uses the per-account approval limit and cannot approve their own purchase. Administrative access stays within its tenant.

Reports use one repeatable-read snapshot before sending totals to FastAPI. The ledger imbalance is total debits less total credits. Inventory variance is stock value less the Inventory account balance. Sales amounts exclude tax. Unpaid vendor amounts include tax.

## Deployment

The Compose stack keeps database, Redis and internal FastAPI ports private. Set environment-specific secrets, provision an authorized VM and DNS, and use the Caddy HTTPS overlay. Use structured logs and readiness endpoints with the deployment's monitoring service. Take PostgreSQL custom-format backups into approved encrypted storage and restore them into a temporary database for verification.
