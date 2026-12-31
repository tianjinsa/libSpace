export type Role = 'admin' | 'staff' | 'student' | 'kiosk'
export const roles: Record<Role, string> = {
  admin: '运营中心',
  staff: '后勤工作台',
  student: '学生服务',
  kiosk: '公共服务',
}
export type User = { id: string; name: string; role: Role; skills: string; duty: string; bot: number }
export const workPosts = ['图书管理', '设施维修', '环境保洁', '场馆巡检', '未设置'] as const
export const reviewDecisions = ['合理', '不合理'] as const
export const reviewKinds = ['早退', '未扫码下班'] as const
export type ReviewKind = (typeof reviewKinds)[number]
export type ReviewDecision = (typeof reviewDecisions)[number]
export const shiftStates = [
  '在岗',
  '休息',
  '打卡下班',
  '到点下班',
  '延时下班',
  '加班结束',
  '迟到',
  ...reviewKinds,
  '待审核',
  '审核合理',
  '审核不合理',
] as const
export const shiftKinds = ['全馆班次', '个人班次', '单独加班', '历史班次'] as const
export const changeKinds = ['全馆班次', '个人班次', '恢复全馆', '岗位调整'] as const
export type WorkHours = { startMinute: number; endMinute: number }
export type ClockPolicy = { lateGraceMinutes: number; earlyStartMinute: number }
export type ScheduleChange = WorkHours & {
  requirePunchScan: number | null
  lateGraceMinutes: number | null
  earlyStartMinute: number | null
  id: number
  kind: string
  userId: string | null
  actor: string
  actorName: string
  created: number
}
export type AttendancePerson = {
  staffName: string | null
  workPost: string | null
  currentPost: string | null
}
export type AttendanceChange = ScheduleChange & AttendancePerson & { previousPost: string | null }
export type AttendanceShift = Shift &
  AttendancePerson & {
    reviewKind: ReviewKind | null
    reviewReason: string | null
    reviewDecision: '待审核' | ReviewDecision | null
    reviewer: string | null
    reviewerName: string | null
    reviewedAt: number | null
    reviewNote: string | null
  }
export type AttendanceHistory = {
  total: number
  pendingReviews: number
  shifts: AttendanceShift[]
  changes: AttendanceChange[]
}
export type AttendanceQuery = {
  reviewKind?: string
  staff?: string
  from?: number
  until?: number
  page: number
  changes?: boolean
  q?: string
  post?: string
  state?: string
  kind?: string
  order?: string
}
export function shiftTimes(s: Shift, now: number) {
  const end = s.ended ?? Math.min(s.untilAt, now)
  const restMs = s.restMs + (s.resting ? Math.max(0, end - s.resting) : 0)
  const restExtra = s.restExtra + (s.resting ? Math.max(0, end - Math.max(s.resting, s.planned)) : 0)
  return {
    restMs,
    restExtra,
    workMs: Math.max(0, end - s.started - restMs),
    extraMs: Math.max(0, end - s.planned - restExtra),
  }
}
export const attendancePageSize = 20
export type Shift = {
  inScanned: number | null
  outScanned: number | null
  plannedStart: number | null
  lateGraceMinutes: number | null
  earlyStartMinute: number | null
  resumed: number
  isLate: number | null
  scheduleKind: string | null
  id: string
  userId: string
  started: number
  planned: number
  untilAt: number
  ended: number | null
  resting: number | null
  restMs: number
  restExtra: number
  reason: string
  stopped: number
}
export type StaffTotals = {
  userId: string
  late: number
  early: number
  accepted: number
  finished: number
  onTime: number
  pauses: number
  workMs: number
  extraMs: number
  shifts: number
}
export type DelayedClockOut = { shiftId: string; planned: number; expires: number }
export type Attendance = {
  totals: StaffTotals[]
  history: Shift[]
  from: number
  at: number
  delayedClockOut: DelayedClockOut | null
}
export const minute = 60_000,
  day = 1440 * minute
