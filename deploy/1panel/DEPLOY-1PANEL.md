# LibSpace · 1Panel 单命令启动

在构建机运行 `pnpm package:1panel`。把生成的 tar.gz 解压到新的发布目录。选择含根 package.json 的目录作为 1Panel Node.js 运行目录，选择 Node.js 22.15 以上、npm、启动脚本 **start:auto** 和内部端口 **3100**。不必执行其他脚本。

## 运行环境

- 根目录的 package.json 只列启动脚本。浏览器资源在 apps/web/dist，服务端产物在 apps/server/dist，随包附带完整生产依赖 apps/server/node_modules。上传时保留这个子目录。面板在根目录自动安装依赖也无需另装 pnpm。
- 将 .env.example 复制为同目录的 .env 或直接由面板注入配置。先在 MySQL 中创建目标数据库，填入 DB_HOST、DB_PORT、DB_NAME、DB_USER、DB_PASSWORD。账号需具备应用读写及迁移建表、改表、索引、引用等权限。生产强制校验 TLS，需要时将证书持久化挂载并设置 DB_CA。
- Docker 容器内的 127.0.0.1 指向容器自身。Azure MySQL 使用数据库的正式域名，使用私有终结点时还需确保容器 DNS 和私网连通。
- 设置独立的 KIOSK_PIN。照片默认保存在 data/photos，建议配置持久卷和 UPLOAD_DIR。仅反向代理公开 HTTPS，转发 /ws 的 WebSocket 升级。网站根目录不能指向项目根目录。

## 启动行为

1. 首次空库需额外设置至少 10 位的 DEMO_PASSWORD。自动建立表结构、初始化演示账号与样例数据后启动。成功后可移除该变量。
2. 升级前备份 MySQL 和照片，停止旧实例。保留环境变量和持久卷，切换到新发布目录，仍选择 start:auto。程序按库取得迁移锁，核对 ls_migration 的文件名、顺序与校验值，仅执行缺失脚本。已初始化的库跳过演示数据，原有账号和历史记录保留。
3. 发现数据库版本较新、脚本被改写或迁移失败时停止启动。检查面板日志。MySQL 部分 DDL 会自动提交，切勿删除迁移记录强行重试，应先核对已执行的语句或还原备份。自动启动不会删除已有数据库。
4. 服务就绪后可访问 /api/health。单库仅运行一个调度服务实例。原有 start 保留为手动完成迁移后的纯启动选项。
