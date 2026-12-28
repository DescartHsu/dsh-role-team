import { habitKinds, type HabitKind, type StudyRecord, type StudySignal } from '../../shared/study.js'
import { digest } from '../role-store/markdown.js'

// The only terms that can leave this classifier come from a closed vocabulary or
// the role's own previous public queries. Never store or forward a user substring.
const categories: Record<HabitKind, [string, string, RegExp]> = {
  selection: ['产品选型与替代', 'Product selection and alternatives', /选型|推荐型号|替代|怎么选|如何选|选哪|适合哪|alternatives?|which model|selecting|selection/iu],
  comparison: ['对比与差异', 'Comparisons', /对比|比较|区别|差异|优缺点|compar(?:e|ison)|difference|\bvs\b/iu],
  specs: ['技术参数与规格', 'Technical specifications', /规格|参数|尺寸|厚度|直径|公差|耐温|拉力|datasheet|specifications?|\bspecs\b|dimensions?/iu],
  maintenance: ['保养与维修', 'Maintenance and repair', /保养|维修|维护|寿命|maintenance|repair|service life/iu],
  troubleshooting: ['故障诊断', 'Troubleshooting', /故障|报错|出错|异常|排查|跑偏|断裂|打滑|失效|troubleshoot|diagnos|failure|\berror\b/iu],
  installation: ['安装与调试', 'Installation and setup', /安装|调试|张紧|部署|install|deployment|commissioning/iu],
  joining: ['接头与连接工艺', 'Joint and splicing methods', /接头|接驳|拼接|热接|冷接|硫化|热压|splic(?:e|ing)|joining/iu],
  compliance: ['标准与认证', 'Standards and certification', /标准|认证|合规|法规|规范|证书|compliance|certifi|standards?|\biso\b/iu],
  food: ['食品接触与卫生', 'Food contact and hygiene', /食品|卫生级|食品级|食品安全|food[- ]?(?:grade|contact|safe)|hygien|\bfda\b/iu],
  material: ['材料与耐受性', 'Materials and resistance', /材质|材料|耐磨|耐油|耐酸|耐碱|耐腐蚀|material|resistance/iu],
  safety: ['安全与风险', 'Safety and risks', /安全|风险|防护|危险|safety|hazard|\brisks?\b/iu],
  cost: ['成本与价格', 'Costs and pricing', /报价|成本|价格|多少钱|预算|price|pricing|costs?|budget/iu],
  supply: ['采购与交付', 'Procurement and delivery', /采购|供应商|交期|库存|交货|供货|supplier|procurement|lead time/iu],
  updates: ['新品与版本更新', 'Product and version updates', /新品|新款|最新|更新|升级|版本|release notes|latest|upgrade|updates?/iu],
  examples: ['应用案例', 'Application examples', /案例|实例|示例|应用场景|实操|example|case stud|use case/iu],
  calculation: ['工程计算', 'Engineering calculations', /计算|公式|换算|推导|calculat|formula|conversion/iu],
  testing: ['测试与验证', 'Testing and validation', /测试|检验|验收|试验|检测|validation|testing|inspection/iu],
  automation: ['自动化与集成', 'Automation and integration', /自动化|集成|脚本|插件|接口|automation|integration|\bapi\b|plugin|scripting/iu],
  configuration: ['配置与兼容性', 'Configuration and compatibility', /设置|配置|兼容|适配|configur|compatib|settings/iu],
  evidence: ['原厂资料与出处', 'Primary sources and manuals', /手册|原厂|出处|来源|原文|官方资料|官网|文献|manuals?|primary source|documentation/iu],
  design: ['设计与结构', 'Design and structure', /设计|结构|布局|架构|design|architecture|layout/iu],
  cleaning: ['清洁与消毒', 'Cleaning and sanitation', /清洗|清洁|消毒|清洁剂|cleaning|sanitation/iu],
  translation: ['术语与翻译', 'Terminology and translation', /翻译|术语|双语|中英文|translat|terminology/iu],
  performance: ['性能与优化', 'Performance and optimization', /性能|优化|效率|速度|功耗|performance|optim[iz]|efficiency/iu],
}
const day = 86_400_000
const segmenter = new Intl.Segmenter('zh', { granularity: 'word' })
function terms(text: string) {
  return new Set([...segmenter.segment(text.toLowerCase())].flatMap(s =>
    s.isWordLike && s.segment.length >= 2 && !/^\d+$|^(the|and|for|how|with|官方|资料|产品|技术|指南)$/i.test(s.segment)
      ? [s.segment] : []))
}

export function classify(text: string, topics: string[], at = Date.now()): StudySignal {
  const question = text.slice(0, 2000).split(/[。！？；\n]/)
    .filter(s => !/不要再|不想研究|不感兴趣|别再|无需关注|stop (?:researching|studying)|not interested/i.test(s)).join(' ')
  const kinds = habitKinds.options.filter(k => categories[k][2].test(question)).slice(0, 4)
  const words = terms(question)
  const sets = topics.map(terms)
  const matches = sets.map((set, i) => {
    const hits = [...set].filter(w => words.has(w))
    const unique = hits.filter(w => !sets.some((s, j) => i !== j && s.has(w)))
    return { topic: topics[i], score: hits.length + unique.length }
  }).filter(m => m.score >= 2).sort((a, b) => b.score - a.score).slice(0, 2).map(m => digest(m.topic))
  return { at, kinds, matches }
}

export function recentSignals(row: StudyRecord, now = Date.now()) {
  return (row.signals ?? []).filter(s => now - s.at < 30 * day)
}

export function interests(row: StudyRecord, now = Date.now()) {
  const scores = new Map<string, { count: number; weight: number; zh: string; en: string }>()
  const topics = new Map(row.topics.map(t => [digest(t), t]))
  const add = (zh: string, en: string, weight: number) => {
    const current = scores.get(en) ?? { count: 0, weight: 0, zh, en }
    current.count++
    current.weight += weight
    scores.set(en, current)
  }
  recentSignals(row, now).reverse().forEach((s, i) => {
    const weight = 2 ** (-i / 5 - (now - s.at) / (7 * day))
    for (const kind of s.kinds) add(categories[kind][0], categories[kind][1], weight)
    for (const id of s.matches) {
      const topic = topics.get(id)
      if (topic && !s.kinds.some(k => categories[k][1] === topic)) add(topic, topic, weight)
    }
  })
  return [...scores.values()].filter(s => s.count >= 2 && s.weight >= 0.45)
    .sort((a, b) => b.weight - a.weight).slice(0, 3).map(({ zh, en }) => ({ zh, en }))
}
