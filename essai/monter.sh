#!/bin/sh
P="psql -h /tmp -p 54398 -U postgres -v ON_ERROR_STOP=1 -q -At"
sed -i "s|'http://|'https://|g" /tmp/claude-0/s/443659817958/scratchpad/pg/donnees.sql; cp /tmp/claude-0/s/443659817958/scratchpad/pg/*.sql /tmp/; chmod 644 /tmp/*.sql
$P -c "drop schema public cascade; create schema public; drop schema if exists extensions cascade; drop schema if exists auth cascade; drop role if exists anon; drop role if exists authenticated; drop role if exists service_role" >/dev/null 2>&1
for f in /tmp/socle.sql /tmp/m_*.sql /tmp/donnees.sql; do $P -f $f >/dev/null 2>/tmp/claude-0/s/443659817958/scratchpad/pg/err.txt || { echo "ECHEC $f"; head -6 /tmp/claude-0/s/443659817958/scratchpad/pg/err.txt; exit 1; }; done
$P -c "select (select count(*) from arretes),(select count(*) from periodes_chasse),(select count(*) from ref_departements_voisins), public._veille_mode()"
