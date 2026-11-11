#!/bin/sh
# An update with a notice for whoever has the app open. On the server, from the repo:
#
#   sh deploy/deploy.sh                       the default notice
#   sh deploy/deploy.sh "Back in 2 minutes"   your own text
#
# 1. builds the new image while the old relayer keeps serving: nobody notices this part
# 2. puts up the notice (status.json next to the app, nginx serves it, phones check every 20 s) and waits for them
# 3. swaps the container. The old relayer takes no new transactions and lets the ones under way land (up to 50 s)
# 4. waits until the new one answers, then takes the notice down. Phones then see the new version.json and offer
#    a reload
set -eu
cd "$(dirname "$0")/.."

WEB=/var/www/swaptoad/web
MSG=${1:-"We're updating swaptoad. Packs and trades may fail for a minute, wait a moment before starting one."}
COMPOSE="docker compose -f deploy/compose.yml"

echo "building the new image, the app keeps running"
$COMPOSE build

# the notice goes away however this ends, a stuck notice would be worse than none
trap 'rm -f "$WEB/status.json"; echo "notice taken down"' EXIT
printf '{"maintenance":"%s"}\n' "$(printf '%s' "$MSG" | sed 's/[\\"]/\\&/g')" > "$WEB/status.json.tmp"
mv "$WEB/status.json.tmp" "$WEB/status.json"
echo "notice is up, giving phones 25 s to see it"
sleep 25

echo "swapping the relayer (the old one finishes what's under way first)"
$COMPOSE up -d

printf "waiting for the new relayer"
i=0
until curl -fs -o /dev/null http://127.0.0.1:8787/shop; do
    i=$((i + 1))
    if [ "$i" -ge 90 ]; then
        echo
        echo "the new relayer didn't answer within 90 s, check: $COMPOSE logs --tail 50"
        exit 1
    fi
    printf "."
    sleep 1
done
echo " up"
