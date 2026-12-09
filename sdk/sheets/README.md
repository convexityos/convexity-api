# Optera Engine Spreadsheet Add-Ins (Excel & Google Sheets)

Bring point-in-time SEC XBRL fundamentals, operational KPIs, composite Convexity Scores, and ASC 470 debt maturity ladders from the **Optera Engine** directly into analyst models via `POST /api/v1/formula/evaluate`.

## Supported Formulas

- `=CVX.METRIC("NVDA", "revenue", "annual", "2025-06-01")`
- `=CVX.KPI("SNOW", "net_revenue_retention")`
- `=CVX.SCORE("MSFT")`
- `=CVX.DEBT("AAPL", "next_12m")`
