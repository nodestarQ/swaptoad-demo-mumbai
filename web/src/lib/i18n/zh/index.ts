/**
 * Simplified Chinese, English text -> Chinese, one file per part of the app so they can grow apart. Every *.ts next
 * to this one is merged in. Glossary, keep it consistent:
 *
 *   toad 青蛙 (not 蛤蟆: 蛤 is a loaded meme word in China) · toad address toad 地址 · Flies stays Flies, a token
 *   name like ETH, no 只 · card 卡牌 (卡 in short compounds) · pack 卡包 · rip open 撕开 · binder 卡册 · swap/trade 交换
 *   on offer 挂单中 · take it back 撤回 · fees Gas · badge 徽章 · invite code 邀请码 · gift link 礼物链接
 *   the 12 words 12 个助记词 · proof 证明, "one proof" 生成一次证明 · staff 工作人员 · market 市场
 *   Common 普通 · Uncommon 优秀 · Rare 稀有 · Epic 史诗 (the WoW colour tiers) · Standard 标准 · Foil 闪卡
 *   Ultra Foil 超闪 · Full Art 全图
 *
 * Voice: how Chinese crypto people talk, short and relaxed, 你 not 您, no exclamation marks the English doesn't have.
 * Token names, Gas, NFT, L2 stay Latin, with a space to the Chinese around them. Card names stay English
 */
const parts = import.meta.glob<Record<string, string>>(['./*.ts', '!./index.ts'], { eager: true, import: 'default' })

export const zh: Record<string, string> = Object.assign({}, ...Object.values(parts))
