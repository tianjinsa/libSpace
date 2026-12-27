<script setup lang="ts">
import { ref, watch, onMounted, onBeforeUnmount, computed } from 'vue'
import { useRoute } from 'vue-router'
import {
  Bell,
  Settings,
  LogOut,
  Menu,
  ShieldAlert,
  ArrowRight,
  ChevronRight,
  Building2,
  PanelLeftClose,
  ArrowLeft,
  Monitor,
} from 'lucide-vue-next'
import Toast from 'primevue/toast'
import AppearanceDialog from './components/AppearanceDialog.vue'
import { skin } from './appearance'
import { vIndicator } from './endfield/indicator'
import RequestState from './components/RequestState.vue'
import Drawer from 'primevue/drawer'
import { useApp, roles, formatTime } from './store'
import { label, navigation, pages } from './router'
const a = useApp(),
  route = useRoute()
const id = ref(''),
  pass = ref(''),
  settings = ref(false),
  compactRail = ref(false),
  news = ref(false),
  menu = ref(false),
  clock = ref<number>()
const nav = computed(() => navigation[a.role])
const map = computed(() => a.page === 'map' || a.page === 'escape')
const emergency = computed(() => a.state.emergency)
const lastSeen = ref('')
const newest = computed(() => a.state.notices[0]?.id)
watch(
  () => a.role,
  () => {
    a.restore()
    pass.value = ''
    news.value = false
    lastSeen.value = ''
  },
  { immediate: true },
)
watch(
  [() => a.role, () => a.page],
  () => {
    if (a.logged) a.enterPage()
  },
  { immediate: true },
)
watch(
  () => route.fullPath,
  () => {
    menu.value = false
    document.title = 'LibSpace · ' + roles[a.role]
    document.querySelector('.page')?.scrollTo(0, 0)
  },
)
watch(news, (open) => {
  if (open) lastSeen.value = newest.value || ''
})
function visible() {
  if (!document.hidden) void a.refresh()
}
onMounted(() => {
  a.start()
  clock.value = window.setInterval(() => (a.now = Date.now()), 1000)
  document.addEventListener('visibilitychange', visible)
})
onBeforeUnmount(() => {
  a.stop()
  clearInterval(clock.value)
  document.removeEventListener('visibilitychange', visible)
})
</script>
<template>
  <Toast position="top-center" />
  <AppearanceDialog v-model="settings" />
  <main v-if="!a.logged" class="login">
    <div v-if="skin === 'endfield-blue'" class="ef-atlas" aria-hidden="true">
      <div class="ef-plate"><img src="/library-plate.svg" alt="" /></div>
      <div class="ef-imprint"><b>LIBSPACE</b><span>智阅空间</span></div>
    </div>
    <form class="login-box" @submit.prevent="a.login(id.trim(), pass)">
      <div class="between">
        <div class="brand"><img src="/logo.svg" alt="" />LibSpace <span>智阅空间</span></div>
        <button
          type="button"
          class="plain appearance"
          title="界面设置"
          aria-label="界面设置"
          @click="settings = true"
        >
          <Settings />
        </button>
      </div>
      <h1>登录{{ roles[a.role] }}</h1>
      <p>让阅读与空间有序连接</p>
      <label
        >账号<InputText v-model="id" autofocus autocomplete="username" placeholder="输入账号" required
      /></label>
      <label
        >密码<InputText
          v-model="pass"
          type="password"
          autocomplete="current-password"
          placeholder="输入密码"
          required
      /></label>
      <Button type="submit" :loading="a.pending" :disabled="!id.trim() || !pass"
        >登录 <ArrowRight
      /></Button>
      <div class="row wrap center login-links">
        <RouterLink
          v-for="(name, r) in roles"
          :key="r"
          :to="'/' + r"
          :class="{ current: r === a.role }"
          >{{ name }}</RouterLink
        >
      </div>
    </form>
  </main>
  <div v-else class="shell" :class="a.role">
    <aside
      v-if="a.role === 'admin'"
      class="rail"
      :class="{ compact: compactRail && skin === 'endfield-blue' }"
    >
      <div class="brand"><img src="/logo.svg" alt="" />LibSpace</div>
      <small>智阅空间 · 运营中心</small>
      <nav v-indicator id="admin-pages">
        <template v-for="p in nav" :key="p"
          ><small v-if="['map', 'tasks', 'trace'].includes(p)">{{
            p === 'map' ? '全馆概览' : p === 'tasks' ? '服务与后勤' : '运营与分析'
          }}</small>
          <RouterLink
            :to="a.link(p)"
            :aria-label="label(a.role, p)"
            :title="compactRail && skin === 'endfield-blue' ? label(a.role, p) : undefined"
            ><component :is="pages[p].icon" /><span>{{ label(a.role, p) }}</span></RouterLink
          >
        </template>
      </nav>
      <div class="rail-bottom">
        <span class="rail-label"><Building2 /> 智阅空间 · 1.0</span>
        <button
          v-if="skin === 'endfield-blue'"
          class="plain"
          aria-controls="admin-pages"
          :aria-expanded="!compactRail"
          :title="compactRail ? '展开侧栏' : '收起侧栏'"
          :aria-label="compactRail ? '展开侧栏' : '收起侧栏'"
          @click="compactRail = !compactRail"
        >
          <PanelLeftClose />
        </button>
      </div>
    </aside>
    <div class="main">
      <header class="top">
        <button
          v-if="a.role === 'admin'"
          class="plain small-menu"
          aria-label="展开导航"
          @click="menu = true"
        >
          <Menu />
        </button>
        <div v-if="a.role !== 'admin'" class="brand">
          <img src="/logo.svg" alt="" />LibSpace <span>{{ roles[a.role] }}</span>
        </div>
        <div v-else class="row crumb">
          <span>运营中心</span><ChevronRight /><b v-if="a.page">{{ label(a.role, a.page) }}</b>
        </div>
        <nav v-if="a.role !== 'admin'" v-indicator class="horizontal">
          <RouterLink v-for="p in nav" :key="p" :to="a.link(p)"
            ><component :is="pages[p].icon" />{{ label(a.role, p) }}</RouterLink
          >
        </nav>
        <div class="grow"></div>
        <span class="connection" :class="{ online: a.connected }">{{
          a.connected ? '实时同步' : '重连中'
        }}</span>
        <RouterLink
          v-if="a.page !== 'escape'"
          class="escape-link"
          :to="
            a.link('escape', {
              floor: String(
                route.query.floor || route.query.id?.slice(0, 3) || (a.role === 'admin' ? 'F06' : 'F01'),
              ),
            })
          "
          ><ShieldAlert />疏散<span>导览</span></RouterLink
        >
        <RouterLink
          v-else
          class="escape-link"
          :to="a.link('map', { floor: String(route.query.floor || 'F01') })"
          ><ArrowLeft />返回</RouterLink
        >
        <button class="plain appearance" title="界面设置" aria-label="界面设置" @click="settings = true">
          <Settings />
        </button>
        <button class="plain bell" aria-label="消息通知" @click="news = true">
          <Bell /><i v-if="newest && newest !== lastSeen"></i>
        </button>
        <div v-if="a.user" class="row account">
          <span class="avatar">{{ a.user.name.slice(0, 1) }}</span><b>{{ a.user.name }}</b
          ><button class="plain" aria-label="退出登录" @click="a.logout"><LogOut /></button>
        </div>
        <RouterLink v-else to="/student" class="plain" aria-label="切换终端"><Monitor /></RouterLink>
      </header>
      <RouterLink
        v-if="emergency"
        class="alert-bar"
        :to="
          a.link('escape', {
            floor: String(
              route.query.floor || route.query.id?.slice(0, 3) || (a.role === 'admin' ? 'F06' : 'F01'),
            ),
          })
        "
        ><ShieldAlert />模拟应急 · {{ emergency.text }}<ChevronRight
      /></RouterLink>
      <div class="page" :class="{ mapPage: map }" :data-page="a.page">
        <RequestState
          v-if="!a.pageReady"
          :label="map ? '楼层与实时状态' : a.page === 'study' ? '预约时段' : '服务状态'"
          :failed="a.overviewFailed"
          @retry="a.retryOverview"
        />
        <RouterView v-else :key="a.role" />
      </div>
    </div>
  </div>
  <Drawer v-model:visible="news" header="消息与公告" position="right" class="wide-drawer">
    <RequestState
      v-if="!a.ready.includes('news')"
      label="通知"
      :failed="a.overviewFailed"
      @retry="a.retryOverview"
    />
    <template v-else>
      <div v-for="n in a.state.notices" :key="n.id" class="notice">
        <div class="between">
          <Tag
            :value="n.recipient ? '个人通知' : '全馆公告'"
            :severity="n.recipient ? 'info' : 'secondary'"
          /><small>{{ formatTime(n.created) }}</small>
        </div>
        <p>{{ n.body }}</p>
      </div>
      <p v-if="!a.state.notices.length">暂无消息</p>
    </template>
  </Drawer>
  <Drawer v-model:visible="menu" header="运营中心"
    ><nav class="mobile-menu">
      <RouterLink v-for="p in nav" :key="p" :to="a.link(p)"
        ><component :is="pages[p].icon" />{{ label(a.role, p) }}</RouterLink
      >
    </nav></Drawer
  >
</template>
