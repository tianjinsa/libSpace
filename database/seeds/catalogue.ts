import { publicShelves, floors, byId, pad, type Place } from '../../packages/spatial'
import type { Book } from '../../packages/shared'
const themes: Record<string, string[]> = {
  学习参考: ['学术写作手册', '高效阅读', '研究方法', '大学英语', '数学分析习题', '学术文献检索'],
  新书展示: ['智能时代', '城市漫步', '深海笔记', '春山纪事', '算法与人', '沿河而行'],
  中国文学: ['红楼梦', '呐喊', '诗经', '唐诗三百首', '古文观止', '边城'],
  世界文学: ['飞鸟集', '小王子', '傲慢与偏见', '海底两万里', '变形记', '悲惨世界'],
  历史: ['史记', '丝绸之路', '文明史', '中国通史', '考古学', '古代建筑史'],
  艺术: ['美学', '版画', '色彩构成', '字体设计', '摄影', '古典音乐'],
  社会科学: ['社会学', '教育学', '传播学', '心理学', '人类学', '新闻学'],
  经济学: ['微观经济学', '宏观经济学', '货币金融学', '计量经济学', '资本论', '产业经济学'],
  管理学: ['管理学', '组织行为学', '运营管理', '会计学', '供应链管理', '信息系统'],
  哲学: ['哲学史', '逻辑学', '伦理学', '理想国', '庄子', '思想实验'],
  自然科学: ['高等数学', '线性代数', '大学物理', '概率论', '离散数学', '理论力学'],
  计算机科学: ['人工智能', '数据结构', '算法导论', '操作系统', '计算机网络', '数据库系统'],
  工程技术: ['工程制图', '建筑结构', '材料力学', '自动控制', '机械设计', '电路原理'],
  生命科学: ['植物学', '动物行为学', '生态学', '海洋生物', '森林生态', '自然观察'],
}
const styles = ['导读', '通识课', '选读', '研究笔记', '专题', '学习指南', '简明读本', '拓展阅读']
const authors = [
  '林晓',
  '陆远',
  '陈明月',
  '周书言',
  '金禾',
  '程秋',
  '王一川',
  '江澜',
  '沈文清',
  '许知夏',
]
export function catalogue() {
  const books: Pick<
    Book,
    | 'id'
    | 'title'
    | 'author'
    | 'category'
    | 'isbn'
    | 'publishedYear'
    | 'simulatedYear'
    | 'publisher'
    | 'summary'
    | 'shelf'
    | 'tier'
    | 'span'
    | 'allocated'
  >[] = []
  const copies: (string | null)[][] = []
  // The first 1,896 titles retain their original shelf and copy IDs. New bays append
  // after the legacy ranges irrespective of drawing order or a change of floor plan.
  const no = (p: Place) => Number(p.id.slice(-3))
  const order = (p: Place) => floors.findIndex((f) => f.id === p.floor) * 1000 + no(p)
  const ordered = [...publicShelves].sort((a, b) => order(a) - order(b))
  const original = ordered.filter((p) => ['F01', 'F03', 'F04', 'F05'].includes(p.floor) && no(p) <= 24)
  const additional = ordered.filter(
    (p) => !original.includes(p) && no(p) < 100 && p.design !== 'reserve',
  )
  const dividerKey = (p: Place) => order(p) + (no(p) < 105 ? 30 : 0)
  const infill = ordered
    .filter((p) => no(p) >= 100 && no(p) < 200)
    .sort((a, b) => dividerKey(a) - dividerKey(b))
  const newBays = [
    ...ordered.filter((p) => no(p) >= 200 && no(p) < 300),
    ...ordered.filter((p) => no(p) >= 300),
  ]
  for (const p of [...original, null, ...additional, ...infill, ...newBays]) {
    const category =
      p && (p.design === 'reference' || p.design === 'divider')
        ? '学习参考'
        : p
          ? byId.get(p.parent)!.name
          : '内部珍藏'
    const offset = p ? (Number(p.id.slice(-3)) - 1) % 6 : 0
    for (let j = 0; j < (p && no(p) >= 200 ? 4 : 8); j++) {
      const n = books.length + 1,
        id = 'BK' + pad(n, 4)
      const title = p
        ? themes[category][offset] + (j === 0 ? '' : ' · ' + styles[j - 1])
        : '地方志珍藏 · 第' + (j + 1) + '辑'
      const tier = [1, 3, 3, 4, 4, 5, 5, 6][j],
        span = j === 0 ? 2 : 1
      const allocated = p ? (j === 0 ? 18 : 5) : 0
      books.push({
        id,
        title,
        category,
        author: authors[(n * 3 + offset) % authors.length],
        isbn: 'LS-2026-' + pad(n, 5),
        publisher: '智阅大学出版社',
        publishedYear: 2000 + ((n * 7) % 27),
        simulatedYear: 1,
        summary:
          '本馆模拟馆藏，收录' + category + '领域的主题阅读、背景资料与延伸书目。版本号 ' + id + '。',
        shelf: p?.id ?? null,
        tier,
        span,
        allocated,
      })
      const stocked = p ? (j === 0 ? 14 : 2 + (n % 4)) : 0
      // Keep each title's reserve copies together and fill the new basement runs in order.
      const internal = p && no(p) >= 200 ? 7 + (n % 26) : 1 + (n % 6)
      for (let k = 0; k < stocked + 4; k++)
        copies.push([
          id + '-' + pad(k + 1, 3),
          id,
          k < stocked ? '公开在架' : '内部在库',
          k < stocked ? p!.id : 'B01-BK' + pad(internal, 3),
        ])
    }
  }
  return { books, copies, expansionStart: (original.length + 1) * 8 }
}