export const bookingStep = 15 * minute
export const bookingWindow = 7 * day
// LibSpace uses the library's calendar day even if the server or reader is in a different time zone.
export const libraryOffset = 480 * minute
export const libraryDay = (t: number) => Math.floor((t + libraryOffset) / day) * day - libraryOffset
// Both the UI and the server use the worker's own schedule, on Beijing time.
// An individual shift starting before the library cutoff always opens on time.
export function punchWindow(now: number, hours: WorkHours & ClockPolicy) {
  const today = libraryDay(now)
  const start = today + hours.startMinute * minute
  const close = today + hours.endMinute * minute
  const opens = Math.min(start, today + hours.earlyStartMinute * minute)
  return {
    start,
    close,
    opens,
    lateAfter: start + hours.lateGraceMinutes * minute,
    mode: now < opens || now >= close ? '加班' : now < start ? '提前' : '常规',
    nextOpen: now < opens ? opens : opens + day,
  } as const
}
export function bookingBounds(now: number) {
  return {
    first: Math.ceil(now / bookingStep) * bookingStep,
    last: libraryDay(now) + bookingWindow + day - bookingStep,
  }
}
export const problemKinds = [
  '供电',
  '网络',
  '照明',
  '空调',
  '卫生',
  '噪声',
  '家具',
  '多媒体',
  '电梯',
  '其他',
]
export const placementPresets = [
  {
    kind: '新书摆放',
    zones: ['F01-Z01'],
    detail: '从图书周转工作台领取新书，核对书目和展示清单，按主题摆放、朝外陈列并复核数量。',
  },
  {
    kind: '报刊摆放',
    zones: ['F02-Z05'],
    detail: '核对报纸刊名与日期，替换过期报纸，按刊名整理当日报刊并回收旧报。',
  },
  {
    kind: '期刊摆放',
    zones: ['F02-Z02', 'F02-Z05', 'F03-Z05', 'F04-Z05', 'F05-Z05'],
    detail: '核对刊名和卷期，按刊号摆放最新一期，旧刊按顺序归档，记录缺期。',
  },
]
export const transferKinds = ['上架', '补货', '取书', '迁移', '图书修复', '下架入库']
export const taskKinds = [
  '维修',
  '保洁',
  '巡检',
  '上架',
  '补货',
  '取书',
  '盘点',
  '迁移',
  '图书修复',
  '下架入库',
  ...placementPresets.map((p) => p.kind),
  '闭馆检查',
  '备品领取',
  '临时任务',
]
export const taskPageSize = (state?: string) => (state === '已完成' ? 48 : 24)
export const taskOrders = {
  latest: '完成时间从晚到早',
  earliest: '完成时间从早到晚',
  kind: '按任务类型',
  target: '按位置编号',
}
export type TaskState =
  | '待分配'
  | '待接收'
  | '待执行'
  | '执行中'
  | '已暂停'
  | '等待备品'
  | '等待协助'
  | '等待转派'
  | '已完成'
  | '已取消'
