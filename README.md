# Finance Tracker

[Español](README.es.md)

Household finance web app: movements split by category and purchased items, accounts and sub-accounts, loans, worker payments, dashboard and reports. FastAPI + PostgreSQL, with plain HTML/JS (no front-end framework).

![Summary page with demo data](docs/img/summary.png)

**Status:** in use and under development. The interface is in Spanish.

## Why it is interesting

- A movement can be broken down into categories and individual purchased items.
- Two roles: `admin` sees everything, `limited` only the movements of its owners.
- One server serves both the API and the pages; permission checks have their own test script.

## Quick start

Requires Python 3 (developed on 3.14) and PostgreSQL.

```bash
python3 -m venv venv && venv/bin/pip install -r requirements.txt
createdb finanzas
for f in database/[01]*.sql; do psql -v ON_ERROR_STOP=1 -d finanzas -f "$f"; done
psql -d finanzas -f database/demo/test_data.sql   # optional fictitious data
cp .env.example backend/.env                      # then fill in your credentials
cd backend
../venv/bin/python manage_users.py add <username> admin
../venv/bin/uvicorn main:app                      # http://127.0.0.1:8000
```

## Tests

```bash
cd backend && ../venv/bin/python test_permissions.py   # with the server running
cd .. && node --test tests/*.test.js
```

## License

[MIT](LICENSE).
