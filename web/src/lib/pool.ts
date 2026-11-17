// the catalogue lives in the sdk, the relayer needs it for the badges
import type { CardDef } from '@swaptoad/sdk'
export { CATALOGUE, DESIGNS, RARITY, SUPPLY, VARIANT, cardOf } from '@swaptoad/sdk'
export type { CardDef, Design, Rarity, Variant } from '@swaptoad/sdk'

export const artOf = (design: number, small = false) =>
  `${import.meta.env.BASE_URL}cards/${small ? 'sm/' : ''}${String(design).padStart(3, '0')}.webp`

export const isShiny = (c: CardDef) => c.variant !== 'standard'
