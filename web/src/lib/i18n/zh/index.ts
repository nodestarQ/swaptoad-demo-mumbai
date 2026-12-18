/**
 * Simplified Chinese, English text -> Chinese, one file per part of the app so they can grow apart. Every *.ts next
 * to this one is merged in. Glossary, keep it consistent:
 *
 *   toad 蛤蟆 · flies 苍蝇 · pack 卡包 · rip open 撕开 · binder 卡册 · swap/trade 交换 · badge 徽章 · invite code 邀请码
 *   gift link 礼物链接 · toad address 蛤蟆地址 · the 12 words 12 个助记词 · proof 证明 · staff 工作人员 · market 市场
 *   Common 普通 · Uncommon 少见 · Rare 稀有 · Epic 史诗 · Standard 标准 · Foil 闪卡 · Ultra Foil 超闪 · Full Art 全图
 *
 * Voice: like the English, short and relaxed, 你 not 您, no exclamation marks the English doesn't have. Card names
 * stay English (swaptoad, Flies as a brand word on buttons may stay too where the sentence reads better)
 */
const parts = import.meta.glob<Record<string, string>>(['./*.ts', '!./index.ts'], { eager: true, import: 'default' })

export const zh: Record<string, string> = Object.assign({}, ...Object.values(parts))
