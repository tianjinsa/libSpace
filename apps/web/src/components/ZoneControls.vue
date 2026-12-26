<script setup lang="ts">
import { computed, ref } from 'vue'
import { Lightbulb, LightbulbOff, PlugZap, Unplug } from 'lucide-vue-next'
import { useApp, poweredSeats, effects, zoneService, type Place, type ZoneSwitches } from '../store'

const props = defineProps<{ zone: Place; inline?: boolean }>()
const a = useApp()
const service = computed(() => zoneService(props.zone.id, a.state))
const sockets = computed(() => poweredSeats(props.zone.id))
const live = computed(() => sockets.value.filter((p) => effects(p.id, a.state).power).length)
const saving = ref(false)
const disabled = computed(() => !a.state.utilities || saving.value || a.pending)
const lightText = computed(() =>
  !service.value.supplied ? '断电熄灯' : service.value.lit ? '已开' : '已关',
)
const powerText = computed(() =>
  service.value.fault ? '供电故障' : service.value.supplied ? '已通电' : '已断电',
)
async function toggle(key: keyof ZoneSwitches) {
  if (disabled.value) return
  const zone = props.zone
  const on = !service.value[key]
  const action = key === 'power' ? (on ? '已开启供电' : '已关闭供电') : on ? '已开灯' : '已关灯'
  saving.value = true
  try {
    const ok = await a.act('utilities', { target: zone.id, [key]: on }, zone.name + ' · ' + action)
    if (ok) await a.refresh(['map'])
  } finally {
    saving.value = false
  }
}
</script>
<template>
  <div class="zone-controls" :class="{ inline }" :aria-busy="saving">
    <button
      class="switch lamp"
      role="switch"
      :aria-label="zone.name + '照明'"
      :aria-checked="service.lit"
      :disabled="disabled || !service.supplied"
      :title="
        !service.supplied
          ? '恢复供电后' + (service.light ? '自动开灯' : '保持关灯')
          : service.lit
            ? '关闭照明'
            : '开启照明'
      "
      @click="toggle('light')"
    >
      <Lightbulb v-if="service.lit" /><LightbulbOff v-else />
      <span v-if="!inline">照明</span>
      <span class="state"
        ><span v-if="inline && service.supplied" class="compact-label">灯</span>{{ lightText }}</span
      ><i aria-hidden="true" />
    </button>
    <button
      class="switch power"
      role="switch"
      :aria-label="zone.name + '区域供电'"
      :aria-checked="service.power"
      :disabled="disabled"
      :title="
        (service.power ? '关闭区域供电，照明同步熄灭' : '恢复区域供电') +
        (service.fault ? '，供电故障需单独处理' : '')
      "
      @click="toggle('power')"
    >
      <PlugZap v-if="service.supplied" /><Unplug v-else />
      <span v-if="!inline">供电</span>
      <span class="state" :class="{ fault: service.fault }">{{ powerText }}</span><i
        aria-hidden="true"
      />
    </button>
    <span
      class="count"
      :title="sockets.length ? '有电座位 / 配有插座的座位' : undefined"
      :class="{ fault: service.supplied && live < sockets.length }"
    >
      <template v-if="sockets.length">
        <span v-if="!inline">有电座位</span>
        <b>{{ live }}</b> / {{ sockets.length }} 席
      </template>
      <template v-else>无座位插座</template>
    </span>
    <small v-if="!inline && !service.supplied" class="hint">
      {{ service.fault ? '供电故障需单独处理。' : '' }}恢复供电后{{
        service.light ? '自动开灯' : '保持关灯'
      }}。
    </small>
  </div>
</template>
<style scoped>
.zone-controls {
  display: grid;
  align-items: center;
  font-size: 13px;
  gap: 2px;
}
.inline {
  grid-template-columns: var(--switch-columns);
  gap: var(--switch-gap);
}
.switch,
.count {
  display: flex;
  align-items: center;
  gap: 7px;
  white-space: nowrap;
  color: var(--muted);
}
.switch {
  min-height: 34px;
  padding: 3px 6px;
  margin: 0 -6px;
  background: transparent;
  border: 0;
  border-radius: 8px;
  text-align: left;
  color: #425370;
}
.inline .switch {
  width: calc(100% + 12px);
  max-width: 150px;
}
.switch:not(:disabled):hover {
  background: #f0f4fa;
}
.switch:focus-visible {
  outline: 2px solid var(--primary);
}
.switch:disabled {
  color: var(--muted);
}
.switch svg {
  width: 16px;
  height: 16px;
  flex: none;
}
.lamp[aria-checked='true'] svg {
  color: #b87509;
  fill: #ffe399;
}
.power[aria-checked='true'] svg {
  color: #028271;
}
.switch i {
  flex: none;
  display: block;
  margin-left: auto;
  border-radius: 20px;
  padding: 3px;
  width: 34px;
  background: #94a3b8;
}
.switch i::after {
  content: '';
  display: block;
  width: 14px;
  height: 14px;
  background: white;
  border-radius: 50%;
  box-shadow: 0 1px 2px #0c214438;
  transition: transform 0.15s;
}
.switch[aria-checked='true'] i {
  background: var(--primary);
}
.power[aria-checked='true'] i {
  background: #098575;
}
.switch[aria-checked='true'] i::after {
  transform: translateX(14px);
}
.zone-controls:not(.inline) .state {
  margin-left: auto;
  font-size: 12px;
  color: var(--muted);
}
.zone-controls:not(.inline) i {
  margin-left: 2px;
}
.count {
  gap: 3px;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
  font-size: 12px;
}
.count span {
  margin-right: auto;
}
.count b {
  color: #304362;
}
.count.fault b,
.switch .state.fault {
  color: #b45309;
}
.hint {
  font-size: 12px;
}
.compact-label {
  display: none;
}
@container (max-width: 345px) {
  .compact-label {
    display: inline;
  }
}
@container (max-width: 430px) {
  .inline .switch {
    gap: 4px;
    font-size: 12px;
  }
  .inline .count {
    justify-content: flex-end;
    gap: 2px;
  }
}
@media (max-width: 760px) {
  .switch {
    min-height: 39px;
  }
}
</style>
