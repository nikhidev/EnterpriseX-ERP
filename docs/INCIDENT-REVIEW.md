# EnterpriseX incident review

- **Ledger imbalance** — inspect journal and detail rows by source posting. FastAPI rejects malformed or unbalanced proposals. A deferred database constraint checks the final transaction again.
- **Duplicate invoice or payment** — compare the reference, amount and idempotency behavior. Concurrent requests for the same business document return one posted record.
- **Incorrect stock valuation** — compare current quantity and value to movements in sequence, then reconcile inventory value with account 1200. The regression checks remaining stock value after shipment.
- **Partial workflow completion** — the test closes the period and then simulates unavailable processing before receiving the same order. Both requests leave stock and journals unchanged. Reopening the period and retrying produces one receipt.
- **Incorrect receiving transaction** — compensate with an opposite journal and stock movement if the recorded receipt is still uninvoiced and the latest movement. An advanced receipt requires separate reviewed correction.
- **Inconsistent invoice matching** — a wrong invoice total is rejected while the prior receipt remains committed and balanced. Resubmit the matching subtotal or reverse the eligible receipt.
