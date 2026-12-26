import type { CatalogItem } from './types.ts'

// Keep the base and its independently placeable head unambiguous, including offline.
const names: Record<string, string> = {
  BlockArmorBlock: '轻型装甲方块', HeavyBlockArmorBlock: '重型装甲方块',
  Stator: '转子基座', Rotor: '转子头', AdvancedStator: '高级转子基座', AdvancedRotor: '高级转子头',
  Hinge: '铰链基座', HingeHead: '铰链头', PistonBase: '活塞基座', PistonTop: '活塞头',
}
const synonyms: Array<[RegExp,string]> = [
  [/Stator/i,'转子 马达 转轴 基座 底座 rotor motor zhuanzi'],
  [/Rotor/i,'转子 转子头 转子顶部件 马达头 rotor head zhuanzi'],
  [/Hinge/i,'铰链 合页 hinge jiaolian'], [/Piston/i,'活塞 伸缩杆 piston huosai'],
  [/Advanced/i,'高级 进阶'], [/Armor/i,'装甲 装甲块 armour zhuangjia'],
  [/Heavy.*Armor|Armor.*Heavy/i,'重甲 重装甲 重型装甲 heavy armor'],
  [/Slope/i,'斜面 斜坡'], [/Corner/i,'角块 拐角'], [/Panel/i,'面板'],
  [/Conveyor/i,'传送 输送 传输 管道'], [/Connector/i,'连接器 对接'],
  [/Thr(?:ust|uster)/i,'推进器 引擎 thruster'], [/Atmospheric/i,'大气'],
  [/Hydrogen/i,'氢气'], [/Oxygen/i,'氧气'], [/Battery/i,'电池 蓄电池'],
  [/Reactor/i,'反应堆 核电'], [/Solar/i,'太阳能'], [/WindTurbine/i,'风力发电'],
  [/Container/i,'货柜 货箱 储物 仓库 cargo container'], [/Cockpit/i,'驾驶舱 座舱'],
  [/Gyro/i,'陀螺仪 gyroscope'], [/LandingGear/i,'起落架'], [/Wheel|Suspension/i,'车轮 轮胎'],
  [/Assembler/i,'组装机 装配机'], [/Refinery/i,'精炼厂 炼化厂'], [/Light/i,'灯 照明'],
  [/Door/i,'门'], [/Window/i,'窗 玻璃'], [/MergeBlock/i,'合并块 融合块'],
]

export function blockLabel(item: CatalogItem): string {
  const key = item.subtype.replace(/^(Large|Small|Medium)/,'')
  return (Object.hasOwn(names,key) && names[key]) || item.label || item.subtype || item.type
}

const normalize = (s:string) => s.normalize('NFKC').toLowerCase().replace(/[\s_.\-/]+/g,'')
const index = new WeakMap<CatalogItem,string[]>()
function fields(item:CatalogItem) {
  const cached = index.get(item)
  if (cached) return cached
  const aliases = synonyms.filter(([pattern]) => pattern.test(item.subtype)).map(([,words]) => words)
  if (/Armor/i.test(item.subtype) && !/Heavy/i.test(item.subtype)) aliases.push('轻甲 轻装甲 轻型装甲 light armor')
  const fields = [
    blockLabel(item), item.subtype, item.label, item.type, item.size,
    item.size === 'Large' ? '大网格' : '小网格', item.size === 'Large' ? '大型' : '小型',
    ...(item.dimensions ? [item.dimensions.join('x'),item.dimensions.join('×')] : []),
    ...aliases.join(' ').split(' '),
  ].map(normalize)
  index.set(item,fields)
  return fields
}

export function searchBlocks(items: CatalogItem[],query:string): CatalogItem[] {
  const terms = query.normalize('NFKC').split(/\s+/).map(normalize).filter(Boolean)
  if (!terms.length) return items
  const matches: Array<{item:CatalogItem;score:number}> = []
  for (const item of items) {
    const values = fields(item)
    let score = 0
    for (const term of terms) {
      let best = Infinity
      for (const [i,value] of values.entries()) {
        const at = value.indexOf(term)
        if (at < 0) continue
        const fieldPenalty = i < 3 ? 0 : 2
        best = Math.min(best,fieldPenalty + (value === term ? 0 : at === 0 ? 1 : 3))
      }
      if (!Number.isFinite(best)) { score = Infinity; break }
      score += best + (/^(转子|铰链|活塞|rotor|hinge|piston)$/.test(term) && /(?:Rotor|HingeHead|PistonTop)(?:Small)?$/.test(item.subtype) ? 1 : 0)
    }
    if (Number.isFinite(score)) matches.push({item,score})
  }
  return matches.sort((a,b) => a.score-b.score || a.item.subtype.length-b.item.subtype.length).map(m => m.item)
}

