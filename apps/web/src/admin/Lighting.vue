<script setup lang="ts">
import PageTitle from '../components/PageTitle.vue'
import { computed } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { Lightbulb, MapPin, PlugZap } from 'lucide-vue-next'
import { useApp, floors, floorPlaces, poweredSeats, zoneService, effects } from '../store'
import ZoneControls from '../components/ZoneControls.vue'

const a = useApp(),
  route = useRoute(),
  router = useRouter()
const floor = computed(
  () => floors.find((f) => f.id === route.query.floor) ?? floors.find((f) => f.id === 'F01')!,
)
const zones = computed(() =>
  floorPlaces(floor.value.id)
    .filter((p) => p.kind === 'zone')
    .sort((p, q) => p.id.localeCompare(q.id)),
)
const summary = computed(() => {
  const seats = zones.value.flatMap((p) => poweredSeats(p.id))
  return {
    lit: zones.value.filter((p) => zoneService(p.id, a.state).lit).length,
    live: seats.filter((p) => effects(p.id, a.state).power).length,
    seats: seats.length,
  }
})
</script>
<template>
  <div class="content lighting">
    <header class="section-head">
      <PageTitle section="Utilities">灯光与供电</PageTitle>
      <div class="summary" v-if="a.state.utilities">
        <span
          ><Lightbulb />亮灯 <b>{{ summary.lit }} / {{ zones.length }}</b> 区</span
        >
        <span v-if="summary.seats"
          ><PlugZap />有电 <b>{{ summary.live }} / {{ summary.seats }}</b> 席</span
        >
      </div>
    </header>
    <div class="levels" aria-label="选择楼层">
      <button
        v-for="f in floors"
        :key="f.id"
        :aria-pressed="floor.id === f.id"
        @click="router.replace(a.link('lighting', { floor: f.id }))"
      >
        {{ f.id }}
      </button>
    </div>
    <section class="panel" :aria-label="floor.name + '分区开关'">
      <div class="between">
        <h2>
          {{ floor.name }}<small>{{ zones.length }} 个分区</small>
        </h2>
        <small>切换后自动保存</small>
      </div>
      <div class="head" aria-hidden="true">
        <span>功能分区</span>
        <div><span>照明</span><span>区域供电</span><span>有电座位 / 插座席</span></div>
        <span>定位</span>
      </div>
      <div v-for="p in zones" :key="p.id" class="utility">
        <div class="name">
          <small>{{ p.id }}</small><strong>{{ p.name }}</strong>
        </div>
        <ZoneControls :zone="p" inline />
        <button class="locate" :aria-label="'地图定位' + p.name" @click="a.locate(p.id)">
          <MapPin />地图
        </button>
      </div>
    </section>
    <p class="muted">
      断电会关闭分区照明和已有插座，复电后沿用原照明开关。停供期间无法按「需要电源」预约，已有预约保留。仅用于仿真。
    </p>
  </div>
</template>
<style scoped>
.lighting {
  gap: 12px;
  --switch-columns: minmax(117px, 1fr) minmax(123px, 1fr) minmax(110px, 0.84fr);
  --switch-gap: clamp(16px, 4vw, 80px);
  --columns: minmax(206px, 1fr) minmax(390px, 2.1fr) 60px;
}
.levels,
.summary,
.summary span,
.locate,
.name {
  display: flex;
  align-items: center;
}
.levels {
  gap: 6px;
  flex-wrap: wrap;
}
.levels button {
  background: white;
  border: 1px solid var(--line);
  color: #465777;
  font-size: 13px;
  border-radius: 8px;
  min-height: 34px;
  padding: 4px 14px;
}
.levels button:hover {
  border-color: #655ad7;
}
.levels button[aria-pressed='true'] {
  background: var(--primary);
  color: white;
  border-color: transparent;
}
.summary {
  gap: 14px;
  font-size: 13px;
  color: var(--muted);
  font-variant-numeric: tabular-nums;
}
.summary span {
  gap: 6px;
}
.summary b {
  color: #2d3e58;
}
.summary svg {
  color: #b87509;
}
.summary span + span svg {
  color: #098575;
}
.panel {
  gap: 0;
  padding: 0;
  overflow: hidden;
  container-type: inline-size;
}
.between {
  padding: 13px 18px;
}
h2 {
  font-size: 16px;
}
h2 small {
  margin-left: 10px;
  font-weight: 400;
}
.head,
.utility {
  display: grid;
  grid-template-columns: var(--columns);
  gap: 20px;
  align-items: center;
  border-top: 1px solid #e8edf4;
  padding: 4px 18px;
}
.head {
  font-size: 12px;
  color: #586a82;
  background: #f6f8fc;
  padding-block: 8px;
}
.head div {
  display: grid;
  grid-template-columns: var(--switch-columns);
  gap: var(--switch-gap);
}
.head > span:last-child {
  text-align: center;
}
.utility:hover {
  background: #fafbfe;
}
.name {
  gap: 12px;
}
.name small {
  font-size: 12px;
  font-variant-numeric: tabular-nums;
  padding: 2px 6px;
  color: #556785;
  border-radius: 5px;
  background: #f1f5fa;
}
.name strong {
  font-weight: 550;
}
.locate {
  color: var(--primary);
  gap: 4px;
  font-size: 13px;
  padding: 5px;
  white-space: nowrap;
  justify-content: center;
  border: none;
  border-radius: 7px;
  background: none;
}
.locate:hover {
  background: #eef2ff;
}
.locate svg {
  width: 16px;
  height: 16px;
}
@container (min-width: 720px) and (max-width: 820px) {
  .utility,
  .head {
    --switch-gap: 16px;
    --switch-columns: minmax(105px, 1fr) minmax(112px, 1fr) minmax(95px, 0.85fr);
    grid-template-columns: minmax(196px, 1fr) minmax(360px, 2fr) 52px;
    padding-inline: 12px;
    column-gap: 14px;
  }
}
@container (width < 720px) {
  .utility {
    --switch-gap: 16px;
    --switch-columns: minmax(105px, 1fr) minmax(112px, 1fr) minmax(83px, 0.85fr);
    grid-template-columns: minmax(0, 1fr) auto;
    padding: 6px 14px;
    gap: 1px 10px;
  }
  .head {
    display: none;
  }
  .locate {
    grid-column: 2;
    grid-row: 1;
    width: 58px;
  }
  .zone-controls {
    grid-column: 1/-1;
  }
  .between {
    padding-inline: 14px;
  }
}
@container (max-width: 430px) {
  .utility {
    --switch-columns: 1fr 1.05fr 79px;
    --switch-gap: 14px;
    padding-inline: 10px;
  }
}
@container (max-width: 345px) {
  .utility {
    --switch-gap: 12px;
    --switch-columns: 1fr 1fr 74px;
  }
  .utility :deep(.switch svg) {
    display: none;
  }
}
@media (max-width: 640px) {
  .levels {
    display: grid;
    grid-template-columns: repeat(5, 1fr);
    gap: 4px;
  }
  .levels button {
    padding: 4px;
    min-height: 36px;
  }
  .section-head {
    gap: 8px;
  }
  .summary {
    gap: 10px;
    font-size: 12px;
  }
  .summary span {
    gap: 4px;
  }
}
</style>
