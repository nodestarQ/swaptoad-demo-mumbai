export type Rarity = 'common' | 'uncommon' | 'rare' | 'epic'
export type Variant = 'standard' | 'foil' | 'ultra' | 'fullart'

/** one of the 32 designs, from assets/Cardos.xlsx. Art lives in web/public/cards/<no>.webp */
export type Design = {
  id: number
  name: string
  subtitle: string
  rarity: Rarity
}

/** what a token id is: a design in one variant, and which copy of that variant */
export type CardDef = Design & {
  tokenId: number
  variant: Variant
  /** 1-based copy number within design + variant */
  serial: number
  /** how many copies of this design + variant exist */
  of: number
}

export const RARITY: Record<Rarity, { label: string; color: string; order: number }> = {
  common: { label: 'Common', color: '#8E9AA8', order: 0 },
  uncommon: { label: 'Uncommon', color: '#37B26B', order: 1 },
  rare: { label: 'Rare', color: '#3E8EF7', order: 2 },
  epic: { label: 'Epic', color: '#9A5CF5', order: 3 },
}

/** copies per design, columns Standard / Foil / Ultra Foil / Sketch of the sheet. Sketch is the full art. */
export const VARIANT: Record<Variant, { label: string; copies: Record<Rarity, number> }> = {
  standard: { label: 'Standard', copies: { common: 36, uncommon: 18, rare: 8, epic: 3 } },
  foil: { label: 'Foil', copies: { common: 8, uncommon: 6, rare: 3, epic: 2 } },
  ultra: { label: 'Ultra Foil', copies: { common: 2, uncommon: 2, rare: 1, epic: 1 } },
  fullart: { label: 'Full Art', copies: { common: 1, uncommon: 1, rare: 1, epic: 1 } },
}

const d = (id: number, name: string, rarity: Rarity, subtitle: string): Design => ({ id, name, rarity, subtitle })

export const DESIGNS: Design[] = [
  d(1, 'Anon in the Walls', 'common', "there's someone else in the drywall now"),
  d(2, 'Tinfoil Tadpole', 'common', 'the hat stays on when i sleep'),
  d(3, 'KYC Enjoyer', 'common', 'i look so cute on my passport'),
  d(4, 'Got nothing to hide', 'common', "they can watch. i'm literally doing nothing"),
  d(5, 'Burner Wallet', 'common', 'i was someone else 3 wallets ago'),
  d(6, 'Code is Law', 'common', 'your honor it was deployed like that'),
  d(7, 'Definitely Not a Honeypot', 'common', 'they said i can leave whenever i want'),
  d(8, 'Wrong Chain Again', 'common', "i'm on the wrong internet"),
  d(9, 'Incognito Expert', 'common', "i'm under the hat"),
  d(10, 'Cold Storage', 'common', 'I think they meant something else with cold storage.'),
  d(11, 'Read the Terms', 'common', 'i gave them permission to become me'),
  d(12, 'Paper Trail', 'common', 'everybody knows about the toilet now'),
  d(13, 'Untraceable', 'common', "they don't know i'm a frog"),
  d(14, 'Onionpilled', 'common', 'the onion understands me'),
  d(15, 'Immutable L', 'common', 'everyone can see that forever'),
  d(16, 'Cookie Jar', 'common', "they're not tracking me we're friends"),

  d(17, 'Compliant Toad', 'uncommon', "i'm a government approved little guy"),
  d(18, 'I Am Real', 'uncommon', 'i am posting of my own free will'),
  d(19, 'Caught in 4K', 'uncommon', 'can u not'),
  d(20, 'Trusted Setup Ritual', 'uncommon', 'nobody remembers who brought the laptop'),
  d(21, 'Wallet Inspector', 'uncommon', 'can i see ur wallet for a second'),
  d(22, 'The Pattern Recognizer', 'uncommon', 'i have all the screenshots'),
  d(23, 'Data Harvest Season', 'uncommon', 'the harvest is mostly birthdays this year'),
  d(24, 'Touch Grass', 'uncommon', 'why is it wet'),

  d(25, 'Glowie Toad', 'rare', "that's so interesting. where do you live btw"),
  d(26, 'Eye of The Storm', 'rare', 'they sanctioned the weather'),
  d(27, 'GigaRoot Merkle Tree', 'rare', 'the tree knows something'),
  d(28, 'The Anonymity Set', 'rare', 'which one?'),
  d(29, 'The Data Broker', 'rare', 'your childhood was on sale'),
  d(30, 'NOBODY', 'rare', '404'),

  d(31, 'GigaToad', 'epic', 'Is this warptoad?'),
  d(32, 'The all seeing Eye', 'epic', 'staring into the muddy pond might cause you pink eye.'),
]

/**
 * Token ids 1..SUPPLY, in sheet order: design 1 standard copies, then its foils, ultra foils, full art, then design 2.
 * The gacha pulls uniformly from the pool, so the odds follow the copy counts.
 */
export const CATALOGUE: CardDef[] = DESIGNS.flatMap((des) =>
  (Object.keys(VARIANT) as Variant[]).flatMap((variant) => {
    const of = VARIANT[variant].copies[des.rarity]
    return Array.from({ length: of }, (_, i) => ({ ...des, variant, serial: i + 1, of, tokenId: 0 }))
  }),
).map((c, i) => ({ ...c, tokenId: i + 1 }))

/** 1060. contracts/scripts/deploy.ts mints this many */
export const SUPPLY = CATALOGUE.length

/** token ids past the catalogue (an older deployment with more tokens) wrap around */
export const cardOf = (tokenId: number): CardDef => CATALOGUE[(((tokenId - 1) % SUPPLY) + SUPPLY) % SUPPLY]

export const artOf = (design: number, small = false) =>
  `${import.meta.env.BASE_URL}cards/${small ? 'sm/' : ''}${String(design).padStart(3, '0')}.webp`

export const isShiny = (c: CardDef) => c.variant !== 'standard'
