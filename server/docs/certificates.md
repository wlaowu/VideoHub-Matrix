# 证书管理上线接入

管理入口为 `/admin/certificates`。默认显示「证书管理未配置」。本地 HTTP 开发、默认 Compose 和原生服务无需配置证书目录。页面展示宿主 Nginx 的 SNI 握手结果。CDN、负载均衡器或另一台 TLS 终止主机的公网证书应从外部独立探测。

## 上线前核对

1. 确认目标域名由该宿主 Nginx 终止 TLS，域名与 `YOUTUBE_ORIGIN` 一致。运维先准备受信任的初始证书、Certbot lineage 及其既有 ACME 挑战配置。若采用 HTTP-01，在实际 80 端口站点配置独立的 challenge webroot，并从验证路径确认续期可达。DNS-01 沿用主机现有插件及私有凭据。
2. 明确该 lineage 的唯一续期执行者。同一证书被其他项目使用时，可只接入公开状态目录。共享证书的现有续期任务由原所有者维护；本站只有在接管该 lineage 时启用写入口和自动续期。核对 Certbot 配置中记录的 pre/post/deploy hooks、安全插件和目录，演练与续期应由本文的宿主机任务统一负责 Nginx 校验与重载。
3. 先在发布窗口备份并运行既有数据库迁移命令，应用 `0010_admin_certificates`。该迁移只添加操作表和索引。它在功能未配置时也可以安全应用。

## 配置目录

下表为配置样例使用的路径。外层目录和公开状态、队列及私有状态的父目录由 root 控制，应用只能操作队列里的任务文件。全部目录应预先存在。

| 路径                                                               | 权限和用途                                                                              |
| ------------------------------------------------------------------ | --------------------------------------------------------------------------------------- |
| `/etc/videobuddy-youtube/certificates.json`                        | root 持有的 `0600` 文件，参考 `deploy/certificates/config.example.json`                 |
| `/var/lib/videobuddy-youtube/certificates/public` 及 `public/jobs` | root 持有的 `0755` 目录，应用只读挂载整个目录，确保原子替换后的快照可见                 |
| `/var/lib/videobuddy-youtube/certificates/queue`                   | root 持有，组为应用运行组，例 `02730`。应用只能创建原请求文件，宿主机核对文件权限及 UID |
| `/var/lib/videobuddy-youtube/certificates/private`                 | root 持有的 `0700` 目录，保存下一轮自动检查、阈值和执行状态                             |

`appUid` 必须与宿主实际看到的应用身份一致。当前 Compose 配置默认为 UID 33，使用 user namespace 或原生 systemd 时按实际映射填写。只有公开状态与有限队列需要挂载。私钥、Certbot 配置、DNS 插件凭据与私有状态留在主机。

## 主机服务

- 把 `deploy/certificates/worker.mjs` 与两份 systemd 单元安装到目标主机的对应位置。 执行器、单元及其父目录仅允许 root 修改，应用账户只需访问公开状态和有限队列。示例单元从 `/opt/videobuddy-youtube/deploy/certificates/` 读取 worker，依赖 Node.js 24、Certbot、Nginx、systemd 和 flock。修改安装路径时同步单元。worker 由同一个 oneshot 串行处理定时和人工任务。
- 审核配置后先以 `autoRenew: false` 启用巡检 timer。它在每轮执行完约 30 秒后再次启动，启用自动续期后内部每 6 小时检查固定 lineage。首次只读核对应验证配置域名、托管证书、宿主机实际提供的指纹以及巡检时间。
- 只读接入使用 `YOUTUBE_CERTIFICATE_STATUS_DIR`。要开启管理台写入，再设置 `YOUTUBE_CERTIFICATE_QUEUE_DIR`。Compose 可在上线时追加 `-f deploy/compose.certificates.yaml`，该文件按样例挂载状态与队列。原生 service 启用写入时，受 `ProtectSystem=strict` 约束，应通过 drop-in 只增加队列目录的 `ReadWritePaths`。未启用则留空两个变量。
- 用独立测试环境执行一次「测试续期」，确认操作记录、源站证书指纹和 Nginx 服务身份。测试续期使用 ACME 测试环境，部署成功由源站带 SNI 的严格 TLS 握手及指纹一致性判定。正式部署失败应从任务记录和宿主日志调查，恢复时按现场证书回退流程办理。
- 启用线上自动检查后，记录首次运行、下次检查时间及公开入口握手。站内默认按 30 天及 7 天提醒，站点不可达需要外部值班入口发现。

### 容器网关

宿主机直接运行 Certbot 和 Nginx 时，`renewalMode` 默认值为 `native`。若站点已用独立脚本管理网关容器和 Certbot 容器，可在 root 配置中设 `"renewalMode": "gateway"`。worker 仍在宿主机运行，只调用同目录下由 root 控制的 `renew-gateway.sh`。管理台容器无需 Docker 套接字或证书私钥。

脚本只接收 `--cert-name <固定 lineage>`，演练时追加 `--dry-run`。下例适用于已有单站点脚本的主机，安装前须替换证书名称和脚本路径，并核对后者固定管理同一张证书。

