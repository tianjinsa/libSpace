<script setup lang="ts">
import { onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { skin } from '../appearance'
import * as echarts from 'echarts/core'
import { BarChart, PieChart } from 'echarts/charts'
import { GridComponent, TooltipComponent, LegendComponent } from 'echarts/components'
import { CanvasRenderer } from 'echarts/renderers'
echarts.use([BarChart, PieChart, GridComponent, TooltipComponent, LegendComponent, CanvasRenderer])
type Entry = { name: string; value: number }
const props = defineProps<{ data: Entry[]; bar?: boolean }>()
const emit = defineEmits<{ pick: [index: number] }>()
const host = ref<HTMLElement>()
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
let chart: echarts.ECharts | undefined, observer: ResizeObserver
function draw() {
  if (!chart) return
  const data = props.data
  // ECharts draws to a canvas. CSS theme colours and the motion preference
  // must be passed through explicitly when the theme changes.
  const industrial = skin.value === 'endfield-blue'
  const label = industrial ? '#383838' : '#475569'
  chart.setOption(
    {
      color: industrial
        ? ['#0061d5', '#008778', '#cc722a', '#5965a6', '#469ac7', '#ba423e', '#848484', '#2a6c72']
        : ['#4f46e5', '#14b8a6', '#f5b043', '#845adf', '#4c9bef', '#ef7373', '#94a3b8', '#397777'],
      textStyle: {
        fontFamily: industrial
          ? '"LibSpace Saira", Microsoft YaHei, sans-serif'
          : 'Microsoft YaHei, sans-serif',
      },
      animation: !reducedMotion.matches,
      animationDuration: industrial ? 300 : 320,
      animationDurationUpdate: 180,
      tooltip: { trigger: 'item', renderMode: 'richText', confine: true },
      ...(props.bar
        ? {
            grid: { left: 10, right: 35, top: 8, bottom: 12, containLabel: true },
            xAxis: {
              type: 'value',
              minInterval: 1,
              splitLine: { lineStyle: { color: industrial ? '#d9d9d9' : '#edf1f7' } },
            },
            yAxis: {
              type: 'category',
              inverse: true,
              data: data.map((d) => d.name),
              axisLine: { show: false },
              axisTick: { show: false },
              axisLabel: { width: 100, overflow: 'truncate', color: label },
            },
            series: [
              {
                type: 'bar',
                data,
                barMaxWidth: 19,
                label: { show: true, position: 'right' },
                itemStyle: { borderRadius: industrial ? 0 : [0, 5, 5, 0] },
              },
            ],
          }
        : {
            legend: { bottom: 0, type: 'scroll', textStyle: { color: label } },
            series: [
              {
                type: 'pie',
                radius: ['44%', '66%'],
                center: ['50%', '44%'],
                data,
                itemStyle: {
                  borderWidth: 2,
                  borderColor: industrial ? '#f4f4f4' : '#fff',
                  borderRadius: industrial ? 0 : 5,
                },
                label: { formatter: '{c}', color: label },
                labelLine: { length: 8, length2: 7 },
              },
            ],
          }),
    },
    true,
  )
}
onMounted(() => {
  chart = echarts.init(host.value!, undefined, {
    renderer: 'canvas',
    devicePixelRatio: Math.min(devicePixelRatio, 2),
  })
  chart.on('click', (p) => emit('pick', p.dataIndex))
  observer = new ResizeObserver(() => chart?.resize())
  observer.observe(host.value!)
  reducedMotion.addEventListener('change', draw)
  draw()
})
// Snapshot refreshes also include unrelated metrics. Avoid replaying unchanged chart animations.
watch([() => JSON.stringify(props.data), skin], draw, { flush: 'post' })
onBeforeUnmount(() => {
  reducedMotion.removeEventListener('change', draw)
  observer?.disconnect()
  chart?.dispose()
})
</script>
<template>
  <div class="chart-frame">
    <div
      ref="host"
      style="height: 250px; width: 100%"
      role="img"
      :aria-label="data.map((v) => v.name + ' ' + v.value).join('，')"
    ></div>
    <small v-if="!data.length">暂无业务记录</small>
  </div>
</template>
<style scoped>
.chart-frame {
  position: relative;
  width: 100%;
}
.chart-frame small {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  background: #fff;
}
</style>
