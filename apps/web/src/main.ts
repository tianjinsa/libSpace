import { createApp } from 'vue'
import { createPinia } from 'pinia'
import PrimeVue from 'primevue/config'
import Aura from '@primeuix/themes/aura'
import { definePreset } from '@primeuix/themes'
import ToastService from 'primevue/toastservice'
import Button from 'primevue/button'
import InputText from 'primevue/inputtext'
import Select from 'primevue/select'
import InputNumber from 'primevue/inputnumber'
import Dialog from 'primevue/dialog'
import Textarea from 'primevue/textarea'
import ToggleSwitch from 'primevue/toggleswitch'
import Tag from 'primevue/tag'
import { router } from './router'
import App from './App.vue'
import './style.css'
import './endfield.css'
import './compact.css'
import { initAppearance } from './appearance'

initAppearance()

const theme = definePreset(Aura, {
  semantic: {
    primary: Object.fromEntries(
      [50, 100, 200, 300, 400, 500, 600, 700, 800, 900, 950].map((n) => [
        n,
        n === 500 ? '#4F46E5' : '{indigo.' + n + '}',
      ]),
    ),
    colorScheme: {
      light: {
        primary: { color: '#4f46e5', hoverColor: '#4338ca', activeColor: '#3730a3' },
        highlight: { background: '#eef2ff', color: '#4338ca' },
      },
    },
  },
})
const app = createApp(App)
app
  .use(createPinia())
  .use(router)
  .use(PrimeVue, {
    theme: { preset: theme, options: { darkModeSelector: false } },
    locale: {
      emptyMessage: '暂无数据',
      emptyFilterMessage: '未找到匹配项',
      searchMessage: '找到 {0} 项',
      emptySearchMessage: '未找到匹配项',
      today: '今天',
      clear: '清空',
      firstDayOfWeek: 1,
      aria: {
        firstPageLabel: '首页',
        prevPageLabel: '上一页',
        nextPageLabel: '下一页',
        lastPageLabel: '末页',
        pageLabel: '第 {page} 页',
      },
      dayNamesMin: ['日', '一', '二', '三', '四', '五', '六'],
      monthNames: Array.from({ length: 12 }, (_, i) => i + 1 + ' 月'),
    },
  })
  .use(ToastService)
for (const [name, component] of Object.entries({
  Button,
  InputText,
  InputNumber,
  Select,
  Dialog,
  Textarea,
  ToggleSwitch,
  Tag,
}))
  app.component(name, component)
// A cold deep link must resolve its lazy route and role before login.
// Otherwise the default student session can briefly replace the requested page.
void router.isReady().then(
  () => app.mount('#app'),
  () => {
    const el = document.querySelector('#app [role="status"]')
    if (el) el.textContent = '页面加载失败，请检查网络后刷新。'
  },
)
