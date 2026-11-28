#!/usr/bin/env bash
# Daily backup of the local database (private PostgreSQL in ~/.local/share/finanzas), compressed.
# Keeps the daily backups of the last 30 days, plus the first backup of each month forever.
# Run by the systemd user timer finanzas-backup.timer; the database is started for the dump if the app is closed.
set -euo pipefail
umask 077

DIR="${BACKUP_DIR:-$HOME/respaldos/finanzas}"
KEEP_DAYS=30
mkdir -p "$DIR/diarios" "$DIR/mensuales"

today=$(date +%F)
month=$(date +%Y-%m)
daily="$DIR/diarios/finanzas_$today.sql.gz"

DATA="$HOME/.local/share/finanzas"
if ! pg_isready -q -h "$DATA/run"; then
  pg_ctl -D "$DATA/pgdata" -l "$DATA/pg.log" -w start >/dev/null
  trap 'pg_ctl -D "$DATA/pgdata" -m fast stop >/dev/null' EXIT
fi

# Written to a temporary file first, so a failed dump never replaces a good backup
pg_dump --no-owner --no-privileges -h "$HOME/.local/share/finanzas/run" -U finanzas -d finanzas | gzip -9 > "$daily.tmp"
gzip -t "$daily.tmp"
mv "$daily.tmp" "$daily"

# The first backup of the month is kept, even if the computer was off on the 1st
monthly="$DIR/mensuales/finanzas_$month.sql.gz"
[ -e "$monthly" ] || cp "$daily" "$monthly"

find "$DIR/diarios" -name 'finanzas_*.sql.gz' -mtime +$KEEP_DAYS -delete
echo "Respaldo listo: $daily ($(du -h "$daily" | cut -f1))"
