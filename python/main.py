import csv
import hmac
import io
import os
from decimal import Decimal, ROUND_HALF_UP
from typing import Annotated

from fastapi import Depends, FastAPI, Header, HTTPException
from pydantic import BaseModel, Field

app = FastAPI(title="EnterpriseX Finance Processing")

def authorized(x_service_key: Annotated[str, Header()] = ""):
    expected = os.environ.get("SERVICE_KEY", "")
    if not expected or not hmac.compare_digest(expected.encode(), x_service_key.encode()):
        raise HTTPException(401, "Service authentication required")

class Line(BaseModel):
    account: str = Field(pattern=r"^[0-9]{4}$")
    debit: int = Field(ge=0)
    credit: int = Field(ge=0)

class Journal(BaseModel):
    lines: list[Line] = Field(min_length=2, max_length=100)

class Tax(BaseModel):
    subtotal_cents: int = Field(gt=0, le=1_000_000_000_000)
    tax_bps: int = Field(ge=0, le=10000)

class Account(BaseModel):
    code: str = Field(pattern=r"^[0-9]{4}$")
    name: str = Field(max_length=150)
    debit: int = Field(ge=0)
    credit: int = Field(ge=0)

class Accounts(BaseModel):
    accounts: list[Account] = Field(max_length=250)

class Report(Accounts):
    active_purchases: int = Field(ge=0)
    paid_sales: int = Field(ge=0)
    inventory_cents: int = Field(ge=0)
    sales_cents: int = Field(ge=0)
    unpaid_vendor_cents: int = Field(ge=0)

class ImportInput(BaseModel):
    csv_text: str = Field(min_length=1, max_length=100000)

def validate_journal(lines):
    debit = sum(line.debit for line in lines)
    credit = sum(line.credit for line in lines)
    if len(lines) < 2 or debit != credit or any((line.debit > 0) == (line.credit > 0) for line in lines):
        raise HTTPException(422, "Journal must contain balanced, one-sided lines")
    return {"debit_cents": debit, "credit_cents": credit, "balanced": True}

@app.get("/health")
def health():
    return {"status": "ok"}

@app.post("/journal", dependencies=[Depends(authorized)])
def journal(batch: Journal):
    return validate_journal(batch.lines)

@app.post("/tax", dependencies=[Depends(authorized)])
def tax(item: Tax):
    total = (Decimal(item.subtotal_cents) * item.tax_bps / 10000).quantize(Decimal("1"), rounding=ROUND_HALF_UP)
    return {"tax_cents": int(total)}

@app.post("/import", dependencies=[Depends(authorized)])
def import_journal(data: ImportInput):
    parser = csv.DictReader(io.StringIO(data.csv_text), strict=True)
    lines = []
    try:
        if parser.fieldnames != ["account", "debit", "credit"]:
            raise ValueError("unexpected headers")
        for row in parser:
            if len(lines) >= 100 or None in row:
                raise ValueError("row count or columns")
            lines.append(Line.model_validate(row))
    except (ValueError, csv.Error) as error:
        raise HTTPException(422, "Invalid journal CSV columns or rows") from error
    return validate_journal(lines)

@app.post("/export", dependencies=[Depends(authorized)])
def export(batch: Accounts):
    output = io.StringIO(newline="")
    writer = csv.writer(output, lineterminator="\n")
    writer.writerow(["account", "name", "debit_cents", "credit_cents"])
    for account in sorted(batch.accounts, key=lambda item: item.code):
        label = "'" + account.name if account.name.lstrip().startswith(("=", "+", "-", "@")) else account.name
        writer.writerow([account.code, label, account.debit, account.credit])
    return {"csv": output.getvalue()}

@app.post("/report", dependencies=[Depends(authorized)])
def report(data: Report):
    journal_delta = sum(a.debit - a.credit for a in data.accounts)
    ledger_stock = sum(a.debit - a.credit for a in data.accounts if a.code == "1200")
    return data.model_dump(exclude={"accounts"}) | {"journal_delta_cents": journal_delta,
        "ledger_stock_cents": ledger_stock, "inventory_variance_cents": data.inventory_cents - ledger_stock}
