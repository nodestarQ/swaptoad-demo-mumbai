# Running swaptoad on Sepolia

One VPS runs everything. nginx serves the web build and handles https, the relayer (a Docker container) pays the gas, runs the pack shop and proxies chain reads. Phones only ever talk to swaptoad.xyz.

```
phone ── https ──> nginx ─┬─ /            web build (static, /var/www/swaptoad/web)
                          ├─ /relay/*  ─> relayer container :8787 ── RPC_URL (your provider)
                          └─ /rpc      ─> relayer container :8787 ──┘
```

The container brings its own Node and pnpm and builds the web app. On first start it copies the build into `/var/www/swaptoad/web` for nginx. The host only needs Docker, nginx and certbot.

## What you need

- A Sepolia RPC endpoint with a key. Alchemy's free tier works (set `LOG_CHUNK=10`). The key stays on the server.
- Two fresh private keys, each used for nothing else:
  - **deployer**: deploys the contracts and stocks the shop. Owns the gacha afterwards.
  - **relayer**: pays every member's gas during the event.
- Sepolia ETH on both. See [How much ETH](#how-much-eth).
- A VPS (2 cores is plenty) with swaptoad.xyz pointing at it.
- Node 24 or newer and pnpm on your laptop (for the deploy). The server only needs Docker (with the compose plugin), nginx and certbot.

## 1. Deploy (on your laptop)

Fill in `secrets/sepolia.env` (RPC URL, deployer key, cutoff). The folder is gitignored and only readable by you. `pnpm deploy:sepolia` loads it by itself, in any shell (bash, zsh, fish):

```sh
pnpm install
pnpm deploy:sepolia
```

The deploy stops if the RPC URL isn't Sepolia: an `eth-mainnet` URL would spend real ETH.

This takes about 15 minutes: 37 transactions for the contracts and cards, then 27 to stock the shop, each waiting for its ~12 s block.

It checks that Sepolia already has what Warptoad needs (Poseidon2, the CREATE2 factory, the SkinnyIMT library) and stops if not. It deploys nothing of those.

**Staff wallet.** Without `ADMIN_ADDRESS` the deploy makes a fresh one and prints its 12 words once:

```
ADMIN MNEMONIC, write it down now, it's nowhere else:
  word word word ...
```

Staff log in with these words on the app's start screen ("staff access"). To use an existing wallet instead, set `ADMIN_ADDRESS=0x...` before deploying.

**Two files come out of it:**

| file | what | where it goes |
| --- | --- | --- |
| `sdk/src/deployments/sepolia.json` | contract addresses, public | commit it, the web build and the relayer read it |
| `relayer/.shop/11155111-0x....json` | **the shop key**: owns every unsold card | copy it to the server, keep a backup, never commit it |

Whoever has the shop file can cancel all unsold listings and take the cards.

## 2. Server

```sh
# as root, once: Docker, nginx and certbot are there
mkdir -p /var/www/swaptoad/app /var/www/swaptoad/web /var/www/swaptoad/shop /etc/swaptoad
chmod 700 /var/www/swaptoad/shop
```

From your laptop, the repo without `node_modules` and without your secrets, and the shop file separately:

```sh
rsync -a --exclude node_modules --exclude secrets --exclude relayer/.shop ./ root@SERVER:/var/www/swaptoad/app/
scp relayer/.shop/11155111-*.json root@SERVER:/var/www/swaptoad/shop/
```

Back on the server:

```sh
chmod 600 /var/www/swaptoad/shop/*.json

# relayer settings: RPC_URL (the eth-sepolia URL) and RELAYER_KEY
cp /var/www/swaptoad/app/deploy/relayer.env.example /etc/swaptoad/relayer.env
nano /etc/swaptoad/relayer.env
chmod 600 /etc/swaptoad/relayer.env

# build and start the relayer, it also drops the web build into /var/www/swaptoad/web
cd /var/www/swaptoad/app
docker compose -f deploy/compose.yml up -d --build
docker compose -f deploy/compose.yml logs -f      # "shop 1060 free, 0 reserved, 0 sold"

# nginx, then https from Let's Encrypt (DNS must point at the server by now)
cp deploy/nginx.conf /etc/nginx/sites-available/swaptoad.xyz
ln -s /etc/nginx/sites-available/swaptoad.xyz /etc/nginx/sites-enabled/
nginx -t && systemctl reload nginx
certbot --nginx -d swaptoad.xyz -d www.swaptoad.xyz
```

Check `https://swaptoad.xyz/relay/health`. It shows the relayer's address, its balance and chain 11155111.

**Updates later:** rsync the repo again, then on the server `sh deploy/deploy.sh` (or `sh deploy/deploy.sh "your own notice"`). It builds the new image while the old relayer keeps serving, then puts a notice up in everyone's app ("We're updating swaptoad…"), swaps the relayer and takes the notice down again once the new one answers. The old relayer takes no new transactions after the stop signal and lets the ones under way land (up to 50 s, `stop_grace_period: 60s` in compose.yml). Afterwards phones see the new `version.json` and offer a reload. The shop file and the log index stay in `/var/www/swaptoad/shop`.

The notice is just a file: `/var/www/swaptoad/web/status.json` with `{"maintenance":"text"}`. You can put one up by hand for anything else and delete it when you're done, phones check every 20 s.

**Without Docker** there's `deploy/swaptoad-relayer.service` (systemd, needs Node 24 and pnpm on the host) and `deploy/Caddyfile` instead of nginx.

## 3. Before the doors open

- Log in as staff on a phone, make a few invite codes, join with one on a second phone, open a pack, try a trade.
- Watch the relayer balance on the staff page ("left in the sponsor wallet").

## How much ETH

| what | local hardhat | Sepolia, measured 2026-11-01 |
| --- | --- | --- |
| deploy + 1060 cards | 47.5M | |
| stocking the shop | 346M (~326k per card) | 917M (~865k per card) |
| a gacha call (join, claim Flies, survey) | ~260k, join up to 470k | not measured yet |
| a private transaction (pack, trade, lock, gift, the shop's refund) | ~1.4M | not measured yet, likely ~2.5x like stocking |

Stocking cost about 2.6 times more gas on Sepolia than locally. Assume the same for everything else until it's measured: a member who joins, opens three packs, trades twice and answers the survey then costs around 30M gas, 100 people about 3B gas.

What that costs depends on Sepolia's gas price on the day, which swings a lot. At 0.001 gwei it's ~0.003 ETH for 100 people. At 1 gwei ~3 ETH, at 10 gwei ten times that. Check the price shortly before the event and watch the relayer balance on the staff page.

## Limits to know

- A stock batch of 40 cards used ~35M gas per transaction on Sepolia and went through. Keep `STOCK_BATCH` around 40.
- Alchemy's free tier allows `eth_getLogs` over 10 blocks only. The relayer copes: it follows the chain once, `LOG_CHUNK` blocks per call (about one call per 12 s block), keeps our contracts' logs in `relayer/.shop/logs-*.json` and answers the staff pages from there. Phones never ask for logs, wallets read the tree from contract storage. Set `LOG_CHUNK=10` on the free tier.
- `UPSTREAM_RPS` caps the calls per second the relayer sends to `RPC_URL`, phones' reads included. Alchemy's free tier started answering 429 at around 10 per second, so it's 8.
- `RPC_FALLBACKS` lists more providers. The phones' reads go to whichever provider has the shortest line, the relayer's own calls stay on `RPC_URL`. A provider that says 429, fails or doesn't answer sits out 20 s, a fallback also for any 4xx. Each fallback is paced at `FALLBACK_RPS`. A sent transaction is never sent again after a 5xx or a dropped connection, it may have gone through. publicnode in the example comes from a third-party list. drpc.org is out: its keyless plan answers every Sepolia call with 400 "chain is not available on free plan" (tested 2026-11-05). Try each one from the server before you add it, with a batch, since phones send batches:

  ```sh
  curl -s -X POST https://ethereum-sepolia-rpc.publicnode.com -H 'content-type: application/json' \
    -d '[{"jsonrpc":"2.0","id":1,"method":"eth_chainId","params":[]},{"jsonrpc":"2.0","id":2,"method":"eth_blockNumber","params":[]}]'
  # wants two entries with "result", the first "0xaa36a7"
  ```
- The relayer has one clock, the feed's head loop (`relayer/src/feed.ts`). Per tick it asks for the newest block (number and time in one call), and per new block it makes one `eth_getLogs` over our contracts. That one call also keeps the log index current and tells the shop when to look for sales. The tree is only read again when Warptoad logged something. A tick every `HEAD_MS` (12 s) while a phone asked the feed in the last 2 minutes, every `IDLE_MS` (60 s) otherwise. Measured on a local chain with a block every 2 s and the timings scaled to match: idle 2 calls per tick, watched 2 calls per block, nothing else. For Sepolia that's about 2,900 calls a day idle and 14,400 a day if phones watch all day (Infura: about 0.5M and 2.4M credits of its 3M daily, at 80 per block read and 255 per `eth_getLogs`, https://docs.metamask.io/services/get-started/pricing/credit-cost/, 2026-11-09; the 80 for `eth_getBlockByNumber` is assumed, the table checked lists it for `eth_blockNumber` and `eth_call`). Before this the relayer polled the head every 2 s, the index every 6 s and the shop every 3 s, over 13M Infura credits a day with nobody using the app. Trades, packs and receipts come on top, per use.
- Phones read the chain through the relayer's feed (`GET /relay/feed`, see `relayer/src/feed.ts`). The relayer reads once per block, for everyone: the tree with the tree library (checked against the onchain root), spent nullifiers and memberships from the log index, and stocked, memberCount, cutoff. A phone only fetches what's new since its last poll and checks its own notes itself. So the RPC load stays at about 1–2 calls per second however many phones are open (estimated for Sepolia, unmeasured there; a load test with 2,000 simulated phones: 2.2 calls per second on a chain with a block every 3 s). After a restart the feed waits for the log index to catch up, phones read the chain directly until then. Any feed failure, or a tree that doesn't match its root, does the same for 30 s. Still read directly: receipts of a phone's own txs, the forwarder nonce before a signature, prices and the join date once, invite code checks.
- The staff pool page reads from the relayer's log index (the cards' Transfer logs), no chain calls. After the first update with this the index reads the chain again from the deploy block once, the page says so until it's done.
- Rate limits per IP: 20 transactions and 10 pack requests per minute, 1200 chain reads. Plenty for a person, not for a script.
- A restart of the relayer is fine: reservations and sales live in the shop file.