```sh
#!/bin/sh
set -eu
test "${1-}" = --cert-name && test "${2-}" = example.com || exit 2
shift 2
case "$#:${1-}" in
  0:|1:--dry-run) exec /opt/example/renew.sh "$@" ;;
  *) exit 2 ;;
esac
```

站点脚本须使用固定镜像和挑战目录，关闭其他项目的 hooks，先验证网关配置。演练只访问 ACME 测试环境。正式续期仅在握手指纹与磁盘不同时校验并重载对应网关，等待新证书生效后再成功退出。worker 再次独立核对域名、磁盘和握手指纹，演练还会核对证书没有被替换。脚本出错时不会转调宿主 Nginx。

先以 `autoRenew: false` 在独立目录验证巡检和演练。随后在原续期任务空闲时切换同一个 timer，清除旧日历调度，改用示例的间隔巡检并开启自动续期。核对首次自动检查、后续巡检时间、队列写权限和公网指纹。回退时先撤下写入口，核对在途请求并保留回执，待 worker 退出后恢复原调度。

## 执行与恢复

申请先写 PostgreSQL，以 UUID 标识原请求。宿主只接收固定的检查并续期、演练和阈值设置。相同 UUID 的不同参数会被拒绝。等待投递的任务可以从执行记录用同一编号补投。已取走的任务以独立回执保留状态，宿主中断后把在途操作标为失败待核对，避免自动补发。页面展示最近 20 项，操作审计和独立回执仍供核对。

管理台使用唯一超管及同源会话。私有路径、命令标准输出和 TLS 密钥不进入管理响应。操作原因会写入审计，请勿在其中填写凭据。

### 队列巡检

投递窗口为原请求时间起 1 小时。worker 逐项枚举队列，跳过目录和无关名称，按文件名从上轮游标继续，每轮最多检查 128 个候选项，最多执行 32 个有效的新请求，批内按申请时间排序。队列中形如 `<UUID>.json` 的符号链接只移除链接本身。应用写入时使用的 `.<UUID>` 临时文件仅在属于 `appUid`、为普通文件且最后修改已满 1 小时时清理，已发布的硬链接保留。监控队列积压时间、磁盘容量和 inode 余量。目录异常或回执损坏时，先按编号核对原请求和宿主结果，禁止删除回执后补投。

### 人工任务的 365 天保留与归档

`certificate_operations` 原记录和 `public/jobs/<UUID>.json` 回执从任务完成起配对在线保留至少 365 天。超过 365 天可做只读副本归档，原件继续在线保留。自动巡检另在私有状态中保留最近 20 项。宿主无法核对 PostgreSQL，表中也没有回执终态或独立的永久去重记录。单删成功回执会让历史显示 `expired`，单删数据库记录会丢失原参数，双删会允许旧编号重新提交。因此当前版本不自动裁剪这两处历史，也不要配置按文件时间或表龄清理的任务。

1. 在维护窗口暂停证书提交和补投，暂停 timer，等待执行中的 worker 自然结束。记录 UTC 截止时间和队列编号。按[发布与备份说明](release.md)做好整库备份。以下示例使用已核实目标库的只读 libpq 连接配置，归档路径使用独立的受限存储。按实际配置替换公开目录路径。归档包含操作原因，应加密并限制访问。
2. 在同一静止窗口保存表和回执。以下命令在新的私有目录中运行，遇错保留现场。发现链接、子目录或其他特殊文件时先停下核对，禁止跟随链接或将队列打包为可重放任务。

   ```sh
   set -eu
   umask 077
   archive=$(mktemp -d "${ARCHIVE_ROOT:?}/certificate-history.XXXXXXXX")
   cd "$archive"
   jobs=/var/lib/videobuddy-youtube/certificates/public/jobs
   test ! -L "$jobs"
   test -d "$jobs"
   find -P "$jobs" -mindepth 1 ! -type f -print -quit > unexpected
   test ! -s unexpected
   pg_dump -Fc --table=public.certificate_operations --file=operations.dump
   pg_restore --file=/dev/null operations.dump
   tar -C "$jobs" -cf receipts.tar .
   sha256sum operations.dump receipts.tar > SHA256SUMS
   sha256sum -c SHA256SUMS
   ```

3. 在隔离的空库和空目录中校验摘要并恢复副本，禁用 worker 和投递。逐条核对表的 `id`、`body.requestId`、`body.operation`、`requested_at` 与文件名及回执的 `id`、`operation`、`requestedAt`，时间统一为 UTC 毫秒。仅将终态明确、无排队副本且 `finishedAt` 距截止时间已满 365 天的配对项计入归档清单。记录数量、编号和校验摘要。待投递、排队、运行中、中断待核对、缺失、孤立或不匹配的记录单独列明，原样保留，逐项调查。
4. 复核成功历史仍可按原编号查询，确认原表和回执未变，再恢复 timer 和管理入口。灾备恢复时必须配对恢复并核对备份截止后产生的编号，结果不明时保持写入口和执行器关闭，禁止将旧队列直接放回。
