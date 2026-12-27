# LibSpace 智阅空间

一套面向高校图书馆的课程演示系统。学生、馆员、主管和公共查询终端使用同一套楼层、馆藏和预约数据。网页默认打开 2D 地图，3D 模块按需加载。

[项目报告（Word）](doc/智阅空间项目报告.docx) · [流程与数据库设计](doc/项目报告改写重点.md) · [本轮交接](doc/交接/第16轮.md) · [架构与算法](doc/架构与算法.md) · [现场演示](doc/演示操作.md) · [测试记录](doc/测试与性能.md) · [部署](doc/部署.md) · [第三方许可](doc/第三方许可.md)

![七层从南厅到东翼隔板席的路线](doc/演示/第03轮/r3-ring.png)

## 三种运行方式

| 方式 | 使用文件 | 适用场景 |
| --- | --- | --- |
| 本地源码 | 提交包里的 `source/` | 查看、开发、重新构建 |
| 1Panel | `libspace-1.0.0-1panel.tar.gz` | 在 1Panel 的 Node.js 运行环境部署 |
| Linux 独立部署 | `libspace-1.0.0-linux-x64.tar.gz` | Linux x64，使用 systemd 和 Nginx |

### 方式一：本地从源码运行

在源码根目录操作。推荐 Node.js 24、pnpm 12.6.0；准备 MySQL 8.4（例如 Docker Desktop 的 `mysql-dev`，映射到 `127.0.0.1:3306`），预建 `devdb` 并授予应用账号权限。

```sh
pnpm install --frozen-lockfile
pnpm setup:local
```

按 `.env.example` 填写根目录的 `.env`，至少填写实际数据库主机、库名、账号和密码。使用项目的 Docker 本地配置时，`setup:local` 可从容器复制开发 CA，并为首次设置生成演示密码和终端授权码；已有配置不覆盖。若自行配置 MySQL，请将 CA 与 `DB_TLS` 调整为实际设置。空演示库执行一次 `pnpm db:seed`，已有库先备份再执行 `pnpm db:migrate`。随后运行：

```sh
pnpm dev
```

