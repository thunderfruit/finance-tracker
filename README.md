# Finance Tracker v2

Finanzas familiares: movimientos con detalle por categoría y artículos comprados, préstamos,
dashboard y reportes. Un solo servidor FastAPI sirve el API y las páginas.

App de escritorio local (2026-11-22): ya no está en la red. Se abre desde el menú de aplicaciones
("Finanzas"; copias del icono y del `.desktop` en `desktop/`) o con `./app.py`: arranca un
PostgreSQL privado (`~/.local/share/finanzas/pgdata`, solo socket Unix, sin puerto de red), el API en
127.0.0.1:8731 y una ventana GTK4/WebKit. Al cerrar la ventana se apagan ambos.
La sesión se recuerda (`~/.local/share/finanzas/cookies.sqlite`) y vence tras 30 días sin usarla o con "Salir".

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

`app.py` define `DATABASE_URL` hacia el socket local; `backend/.env` solo se usa al correr uvicorn a mano.

## Base de datos

Base nueva: aplicar `database/[01]*.sql` en orden de nombre (01, 02, 04, ...). Las migraciones
nuevas se agregan con el siguiente número y se aplican primero en local después de un respaldo. `database/demo/test_data.sql` es solo para pruebas.

Respaldo diario de la base local: `database/backup.sh` (timer `finanzas-backup.timer`, 20:00; arranca la base si la app está cerrada; guarda en `~/respaldos/finanzas`).
Los volcados manuales (antes de una migración) van en `~/respaldos/finanzas/manuales`, nunca
dentro del repo.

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
