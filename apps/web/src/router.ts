import { createRouter, createWebHistory } from 'vue-router'
import {
  BookOpen,
  Map,
  Armchair,
  ScanLine,
  NotebookTabs,
  CalendarDays,
  ClipboardList,
  Warehouse,
  ScanSearch,
  ChartNoAxesCombined,
  SlidersHorizontal,
  Users,
  UserCheck,
  AlarmSmoke,
  Lightbulb,
} from 'lucide-vue-next'
import type { Role } from '../../../packages/shared'
import { roles } from '../../../packages/shared'
export const pages = {
  map: { label: '空间地图', icon: Map, load: () => import('./map/MapView.vue') },
  books: { label: '图书检索', icon: BookOpen, load: () => import('./books/Books.vue') },
  study: { label: '自习预约', icon: Armchair, load: () => import('./study/Study.vue') },
  records: { label: '个人记录', icon: NotebookTabs, load: () => import('./study/Records.vue') },
  qr: { label: '到馆签到', icon: ScanLine, load: () => import('./study/Terminal.vue') },
  tasks: { label: '后勤任务', icon: ClipboardList, load: () => import('./work/Tasks.vue') },
  supplies: { label: '备品仓库', icon: Warehouse, load: () => import('./work/Supplies.vue') },
  attendance: { label: '考勤档案', icon: CalendarDays, load: () => import('./work/ShiftRecords.vue') },
  team: { label: '人员调度', icon: Users, load: () => import('./work/Team.vue') },
  stats: { label: '运营统计', icon: ChartNoAxesCombined, load: () => import('./admin/Stats.vue') },
  trace: { label: '资产追溯', icon: ScanSearch, load: () => import('./trace/Trace.vue') },
  lighting: { label: '灯光与供电', icon: Lightbulb, load: () => import('./admin/Lighting.vue') },
  manage: { label: '运营管理', icon: SlidersHorizontal, load: () => import('./admin/Manage.vue') },
  students: { label: '预约管理', icon: UserCheck, load: () => import('./admin/Students.vue') },
  escape: { label: '疏散导览', icon: AlarmSmoke, load: () => import('./map/MapView.vue') },
}
export type Page = keyof typeof pages
export const navigation: Record<Role, Page[]> = {
  admin: [
    'map',
    'books',
    'study',
    'tasks',
    'supplies',
    'team',
    'attendance',
    'students',
    'trace',
    'lighting',
    'stats',
    'manage',
  ],
  staff: ['tasks', 'map', 'supplies', 'attendance'],
  student: ['books', 'study', 'map', 'records'],
  kiosk: ['map', 'books', 'study', 'qr'],
}
export function label(role: Role, p: Page) {
  if (role === 'admin' && p === 'books') return '馆藏管理'
  if (role !== 'student' && p === 'study') return '自习资源'
  if (role === 'staff' && p === 'tasks') return '我的任务'
  if (role === 'staff' && p === 'supplies') return '我的备品'
  return pages[p].label
}
export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/', redirect: '/student' },
    ...(Object.keys(roles) as Role[]).flatMap((role) => [
      { path: '/' + role, redirect: '/' + role + '/' + navigation[role][0] },
      ...[...navigation[role], ...(role === 'staff' ? ['books' as const] : []), 'escape' as const].map(
        (page) => ({ path: '/' + role + '/' + page, component: pages[page].load, meta: { role, page } }),
      ),
    ]),
    { path: '/:pathMatch(.*)*', redirect: '/student' },
  ],
})
