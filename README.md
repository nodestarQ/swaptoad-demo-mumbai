# swaptoad demo (mumbai)

Private ERC721 swaps for an event. People get in with an invite code, pull random cards from a gacha, trade them face to face by scanning QR codes, and after the event withdraw the real NFTs to a fresh address. Nobody outside a trade can tell who holds what. Gas is sponsored throughout.

Same chain only: local hardhat, or Sepolia (see deploy/README.md).

## Run it

Four terminals, from this folder:

```sh
pnpm install
pnpm chain          # hardhat node on :8545, keep it running
pnpm deploy:local   # fresh contracts, then stocks the shop with all 1060 cards (~30 s), writes sdk/src/deployments/local.json
pnpm relayer        # sponsors gas and runs the pack shop on :8787
pnpm web            # http://localhost:5180
```

Every `pnpm chain` restart is a fresh chain, so run `pnpm deploy:local` again. Phones keep one wallet per deployment, a redeploy starts everyone fresh.

### Playing alone on one laptop

Open the dev tab on the right edge of the app, then "join with a staff code". For a second player, use a private window. It gets its own wallet. Copy links between the windows instead of scanning.

Staff: "staff access" on the gate, then "local dev admin". The deploy script prints that admin's seed phrase too.

### On phones

```sh
pnpm web:phone      # https://<your-lan-ip>:5180
```

Phones only allow the camera on https, so this serves a self-signed certificate. Accept the warning once per phone. The chain and the relayer are proxied through the same origin, the phone needs nothing else. Laptop and phones must be on the same network.

### On Sepolia

`pnpm deploy:sepolia`, then a VPS with Caddy and the relayer as a service. Everything step by step, with costs: [deploy/README.md](deploy/README.md).

### Tests

```sh
pnpm test           # contracts: upstream warptoad suite + gacha, Flies and vault rules (60 tests)
pnpm test:e2e       # whole flow with real proofs against the running chain (needs chain + deploy:local)
pnpm check          # typecheck sdk and web
```

## What's in here

| folder | what |
| --- | --- |
| `contracts/` | warptoad-v1 vendored at `0c0af01` (see `VENDORED_FROM`), plus `contracts/swaptoad/` |
| `contracts/circuits/` | the upstream Noir circuit, untouched |
| `sdk/` | browser and node wallet: keys, notes, tx builders, prover, QR codecs |
| `relayer/` | small HTTP server that pays gas |
| `web/` | the Svelte app, grown out of `../mockup` |

New contracts:

- `SwaptoadCards`: the ERC721. Metadata lives in the app for now: `web/src/lib/pool.ts` maps token ids 1..1060 onto the 32 designs and their variants (standard, foil, ultra foil, full art), with the copy counts from `assets/Cardos.xlsx`.
- `ERC721VaultFactory`: the "wrapper" Warptoad needs for NFTs. It implements `IWrapperFactory`. Shielding locks the real token in the vault, unshielding hands the real token out. Each token id is its own asset with amount 1. Unshielding is blocked until the cutoff.
- `SwaptoadGacha`: invites, tiers and Flies. Joining shields 30 Flies into the member's blinded note, every person who joins on your code owes you 7.5 more (`claimFlies`). `stock` shields the cards straight into the shop's swaptoad locks at deploy time.
- `Flies`: the event currency, a plain ERC20 (FLY, 18 decimals). Only the gacha and the Flies vault mint and burn.
- `FliesVault`: the wrapper for Flies, like the ERC721 vault. Shielding burns, unshielding mints. Unshielding waits for the cutoff too.
- `SwaptoadForwarder`: OpenZeppelin ERC2771 forwarder, so members sign and the relayer pays.

## How it works

**Wallet.** A BIP39 seed generated on the phone, stored in localStorage, exportable from the Me screen. It derives the EOA (signs invites and gacha calls), the eddsa spending key, per-lock owner keys, nonces and invite codes. Everything is derived, so codes and nonces never collide after a reinstall.

**Invites.** A code is an EIP-712 signature over 32 random bytes. Signed by an admin it gives tier1, signed by a member with invites left it gives tier2. Codes are made offline, the chain only sees one when it gets redeemed. Rules follow `idea.md`:

| | invites | after survey | Flies |
| --- | --- | --- | --- |
| tier1 | 2 | +2 | 30 on joining, +7.5 per person who joined on your codes |
| tier2 | 0 | +2 | same |

**Packs.** A pack costs 30 Flies and the shop sends 15 back, so two signups pay for one more pack. Every card sits in Warptoad as a swaptoad lock of the shop's, asking 30 Flies. Buying is a normal fill (one proof), so nobody onchain sees who bought which card. The shop (`relayer/src/shop.ts`) hands each member one random listing at a time, the same one until it's bought or 15 minutes passed, and sends the refund from the sale's own payment note. A fill pays from a single note, so the wallet merges up to 4 Flies notes first when it has to.

**Trading.** The circuit's swaptoad component fills one locked note against one paying note, so a trade is one card for one card, atomic:

1. The taker shows their binder QR (handle and token ids, nothing secret).
2. The maker picks a card to give and one to get. Their phone locks the card (one proof) and signs an order. The QR carries the order and the lock's preimage, about 380 characters.
3. The taker scans and fills it (one proof). Both cards move in the same tx.
4. The maker's phone notices the lock's nullifier got spent and adds the new card.

A lock stays open for other offers until it's filled or taken back. Each lock gets a fresh owner key, because the order shows that key to the taker.

**Withdrawal.** After the cutoff, each card leaves as the real ERC721 to an address the user picks. The app can generate a fresh one and shows its seed phrase. A locked card withdraws through the swaptoad cancel branch in a single proof.

**Proving.** bb.js in the browser, about 55k gates. Proofs took about 0.4 s in node on this laptop and 3 to 5 s in headless Chromium (5 s for the first, which includes loading bb.js). Phones: not measured yet. Me and the dev panel show the last proof's time.

## Known limits, on purpose for v1

- Joins link inviter and invitee addresses, and `Shielded` events show how many Flies an address got (the same for everyone). Buying a pack shows nothing.
- The shop picks listings off-chain and holds the key that owns every unsold card: whoever has `relayer/.shop/*.json` can cancel the locks and take them. Members trust it to pick at random.
- The offer names the card before the member pays, so a modified app can see what it gets. The one-listing-per-member rule makes asking for another cost 15 minutes.
- Roots are the latest root, not a time grid. Timestamps do use a 5 minute grid (`WALLET_SDK_MINDFULLNESS.md`).
- Messages are opaque bytes in the upstream blob's size. The app never reads them: claims are found through the `Shielded` event, and both sides of a swap build their own notes.
- Restoring from the seed brings back membership and invites. Cards need a scan of the tree for derived candidates, which isn't built yet.
- One cutoff does two things: sign-ups stop and withdrawals open.
- Survey answers go onchain in the `SurveyCompleted` event, tied to the member's event wallet: anyone can read them. Fine for throwaway demo wallets. Questions and encoding live in `sdk/src/survey.ts`, staff see the results and export CSV/JSON under Admin → Survey.
- The trading board from the mockup is gone for now, in-person trading first.