export const transitions: Partial<Record<TaskState, Record<string, TaskState>>> = {
  待接收: { 接收: '待执行', 申请转派: '等待转派' },
  待执行: { 开始: '执行中', 申请转派: '等待转派' },
  执行中: {
    暂停: '已暂停',
    完成: '已完成',
    申请备品: '等待备品',
    申请协助: '等待协助',
    申请转派: '等待转派',
  },
  已暂停: { 继续: '执行中', 申请转派: '等待转派' },
  等待协助: { 继续: '执行中', 申请转派: '等待转派' },
}
export const bookingStates = ['已预约', '已签到', '已完成', '已取消', '未到', '系统取消'] as const
export type Booking = {
  id: string
  userId: string
  target: string
  starts: number
  ends: number
  people: number
  status: (typeof bookingStates)[number]
  checked: number | null
  late: number
  reason: string
  created: number
}
export function bookingStatus(b: Pick<Booking, 'starts' | 'status'>, now = Date.now()) {
  if (b.status === '已预约' && now >= b.starts - 15 * minute) return '待签到'
  if (b.status === '已签到' && now >= b.starts) return '使用中'
  return b.status
}
export const terminalInterval = { min: 5, max: 300, default: 30 } as const
export interface Policy {
  terminalSeconds?: number
  period: number
  threshold: number
  warning: number
  banDays: number
}
export const readerLimit = 3200
export const readerPresets: Record<string, { pool: number; occupancy: number; steps: number }> = {
  普通工作日: { pool: 1400, occupancy: 0.52, steps: 4 },
  考试周: { pool: 2400, occupancy: 0.82, steps: 8 },
  高借阅需求: { pool: 1100, occupancy: 0.38, steps: 3 },
  集中维修: { pool: 850, occupancy: 0.29, steps: 3 },
}
export type Ride = {
  code: LiftCode
  slot: number
  start: number
  end: number
  /** Agreed time at the landing, independent of boarding order. */
  ready?: number
  size?: number
}
export type Visit = {
  at: number
  target: string
  kind: 'in' | 'out' | 'visit' | 'break'
  via?: string
  end?: number
  ride?: Ride
  gate?: string
}
export type Traffic = {
  running: boolean
  enabled: boolean
  at: number
  visits: Visit[]
  cursor: number
  delta?: boolean
}
const crossingTime = 1450
const passengerGap = 540
const clearance = 650
const boardTime = (size: number) => (size - 1) * passengerGap + crossingTime + clearance
export const unloadTime = 4200
export const unloadingTime = (size?: number) => (size ? 300 + boardTime(size) : unloadTime)
export function rideWindow(r: Omit<Ride, 'code'>) {
  // Keep already issued single-leg tickets valid during a rolling upgrade.
  const enter = r.size
    ? r.start - boardTime(r.size) + r.slot * passengerGap
    : r.start - 3950 + r.slot * 190
  const exit = r.size
    ? r.end + 300 + (r.size - 1 - r.slot) * passengerGap
    : r.end + 140 + (11 - r.slot) * 190
  return { enter, boarded: enter + crossingTime, exit, clear: exit + crossingTime }
}
export function liftLoad(car: Lift, now: number) {
  if (!car.trip) return car.people
  let n = 0
  for (let slot = 0; slot < car.people; slot++) {
    const w = rideWindow({ ...car.trip, size: car.trip.pickup ? car.people : undefined, slot })
    if (now >= w.enter + 730 && now < w.exit + 730) n++
  }
  return n
}
export function readerSeed(target: string) {
  let hash = 0
  for (const c of target) hash = (Math.imul(hash, 31) + c.charCodeAt(0)) >>> 0
  return hash
}
export const readerSpeed = (seed: number) => 2.42 + (seed % 9) * 0.084
export type Control = {
  mode: string
  running: boolean
  speed: number
  events: number
  seed: number
  population: number
  attempts?: number
  completed?: number
  movement?: boolean
  nextPlan?: number
  nextArrival?: number
  nextTrip?: number
}
export type Emergency = { text: string; blocked: string[] }
export const liftCodes = ['EL01', 'EL02', 'EL03'] as const
export type LiftCode = (typeof liftCodes)[number]
export type Lift = {
  floor: string
  people: number
  direction: '停靠' | '上行' | '下行'
  door: '开' | '关'
  trip?: {
    to: string
    start: number
    end: number
    pickup?: { floor: string; called: number; openAt: number }
  }
  nextAt?: number
  openingAt?: number
}
export const levelOf = (floor: string) => (floor === 'B01' ? 0 : Number(floor.slice(1)))
export const floorAt = (level: number) => (level < 0.5 ? 'B01' : 'F0' + Math.round(level))
export const liftDoorTime = 1050
export const liftSettleTime = 400
const callDelay = 600
const travelTime = (from: string, to: string) => 1700 + Math.abs(levelOf(to) - levelOf(from)) * 950

export function pickupTime(parked: string, from: string) {
  return callDelay + (parked === from ? 0 : travelTime(parked, from) + liftSettleTime)
}

/** The first arrival calls the car. Later members may join the same stop,
 * but nobody is asked to cross a closed door or board before reaching it. */
export function scheduleLift(parked: string, from: string, to: string, arrivals: number[]) {
  if (!arrivals.length || arrivals.length > 12 || from === to) throw new Error('无效的电梯班次')
  const called = Math.min(...arrivals)
  const openAt = called + pickupTime(parked, from)
  const firstEntry = Math.max(
    openAt + liftDoorTime + 320,
    ...arrivals.map((ready, slot) => ready + 320 - slot * passengerGap),
  )
  const start = firstEntry + boardTime(arrivals.length)
  const end = start + 2 * (liftDoorTime + liftSettleTime) + travelTime(from, to)
  return { pickup: { floor: from, called, openAt }, to, start, end }
}

export function liftFinish(car: Lift) {
  const { trip } = car
  if (!trip) return 0
  return (
    trip.end +
    (trip.pickup ? unloadingTime(car.people) + liftDoorTime : car.people ? unloadingTime() : 0)
  )
}

function ease(k: number) {
  const x = Math.min(1, Math.max(0, k))
  return x * x * (3 - 2 * x)
}