访问 [前端 5173](http://127.0.0.1:5173/)，API 默认监听本机 3100。确认旧预览进程没有占用端口，不要同时启动两份调度器。

### 方式二：1Panel Node.js 运行环境

解压 1Panel 专用包，在面板选中包含 `package.json` 的目录。选择 Node.js 24（最低 22.15）、npm、启动脚本 `start:auto`（即 `npm run start:auto`），应用端口 3100。依赖、前端和后端均已打包，不需要服务器安装 pnpm 或重建。默认在容器内监听 `0.0.0.0:3100`，只通过站点反代对外提供服务；配置 HTTPS 与 `/ws` 的 WebSocket 升级转发，不直接暴露应用端口。

复制包内 `.env.example` 为 `.env`，或由面板注入相同变量。数据库在容器外时不能填容器的 `127.0.0.1`；使用 Azure 专用终结点时仍填其数据库域名，并从容器确认 DNS 与私网可达。证书与照片可留在发布目录的 `data/`，例如 `DB_CA=data/DigiCertGlobalRootG2.crt.pem`、`UPLOAD_DIR=./data/photos`。更新时保留原 `.env` 和实际照片存储，或把照片目录挂载到持久卷。

空库首次启动设置至少 10 位的 `DEMO_PASSWORD`。已有库先备份并停旧实例，每次只需选择 `start:auto`。自动核对数据库版本、执行增量迁移，仅在空库生成演示数据。升级失败将停止，避免覆盖历史。原 `start` 仍仅启动服务。生产依赖位于压缩包内的 `apps/server/node_modules`，请完整解压。详见 [1Panel 操作说明](deploy/1panel/DEPLOY-1PANEL.md)。部署示例：[sss.tianjinsa.top](https://sss.tianjinsa.top/)。

### 方式三：Linux x64 独立部署

准备 Linux x64、Node.js 24、Nginx 与 systemd，MySQL 使用独立实例或 Azure。按 [独立部署说明](doc/部署.md) 创建专用服务用户，将包解压到新的发布目录并链接至 `/opt/libspace/current`。首次从 `deploy/libspace.env.example` 建立 `/etc/libspace/libspace.env`，设置数据库连接与持久照片目录 `/var/lib/libspace/photos`。配置保存在发布物之外。

在解压后的发布目录，用相同环境执行一次初始化或迁移：

```sh
# 全新空演示库，二选一
node --env-file=/etc/libspace/libspace.env apps/server/dist/cli.js seed
# 已初始化的库：先备份后迁移，不重新 seed
node --env-file=/etc/libspace/libspace.env apps/server/dist/cli.js migrate
```

使用 `deploy/libspace.service` 启动进程（模板要求 `/usr/bin/node`，不同路径需调整），再以 `deploy/nginx.conf` 为模板配置域名和证书。Nginx 提供 `apps/web/dist`，将 `/api/` 与 `/ws` 代理到本机 3100。验证 `nginx -t`、站点和 `/api/health`。

### 三种方式共用的数据库与环境变量

| 配置项 | 填写说明 |
| --- | --- |
| `DB_HOST`、`DB_PORT` | 实际 MySQL 主机与端口，通常为 3306 |
| `DB_NAME`、`DB_USER`、`DB_PASSWORD` | 预建 utf8mb4 库与账号；首次迁移需要库内 DDL 权限，运行时只保留业务所需权限 |
| `DB_TLS`、`DB_CA` | 生产连接校验证书与主机名；仅需额外 CA 时指定证书文件。不要把 CA 私钥带入发布包 |
| `DEMO_PASSWORD` | 空演示库初始化时使用，至少 10 字符；完成后可移除环境变量，已创建的演示账号密码不变 |
| `KIOSK_PIN` | 签到公共终端的单独授权码，至少 6 字符 |
| `HOST`、`PORT` | 本地和独立部署使用回环地址；1Panel 使用容器内 `0.0.0.0`；API 端口默认 3100 |
| `UPLOAD_DIR` | 持久化照片目录，须对服务账号可写；升级前与数据库一起备份 |

应用不会创建数据库，`start` 也不自动迁移或导入数据。已有数据库不要重新 seed；每次部署后先查 `/api/health`，再核对登录、预约与消息同步。包内不含本机 `.env`、认证信息、个人照片或数据库备份。

## 从源码生成部署包

在源码根目录安装锁定依赖后运行。需要 Node.js 24、pnpm 12.6.0 及 PATH 中可用的 `tar`。

```sh
pnpm run package:1panel    # 生成 dist/libspace-1.0.0-1panel.tar.gz
pnpm run package:linux     # 生成 dist/libspace-1.0.0-linux-x64.tar.gz
pnpm run package:all       # 只构建一次，同时生成两种包
```

每个包都有对应的 `.sha256` 文件；原命令 `pnpm run package` 仍生成 Linux 独立包。两种产物均包含 SQL 迁移和第三方许可说明。

## 四个入口

| 入口 | 演示账号 | 用途 |
| --- | --- | --- |
| [学生](http://127.0.0.1:5173/student) | student、student2 | 查书、借还、预约、签到、问题上报 |
| [工作人员](http://127.0.0.1:5173/staff) | staff、librarian、cleaner | 维修、图书、保洁，各自也可接巡检 |
| [运营主管](http://127.0.0.1:5173/admin) | admin | 资源、人员、任务、统计和仿真 |
| [公共终端](http://127.0.0.1:5173/kiosk) | 公开查询 | [到馆签到](http://127.0.0.1:5173/kiosk/qr)需单独授权 |

演示账号使用建库时的 DEMO_PASSWORD，签到终端使用 KIOSK_PIN。两者仅在本机 .env 保存，修改环境变量不会改写库内已有账号密码。不要向公开站点分发演示凭证。手机访问使用相同站点的 HTTPS 地址，摄像头与代理配置见[部署说明](doc/部署.md)。

## 浏览和维护

- [定位 F07-T016-S01](http://127.0.0.1:5173/kiosk/map?id=F07-T016-S01&route=1)。在导览起点选择南厅 3 号电梯，按“显示全程”查看跨馆路线。单击地图只选中对象，左键拖动平移，右键拖动旋转，滚轮缩放。触屏支持单指平移、双指缩放和旋转。仅在 2D 和 3D 地图画布内拦截可取消的浏览器手势，详情面板和其他页面仍可正常滚动。
- [F03 馆藏图层](http://127.0.0.1:5173/kiosk/map?floor=F03)可同时开启“图书库存”和“书架容量”。[单架圆环](doc/演示/第09轮/单架读数.png)分别表示在架率和分配率。缩小到分区后点击圆环可查看汇总。
- 主管可在[灯光与供电](http://127.0.0.1:5173/admin/lighting?floor=F06)和[地图详情](doc/演示/第09轮/座位旁控制全区.png)切换整个分区的照明及供电。已有库升级到此版需先应用 `010_utilities.sql` 迁移，保留现有数据。
- [查看中庭](http://127.0.0.1:5173/kiosk/map?id=F07-AT01)。切换到 3D，点击“俯瞰一层庭园”。网络或设备无法加载 3D 时可继续使用 2D。
- [东馆 2 号电梯](http://127.0.0.1:5173/kiosk/map?id=F01-EL02)可在 3D 详情中正面查看轿厢或俯视井道。[三人到厅呼梯回放](doc/演示/第10轮/到厅呼梯.webm)展示空梯接人、上下客和关门待命。在[运营管理](http://127.0.0.1:5173/admin/manage)启动仿真并开启读者移动后，电梯等首名读者到厅呼梯，停稳后开门，乘客全部离开后关门待命。考试周推荐学生池 2,400 人，目标约 82% 在用。
- [学生预约](http://127.0.0.1:5173/student/study)支持按整刻选择今天及随后七个自然日的时段，定位后能带着选择返回。手机可拖动地图详情层。预约弹窗中的时段和人数单独保存，取消后保留列表筛选。模拟扫码借书需确认后才写入借阅记录并减少在架库存。
- [馆藏流转](http://127.0.0.1:5173/admin/books?flow=1)区分预留架位、实收到货、完成上架和撤藏入库。主管确认到货，馆员完成上架后读者才可借阅。删除图书时保留副本及历史单据。
- [馆员](http://127.0.0.1:5173/staff/tasks)先打卡再接单。[主管](http://127.0.0.1:5173/admin/team)可统一设置上下班时间、为员工单独排班，并在[考勤档案](http://127.0.0.1:5173/admin/attendance)按姓名、工号、岗位和日期查阅打卡及排班变更。到点暂停执行中的任务，原经办人可选择加班继续。双方的“已完成”默认按实际完成时间倒序展示，可按类型、来源和完成日期筛选。从地图返回可恢复选中的任务和浏览位置。
- [备品仓库](http://127.0.0.1:5173/admin/supplies)区分任务领用和补库验收。通过[资产追溯](http://127.0.0.1:5173/admin/trace)可从供应商、采购批次追查副本、借阅与遗失处理。详见[演示操作](doc/演示操作.md)。
- [运营统计](http://127.0.0.1:5173/admin/stats)支持按北京时间和来源查看[期间分析](doc/演示/第11轮/期间分析.png)，从图表进入预约、借阅或结单记录。全馆快照单独展示当前资源，累计数据按需展开。已有库升级前备份并执行 `pnpm db:migrate` 应用全部待执行迁移。旧预约的离座时间未知，座位利用率为估算值。
- [仿真预约统计](doc/演示/第05轮/r5-week.png)分开显示实际使用、今天稍后和未来七天的预约量。管理员可控制读者移动，首次启动后读者分批进馆，使用率会逐渐上升。
- `pnpm check` 检查 TypeScript 和 Vue 类型。`pnpm test:layout` 检查建筑几何与主要设施可达性。`pnpm db:audit` 只读检查开发库。`pnpm test:input` 使用 Chromium 验证桌面和触屏地图操作，需先启动本地服务并准备好 Playwright 浏览器。
- `pnpm test:loading` 在本地前端验证慢请求、失败重试、筛选切换、统计下钻、任务地图往返、预约取消和借阅确认。需启动前端并安装 Playwright Chromium，脚本拦截业务请求，不依赖演示库。
- `pnpm build` 构建前后端。发布命令和配置见上文。

地图使用虚构的演示建筑。疏散、故障和库存均为演示业务，未接入真实安防、门禁或电梯控制。当前验证范围和未完成项见[本轮交接](doc/交接/第16轮.md)。
