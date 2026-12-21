# LibSpace 智阅空间

一套面向高校图书馆的课程演示系统。学生、馆员、主管和公共查询终端使用同一套楼层、馆藏和预约数据。网页默认打开 2D 地图，3D 模块按需加载。

[本轮交接](doc/交接/第04轮.md) · [架构与算法](doc/架构与算法.md) · [现场演示](doc/演示操作.md) · [测试记录](doc/测试与性能.md) · [部署](doc/部署.md) · [第三方许可](doc/第三方许可.md)

![七层从南厅到东翼隔板席的路线](doc/演示/第03轮/r3-ring.png)

## 在已有开发机上继续

在仓库根目录操作。先启动 Docker Desktop，确认 mysql-dev 正在运行。已有环境保留根目录的 .env 和 data 下的 MySQL CA，库名 devdb。可先打开[健康检查](http://127.0.0.1:5173/api/health)和[公共地图](http://127.0.0.1:5173/kiosk/map)。如预览已启动，无需再开一套 API。改源码时先停止预览进程，待 3100 和 5173 空闲后运行 `pnpm dev`。

## 首次搭建本地环境

开发使用 Node.js 24、pnpm 12.6.0 和 Docker 内的 MySQL 8.4。准备已映射到 127.0.0.1 端口 3306 的 MySQL 容器、空库 devdb 和拥有该库权限的 devuser。默认容器名为 mysql-dev，其他名称通过 MYSQL_CONTAINER 指定。

```sh
pnpm install --frozen-lockfile
pnpm setup:local
```

初始化脚本从容器读取公开 CA，首次运行生成 .env 和演示凭证，保留已有配置。对照 [.env.example](.env.example) 填入本地 DB_PASSWORD。确认连接指向演示库后运行以下命令。

```sh
pnpm db:seed
pnpm dev
```

seed 包含 SQL 迁移和初始数据。对已有演示库执行该命令会补足至 3,200 名虚拟学生，并可能增加扩建书架的样例馆藏，保留已有业务。仅更新表结构时用 `pnpm db:migrate`。重置会清除业务记录，CLI 对 reset 另有本地环境及显式确认检查。日常接续和升级时保留现有记录。

## 四个入口

| 入口 | 演示账号 | 用途 |
| --- | --- | --- |
| [学生](http://127.0.0.1:5173/student) | student、student2 | 查书、借还、预约、签到、问题上报 |
| [工作人员](http://127.0.0.1:5173/staff) | staff、librarian、cleaner | 维修、图书、保洁，各自也可接巡检 |
| [运营主管](http://127.0.0.1:5173/admin) | admin | 资源、人员、任务、统计和仿真 |
| [公共终端](http://127.0.0.1:5173/kiosk) | 公开查询 | [到馆签到](http://127.0.0.1:5173/kiosk/qr)需单独授权 |

演示账号使用建库时的 DEMO_PASSWORD，签到终端使用 KIOSK_PIN。两者仅在本机 .env 保存，修改环境变量不会改写库内已有账号密码。不要向公开站点分发演示凭证。手机访问使用相同站点的 HTTPS 地址，摄像头与代理配置见[部署说明](doc/部署.md)。

## 浏览和维护

- [定位 F07-T016-S01](http://127.0.0.1:5173/kiosk/map?id=F07-T016-S01&route=1)。在导览起点选择南厅 3 号电梯，按“显示全程”查看跨馆路线。单击地图只选中对象，左键拖动平移，右键拖动旋转，滚轮缩放。触屏支持单指平移、双指缩放和旋转。
- [查看中庭](http://127.0.0.1:5173/kiosk/map?id=F07-AT01)。切换到 3D，点击“俯瞰一层庭园”。网络或设备无法加载 3D 时可继续使用 2D。
- [东馆 2 号电梯](http://127.0.0.1:5173/kiosk/map?id=F01-EL02)可在 3D 详情中正面查看轿厢或俯视井道。[查看实际运行录屏](doc/演示/第04轮/r4-floor-doors.webm)。在[运营管理](http://127.0.0.1:5173/admin/manage)启动仿真后，地图显示读者进出和馆内移动。考试周推荐学生池 2,400 人，目标约 82% 在用。
- `pnpm check` 检查 TypeScript 和 Vue 类型。`pnpm test:layout` 检查建筑几何与主要设施可达性。`pnpm db:audit` 只读检查开发库。`pnpm test:input` 使用 Chromium 验证桌面和触屏地图操作，需先启动本地服务并准备好 Playwright 浏览器。
- `pnpm build` 编译前后端。`pnpm run package` 在 dist 生成 Linux x64 部署包和校验值。目标机器上的安装和回滚见[部署说明](doc/部署.md)。

地图使用虚构的演示建筑。疏散、故障和库存均为演示业务，未接入真实安防、门禁或电梯控制。当前验证范围和未完成项见[本轮交接](doc/交接/第04轮.md)。