export type LiftPose = {
  level: number
  floor: string
  open: number
  phase: string
  moving: boolean
  toward?: string
  call?: string
}
export function liftPose(car: Lift, now: number): LiftPose {
  const { trip } = car
  const parked = levelOf(car.floor)
  if (!trip) {
    const open =
      car.door === '关'
        ? 0
        : car.openingAt === undefined
          ? 1
          : ease((now - car.openingAt) / liftDoorTime)
    const moving = car.door === '开' && open < 1
    return {
      level: parked,
      floor: car.floor,
      open,
      phase: moving ? '开门中' : open ? '开门停靠' : '待命',
      moving,
    }
  }
  const { pickup } = trip
  const start = levelOf(pickup?.floor ?? car.floor)
  if (pickup && now < trip.start) {
    const { called, openAt, floor } = pickup
    if (now < called) return { level: parked, floor: car.floor, open: 0, phase: '待命', moving: false }
    if (now < openAt) {
      const leave = called + callDelay
      const arrive = openAt - liftSettleTime
      const progress = now < leave ? 0 : ease((now - leave) / (arrive - leave))
      const level = parked + (start - parked) * progress
      const phase =
        now < leave ? '响应呼梯' : now >= arrive ? '平层停稳' : start > parked ? '上行' : '下行'
      return { level, floor: floorAt(level), open: 0, phase, moving: true, toward: floor, call: floor }
    }
    const open = ease((now - openAt) / liftDoorTime)
    return { level: start, floor, open, phase: open < 1 ? '开门中' : '正在上客', moving: true }
  }
  if (pickup && now >= trip.end) {
    const finish = liftFinish(car)
    const open = ease((finish - now) / liftDoorTime)
    const phase = now >= finish ? '待命' : open < 1 ? '关门中' : '正在下客'
    return { level: levelOf(trip.to), floor: trip.to, open, phase, moving: now < finish }
  }
  const shut = trip.start + liftDoorTime,
    unlock = trip.end - liftDoorTime
  const buffer = Math.min(liftSettleTime, (unlock - shut) / 4)
  const leave = shut + buffer,
    arrive = unlock - buffer
  // The landing interlock must use exact levels, never a rounded floor label.
  const t = ease((now - leave) / (arrive - leave))
  const level = start + (levelOf(trip.to) - start) * t
  const open =
    now < shut
      ? 1 - ease((now - trip.start) / liftDoorTime)
      : now >= unlock
        ? ease((now - unlock) / liftDoorTime)
        : 0
  const phase =
    now < trip.start
      ? '开门停靠'
      : now < shut
        ? '关门中'
        : now < leave
          ? '准备出发'
          : now < arrive
            ? levelOf(trip.to) > start
              ? '上行'
              : '下行'
            : now < unlock
              ? '平层停稳'
              : now < trip.end
                ? '开门中'
                : '开门停靠'
  return {
    level,
    floor: floorAt(level),
    open,
    phase,
    moving: now < trip.end,
    toward: now < arrive ? trip.to : undefined,
  }
}

