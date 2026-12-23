#!/bin/sh
cd /home/user/veille-arretes-chasse
fini=0
while :; do
  pgrep -f essai/preparer.ts >/dev/null || fini=1
  for p in p1 p2 p3; do xargs -P 5 -I{} npx tsx essai/lire.ts {} $p < /tmp/claude-0/s/443659817958/scratchpad/deps.txt >> /tmp/claude-0/s/443659817958/scratchpad/e2e/lire.log 2>&1; done
  [ $fini = 1 ] && break
  sleep 30
done
echo FIN >> /tmp/claude-0/s/443659817958/scratchpad/e2e/lire.log
