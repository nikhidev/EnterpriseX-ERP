from pathlib import Path
from xml.sax.saxutils import escape
from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import ParagraphStyle
from reportlab.platypus import Image, PageBreak, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

root = Path(__file__).resolve().parents[1]
out = root / "output/pdf/EnterpriseX-ERP-Submission.pdf"
out.parent.mkdir(parents=True, exist_ok=True)
navy = colors.HexColor("#192C45")
accent = colors.HexColor("#AD6312")
pale = colors.HexColor("#E7EFF8")
body = ParagraphStyle("body", fontName="Helvetica", textColor=navy, fontSize=10, leading=14, spaceAfter=8)
heading = ParagraphStyle("heading", parent=body, fontName="Helvetica-Bold", fontSize=16, leading=20, spaceBefore=10)
title = ParagraphStyle("title", parent=heading, fontSize=35, leading=40, spaceAfter=13)
cell = ParagraphStyle("cell", parent=body, fontSize=8.5, leading=11, spaceAfter=0)
story = []

def text(value, style=body):
    story.append(Paragraph(escape(value), style))

def table(rows, widths):
    content = [[Paragraph("<b>" + escape(item) + "</b>" if index == 0 else escape(item), cell)
                for item in row] for index, row in enumerate(rows)]
    result = Table(content, colWidths=widths, hAlign="LEFT", repeatRows=1)
    result.setStyle(TableStyle([
        ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("BACKGROUND", (0, 0), (-1, 0), pale),
        ("LINEBELOW", (0, 0), (-1, -1), .5, pale),
        ("TOPPADDING", (0, 0), (-1, -1), 5),
        ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
    ]))
    story.extend([result, Spacer(1, 9)])

readme = (root / "README.md").read_text(encoding="utf-8")
rows = [list(map(str.strip, row.strip("|").split("|"))) for row in readme.splitlines()
        if row.startswith("| ") and not row.startswith("| ---")]
text("EnterpriseX ERP", title)
text("Purchasing, warehouse operations, sales, and finance")
text("Project overview", heading)
text("EnterpriseX connects purchase approval, goods receipt, stock valuation, invoice matching, simulated settlement, and sales fulfillment with the general ledger.")
text("Local demonstration", heading)
text("Open http://127.0.0.1:44180/. The setup script generates the local DEMO_PASSWORD in .env.")
table([row for row in rows if row[0] == "Role" or "@" in row[1]], [108, 152, 228])
text("Purchase-to-pay capstone", heading)
text("Approve the Atlas Supplies order and receive 20 packing boxes. Post a matched $300.00 invoice before tax. At the sample 5% rate, record a $315.00 synthetic settlement. Check zero journal imbalance and zero inventory variance in the executive overview.")
text("Architecture", heading)
text("Next.js presents the modules. Express owns permissions and workflow rules. PostgreSQL commits stock and journal postings atomically. FastAPI validates journals, calculates tax, and reconciles reports. An outbox supports local and BullMQ notification dispatch.")
story.append(PageBreak())
text("Verification and evidence", heading)
table([
    ["Check", "Recorded result"],
    ["Build and browser", "TypeScript, production build, and two Playwright tests passed."],
    ["Database workflow", "Purchase-to-pay and order-to-cash passed. Replayed receipts, invoices, and payments created no duplicates."],
    ["Rollback and reversal", "Closed periods and processing failures left stock and journals unchanged. Reversal restored prior inventory."],
    ["Python and restore", "Three Python tests passed. The backup restored one sample purchase and two opening journals with zero imbalance."],
], [146, 342])
text("Executive overview", heading)
story.extend([Image(str(root / "docs/executive-overview.png"), width=488, height=274.5, hAlign="LEFT"), Spacer(1, 9)])
text("Inventory reconciliation", heading)
text("The mixed-cost test shipped at weighted-average cost. Six units remained at a value of 784 cents. Both the inventory variance and journal imbalance were zero.")
story.append(PageBreak())
text("Assessment coverage", heading)
table([row for row in rows if row[0] == "#" or row[0].isdigit()], [28, 125, 335])
text("The README, architecture and ER diagrams, OpenAPI reference, Postman collection, and incident review accompany this report. Hosted deployment and provider evidence remain.")

def frame(canvas, document):
    canvas.setFillColor(accent)
    canvas.rect(50, 787, 43, 2, fill=1, stroke=0)
    canvas.setFillColor(navy)
    canvas.setFont("Helvetica", 8)
    canvas.drawString(50, 801, "ENTERPRISEX / PROJECT SUBMISSION")
    canvas.drawString(50, 34, "LOCAL REVIEW EDITION")
    canvas.drawRightString(545, 34, str(document.page))

document = SimpleDocTemplate(str(out), pagesize=A4, leftMargin=50, rightMargin=50,
                             topMargin=60, bottomMargin=54, title="EnterpriseX ERP Project Submission")
document.build(story, onFirstPage=frame, onLaterPages=frame)
