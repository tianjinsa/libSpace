<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next'
import { nameOf } from '../store'
import type { Job } from './data'
defineProps<{ jobs: Job[]; name: (id?: string | null) => string }>()
defineEmits<{ view: [job: Job] }>()
const clock = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
  hour: '2-digit',
  minute: '2-digit',
  hour12: false,
})
</script>

<template>
  <div class="history-list">
    <table aria-label="已完成任务">
      <thead>
        <tr>
          <th>类型与来源</th>
          <th>位置</th>
          <th>负责人</th>
          <th>状态</th>
          <th>完成时间</th>
          <th>工作报告</th>
          <th>操作</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="t in jobs" :key="t.id">
          <td class="kind">
            <b>{{ t.kind }}</b>
            <small :class="{ human: !t.simulated }">{{ t.simulated ? '仿真' : '人工' }}</small>
          </td>
          <td class="location">
            <button type="button" :title="t.target + ' · ' + nameOf(t.target)" @click="$emit('view', t)">
              <b>{{ t.target }}</b><small>{{ nameOf(t.target) }}</small>
            </button>
          </td>
          <td class="person" :title="name(t.assignee)">{{ name(t.assignee) }}</td>
          <td class="state">
            <span>{{ t.status }}</span>
          </td>
          <td class="time">
            <time :datetime="new Date(t.completedAt ?? t.changed).toISOString()">{{
              clock.format(t.completedAt ?? t.changed)
            }}</time>
          </td>
          <td class="report" :title="t.report || t.detail">
            <span>{{ t.report || '未填写报告' }}</span>
          </td>
          <td class="entry">
            <button type="button" @click="$emit('view', t)">查看详情<ChevronRight /></button>
          </td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
<style scoped>
.history-list {
  background: #fff;
  border: 1px solid var(--line);
  border-radius: 13px;
  overflow: clip;
  container: history / inline-size;
}
thead {
  position: sticky;
  top: 0;
  z-index: 1;
}
table {
  width: 100%;
  border-collapse: collapse;
  table-layout: fixed;
  font-size: 13px;
  color: #334155;
}
th,
td {
  padding: 9px 12px;
  text-align: left;
  white-space: nowrap;
  text-overflow: ellipsis;
  overflow: hidden;
}
th {
  padding-block: 12px;
  font-weight: 600;
  color: #506078;
  background: #f8faff;
}
th:first-child {
  width: 125px;
}
th:nth-child(2) {
  width: 173px;
}
th:nth-child(3) {
  width: 108px;
}
th:nth-child(4) {
  width: 85px;
}
th:nth-child(5) {
  width: 161px;
}
th:last-child {
  width: 100px;
}
td {
  border-top: 1px solid #e8edf4;
}
tr:focus-within,
tbody tr:hover {
  background: #f8faff;
}
button {
  color: inherit;
  border: 0;
  background: none;
  padding: 0;
  text-align: left;
  font-size: inherit;
}
button:hover {
  color: var(--primary);
}
.kind small {
  margin-left: 7px;
  font-size: 11px;
  color: #677993;
}
.kind .human {
  color: #4338ca;
}
.location button {
  max-width: 100%;
}
.location small {
  display: block;
  overflow: hidden;
  text-overflow: ellipsis;
  color: var(--muted);
}
.state span {
  color: #047857;
  background: #e7f7ef;
  border-radius: 6px;
  padding: 3px 7px;
  font-size: 12px;
}
.time {
  font-variant-numeric: tabular-nums;
}
.entry button {
  display: inline-flex;
  align-items: center;
  color: var(--primary);
  font-weight: 600;
}
.entry svg {
  width: 14px;
  height: 14px;
}
.report {
  color: #52647b;
}
@container history (max-width: 940px) {
  th:first-child {
    width: 108px;
  }
  th:nth-child(2) {
    width: 145px;
  }
  th:nth-child(3) {
    width: 94px;
  }
  th:nth-child(4) {
    width: 75px;
  }
  th:nth-child(5) {
    width: 145px;
  }
  th:last-child {
    width: 91px;
  }
  th,
  td {
    padding-inline: 8px;
  }
}
@container history (max-width: 780px) {
  table,
  tbody {
    display: block;
  }
  thead {
    display: none;
  }
  tr {
    display: grid;
    grid-template-columns: 1fr auto auto;
    grid-template-areas: 'kind person state' 'location location entry' 'time time entry' 'report report report';
    padding: 12px 14px;
    align-items: center;
    gap: 5px 10px;
  }
  tr + tr {
    border-top: 1px solid var(--line);
  }
  td {
    border: none;
    padding: 0;
  }
  .location {
    grid-area: location;
  }
  .location button {
    display: flex;
    gap: 6px;
    align-items: center;
  }
  .location b {
    font-weight: 500;
  }
  .time {
    grid-area: time;
    color: var(--muted);
    font-size: 12px;
  }
  .time::before {
    content: '完成 ';
  }
  .person {
    grid-area: person;
    max-width: 112px;
  }
  .state {
    grid-area: state;
    padding-block: 3px;
  }
  .entry {
    grid-area: entry;
  }
  .entry button {
    padding-block: 10px;
  }
  .kind {
    grid-area: kind;
  }
  .report {
    grid-area: report;
  }
  .report::before {
    content: '报告 · ';
    color: var(--muted);
  }
}
</style>
