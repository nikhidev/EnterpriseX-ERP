import pytest
from fastapi.testclient import TestClient
from main import app

client = TestClient(app)

@pytest.fixture
def auth(monkeypatch):
    monkeypatch.setenv("SERVICE_KEY", "test-only")
    return {"X-Service-Key": "test-only"}

def test_tax_requires_auth_and_rounds_half_up(auth):
    data = {"subtotal_cents": 101, "tax_bps": 5000}
    assert client.post("/tax", json=data).status_code == 401
    assert client.post("/tax", headers=auth, json=data).json() == {"tax_cents": 51}

def test_journal_rejects_imbalance_and_csv_conflict(auth):
    rows = [{"account":"1200","debit":200,"credit":0},{"account":"2100","debit":0,"credit":199}]
    assert client.post("/journal", headers=auth, json={"lines":rows}).status_code == 422
    data = "account,debit,credit\n1200,200,0\n2100,0,200"
    assert client.post("/import", headers=auth, json={"csv_text":data}).json()["balanced"] is True

def test_report_reconciles_and_export_orders_accounts(auth):
    accounts = [{"code":"2100","name":"Accrual","debit":0,"credit":200},{"code":"1200","name":"Inventory","debit":200,"credit":0}]
    inp = {"accounts":accounts,"active_purchases":1,"paid_sales":0,"inventory_cents":200,"sales_cents":0,"unpaid_vendor_cents":0}
    result = client.post("/report", headers=auth, json=inp).json()
    assert result["journal_delta_cents"] == result["inventory_variance_cents"] == 0
    assert client.post("/export", headers=auth, json={"accounts":accounts}).json()["csv"].splitlines()[1].startswith("1200,")