export function landingPose(pose: ReturnType<typeof liftPose>, floor: string, disabled = false) {
  const relative = pose.level - levelOf(floor)
  const docked = !disabled && relative === 0 && pose.phase !== '上行' && pose.phase !== '下行'
  return { relative, docked, open: docked ? pose.open : 0 }
}
export type LiftStates = Record<LiftCode, Lift>
export function initialLifts(): LiftStates {
  const parked = (floor: string): Lift => ({ floor, people: 0, direction: '停靠', door: '关' })
  return { EL01: parked('F01'), EL02: parked('F03'), EL03: parked('F06') }
}
/** Sparse operator switches. A missing zone has both switches on. */
export type ZoneSwitches = { light: boolean; power: boolean }
export type Utilities = Record<string, ZoneSwitches>
export type World = {
  utilities?: Utilities
  revision: number
  emergency: Emergency | null
  policy: Policy
  simulation: Control
  lifts: LiftStates
}
export type FloorUsage = {
  floor: string
  capacity: number
  occupied: number
  reserved: number
  free: number
  blocked: number
  powered: number
}
export const slotKey = (v: Pick<Slot, 'target' | 'starts'>) => v.target + '@' + v.starts
export type Slot = {
  target: string
  starts: number
  ends: number
  checked: number | null
  people: number
}
export type Issue = {
  id: string
  target: string
  kind: string
  detail: string
  status: string
  blocking: number
  created: number
  result?: string
}
export const bookFields = {
  all: '综合检索',
  title: '书名',
  author: '作者',
  publisher: '出版社',
  category: '分类',
  isbn: 'ISBN / 版本号',
  id: '馆藏编号',
  shelf: '书架号',
  summary: '内容简介',
}
export const bookOrders = {
  relevance: '综合排序',
  loans: '借阅量从高到低',
  newest: '出版年从新到旧',
  stock: '在架量从高到低',
  title: '书名排序',
  shelf: '楼层与书架',
}
export const bookStates = {
  all: '全部馆藏',
  available: '在架可借',
  request: '可申请取书',
  unavailable: '暂不可借',
}
export type BookFilters = {
  author?: string
  publisher?: string
  titleWords?: string
  yearFrom?: number
  yearTo?: number
  match?: 'exact' | 'contains'
  field?: keyof typeof bookFields
  sort?: keyof typeof bookOrders
  state?: keyof typeof bookStates
  category?: string
  floor?: string
  group?: 'title' | 'edition'
  title?: string
  facets?: '1'
}
export type BookHit = Book & { editions: number; loanCount: number }
export type BookFacet = { category: string; floor: string; n: number }
export type BookResults = { items: BookHit[]; total: number; facets?: BookFacet[] }
export type Book = {
  id: string
  publishedYear: number | null
  simulatedYear: number
  title: string
  author: string
  category: string
  isbn: string
  publisher: string
  summary: string
  shelf: string | null
  tier: number
  span: number
  allocated: number
  total: number
  available: number
  storage: number
  incoming: number
  borrowed: number
  pending: number
  held: number
  damaged: number
}
export type Task = {
  id: string
  simulated: number
  kind: string
  target: string
  detail: string
  assignee: string | null
  status: TaskState
  created: number
  changed: number
  priority: number
  due: number
  weight: number
  planned: number
  actual: number | null
  report: string
  issueId: string | null
  bookId: string | null
  copyId: string | null
  requester: string | null
  version: number
  lastAction?: string
  bookTitle?: string
}
export type Supply = {
  id: string
  name: string
  category: string
  qty: number
  warn: number
  location: string
}
export type Claim = {
  id: string
  taskId: string
  supplyId: string
  qty: number
  returnedQty: number
  purpose: string
  status: string
  userId: string
  created: number
}
export type Notice = { id: string; body: string; created: number; recipient: string | null }
export const overviewTopics = ['map', 'lifts', 'study', 'books', 'staff', 'news', 'traffic'] as const
export type OverviewTopic = (typeof overviewTopics)[number]
export type StudyInfo = {
  stats: Pick<StudentInfo, 'banUntil'>
  bookings: Pick<Booking, 'target' | 'starts' | 'ends' | 'status'>[]
}
export type OverviewPatch = Pick<Overview, 'revision'> &
  Partial<Overview> & { removedSlots?: string[]; shelfDelta?: boolean }
export type Overview = {
  utilities?: Utilities
  traffic?: Traffic
  revision: number
  emergency: Emergency | null
  lifts: LiftStates
  closed: string[]
  faults: Pick<Issue, 'target' | 'kind' | 'blocking'>[]
  slotCursor?: number
  slots: Slot[]
  myStudy?: StudyInfo
  shelfCursor?: string
  shelves: { shelf: string; allocated: number; available: number; tiers?: number[] }[]
  jobs: { target: string; count: number; active?: number; waiting?: number }[]
  notices: Notice[]
}
export type Loan = {
  id: string
  copyId: string
  title: string
  created: number
  returned: number | null
  lostAt?: number | null
  lossStatus?: string | null
  compensation?: number | null
  fine?: number | null
  lossNote?: string | null
  lossChanged?: number | null
  due: number
  bookId: string
}
export const studentPageSize = 12
export const studentSorts = ['name', 'normal', 'late', 'missed', 'cancelled'] as const
export type StudentInfo = {
  id: string
  name: string
  banUntil: number
  missed: number
  normal: number
  late: number
  cancelled: number
  warning: number
  threshold: number
  period: number
}
export type Personal = {
  stats: StudentInfo
  loans: Loan[]
  bookings: Booking[]
  issues: Issue[]
  holds: { id: string; title: string; status: string; copyId: string }[]
}
export type ShelfAllocation = Pick<Book, 'id' | 'shelf' | 'tier' | 'span' | 'allocated'>
export const hour = 60 * minute
export const pickup = 'F01-SV002'
export const terminal = 'F01-K01'
export const formatTime = (t: number) =>
  new Date(t).toLocaleString('zh-CN', {
    timeZone: 'Asia/Shanghai',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
