// CPU is relative to one core. Weight each interval by its overlap with the phase.
import {readFileSync,writeFileSync} from 'node:fs'
import assert from 'node:assert/strict'
const [csv,log,out]=process.argv.slice(2)
assert(csv&&log,'用法 node scripts/report.mjs <profile.csv> <measure.json> [report.md]')
const samples=readFileSync(csv,'utf8').trim().split(/\r?\n/).slice(1).map(row=>row.split(',').map(Number))
const data=JSON.parse(readFileSync(log,'utf8'))
const boot=samples[0][0]-samples[0][1]*1000
const stages=[
 {name:'启动期',start:boot,end:boot+3000},
 {name:'空闲',start:boot+4000,end:data.phases[0].start-1000},
 ...data.phases.filter(x=>x.end)
].filter(x=>x.end>x.start)
const rows=['| 阶段 | 秒 | 样本 | 平均 RSS | 峰值 RSS | 峰值 JS 堆 | 平均 CPU | 峰值 CPU |','|---|---:|---:|---:|---:|---:|---:|---:|']
const n=x=>x.toFixed(2)
for(const phase of stages){
 let weight=0,rssSum=0,cpuSum=0,prior=boot,peak=0,maxHeap=0,maxCpu=0,num=0
 for(const [timestamp,,rss,heap,cpu] of samples){
 const len=Math.min(phase.end,timestamp)-Math.max(phase.start,prior)
 prior=timestamp
 if(len<=0) continue
 num++
 weight+=len
 rssSum+=len*rss
 cpuSum+=len*cpu
 peak=Math.max(peak,rss)
 maxHeap=Math.max(maxHeap,heap)
 maxCpu=Math.max(maxCpu,cpu)
 }
 if(!weight)continue
 rows.push('| '+[phase.name,n(weight/1000),num,n(rssSum/weight),n(peak),n(maxHeap),n(cpuSum/weight)+'%',n(maxCpu)+'%'].join(' | ')+' |')
}
const events=data.events.map(e=>{
 const p=data.phases.find(p=>p.name===e.name)
 return '| '+[p.mode,p.population,p.speed+'×',p.seconds,e.attempts??'—',e.events,e.completed??'—',e.openSockets??'—'].join(' | ')+' |'
})
const md=['## 后端采样结果','',
'采样开始于 '+new Date(boot).toISOString()+'。'+data.platform+' '+data.arch+'，'+data.cpu.trim()+'，Node.js '+data.node+'。计量对象为单个编译后 API 进程，内存单位为 MiB。CPU 相对一个逻辑核，以进程 CPU 时间差除以采样间隔计算，可能超过 100%。前三秒计划每 100 毫秒采一次，之后约每 500 毫秒采一次。平均数按区间实际时长加权。跨越相邻阶段的采样对两边均有贡献。启动期包含启动后前三秒，首个采样点在第 '+samples[0][1]+' 秒。','',
...rows,'','## 事件与并发','','| 模式 | 虚拟学生池 | 倍速 | 目标秒数 | 调度尝试 | 有效事件 | 馆员完成 | 活跃连接 |','|---|---:|---:|---:|---:|---:|---:|---:|',...events,'',
'并发操作阶段观察到 '+data.pushes+' 条累计 WebSocket 消息。完整概览响应体 '+data.snapshotBytes+' 字节，只请求电梯主题 '+data.liftBytes+' 字节。'+(data.shortened?'持续运行按本轮时间调整提前收尾，此段只有资源观测，未记录分段事件总数。':''),
''].join('\n')
if(out)writeFileSync(out,md)
else console.log(md)
