# Finance Tracker

[English](README.md)

Finanzas familiares: movimientos con detalle por categoría y artículos comprados, préstamos,
dashboard y reportes. Un solo servidor FastAPI sirve el API y las páginas.

![Resumen con datos de ejemplo](docs/img/summary.png)

**Estado:** en uso y en desarrollo. Interfaz en español.

`app.py` es un lanzador de escritorio (GTK4/WebKit) para Linux: espera un PostgreSQL propio ya inicializado en `~/.local/share/finanzas/pgdata`. Para probar el proyecto usa los pasos de abajo.

## Capturas

**Ingresos, gastos y neto por mes**

![Ingresos, gastos y neto por mes](docs/img/analysis.png)

**Reporte con filtros**

![Reporte con filtros](docs/img/report.png)

**Préstamos y pagos**

![Préstamos y pagos](docs/img/loans.png)

Todas las cifras son ficticias.

## Funciones

- Movimientos divididos por categoría, hasta cada artículo comprado.
- Cuentas y subcuentas por propietario, transferencias y períodos.
- Préstamos con pagos parciales; trabajadores con adelantos y pago final.
- Resumen, dashboard y reportes.
- Interfaz oscura a todo el ancho de la ventana, con el color reservado sobre todo para montos y gráficos.
- Roles: `admin` administra todo; `limited` solo consulta los movimientos de sus propietarios.

## Estructura

```
backend/    API FastAPI + psycopg (main.py rutas, auth.py sesiones y permisos,
            db.py pool de conexiones, schemas.py validación)
frontend/   HTML/JS sin framework; cada página X.html usa X.js, más common.js compartido
database/   SQL numerado (aplicar en orden), backup.sh, demo/ con datos ficticios
```

## Correr en local

Crea la base (ver abajo), copia `.env.example` a `backend/.env` y completa tus datos.

```
python3 -m venv venv && venv/bin/pip install -r requirements.txt
cd backend && ../venv/bin/uvicorn main:app --reload    # http://127.0.0.1:8000
```

## Base de datos

Desde la raíz del proyecto:

```
createdb finanzas
for f in database/[01]*.sql; do psql -v ON_ERROR_STOP=1 -d finanzas -f "$f"; done
psql -d finanzas -f database/demo/test_data.sql   # opcional: datos ficticios
psql -d finanzas -f database/demo/sample_year.sql # opcional: un año completo, como en las capturas
```

`database/backup.sh` hace respaldos comprimidos de la base del lanzador de escritorio.

## Usuarios

Al principio no hay ninguno; crea el primero con `manage_users.py add <usuario> admin`.

`admin` ve todo; `limited` solo los movimientos de sus propietarios. Se administran por consola:

```
cd backend && ../venv/bin/python manage_users.py    # muestra los comandos
```

## Pruebas

Con el servidor local corriendo:

```
cd backend && ../venv/bin/python test_permissions.py
```

Cálculos del Resumen (sin servidor):

```
node --test tests/*.test.js
```

## Al cambiar el frontend

Subir el número `?v=` de los `<script>`/`<link>` en todos los HTML, para que los navegadores
no mezclen archivos nuevos con otros guardados en caché.

## Licencia

[MIT](LICENSE).
