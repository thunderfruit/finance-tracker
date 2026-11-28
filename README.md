# Finance Tracker

[Español](README.es.md)

Self-hosted web app to track household finances: who spent what, from which account, and on what exactly. FastAPI and PostgreSQL on the back end, plain HTML and JavaScript on the front end.

![Summary page with demo data](docs/img/summary.png)

**Status:** in use and under active development. The interface is in Spanish and amounts are shown in Peruvian soles (S/).

## Screenshots

**Monthly income, spending and net**

![Monthly income, spending and net](docs/img/analysis.png)

**Filterable report**

![Filterable report](docs/img/report.png)

**Loans and repayments**

![Loans and repayments](docs/img/loans.png)

All figures are fictitious.

## Features

- **Movements** split across categories, down to individual purchased items with quantity and unit price.
- **Accounts and sub-accounts** per owner, with transfers and grouping by period.
- **Loans** with partial repayments and remaining balance.
- **Workers and hires**: monthly or per-task pay, advances and final settlement, each generating its own expense.
- **Dashboard and reports**: monthly and yearly totals, spending and income by category, net per owner.
- **Dark interface** that uses the full window width, with colour reserved mostly for amounts and charts.
- **Users and roles**: `admin` manages everything; `limited` has read-only access to the movements of its owners.

## Architecture

```
browser (HTML + JS) ──► FastAPI (one server: API and static pages) ──► PostgreSQL
```

| Path | Contents |
|---|---|
| `backend/` | Routes (`main.py`), sessions and permissions (`auth.py`), connection pool (`db.py`), validation (`schemas.py`), user administration (`manage_users.py`) |
| `frontend/` | One `X.js` per `X.html`, shared helpers in `common.js` |
| `database/` | Numbered SQL migrations, backup script and fictitious demo data |
| `tests/` | Tests for the summary calculations |
| `app.py` | Optional Linux desktop launcher (GTK4/WebKit) |

## Security

- Passwords hashed with scrypt; only a hash of each session token is stored.
- An account locks for 15 minutes after 5 failed logins.
- Limited users work from an allow-list of endpoints, so a new endpoint is closed to them until it is added.
- The interactive API docs are disabled.
- Set `COOKIE_SECURE=1` when serving over HTTPS. It is designed for local or private use.

## Getting started

Requires Python 3 (developed on 3.14) and PostgreSQL.

```bash
git clone https://github.com/thunderfruit/finance-tracker.git && cd finance-tracker
python3 -m venv venv && venv/bin/pip install -r requirements.txt
createdb finanzas
for f in database/[01]*.sql; do psql -v ON_ERROR_STOP=1 -d finanzas -f "$f"; done
psql -d finanzas -f database/demo/test_data.sql   # optional fictitious data
psql -d finanzas -f database/demo/sample_year.sql # optional: a full year, as in the screenshots
cp .env.example backend/.env                      # then fill in your credentials
cd backend
../venv/bin/python manage_users.py add <username> admin
../venv/bin/uvicorn main:app                      # http://127.0.0.1:8000
```

Run `manage_users.py` without arguments to see all user commands.

## Tests

```bash
cd backend && ../venv/bin/python test_permissions.py   # with the server running
cd .. && node --test tests/*.test.js
```

## Limitations

- Single currency and Spanish interface only.
- The desktop launcher expects its own PostgreSQL cluster in `~/.local/share/finanzas`.
- The permission tests write temporary data, so run them against a local database only.

## License

[MIT](LICENSE).
