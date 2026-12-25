# VideoHub 服务端

一个 Node.js 24 进程提供桌面 API、会员与账务管理、热点视频资源库、后台任务与管理网页。数据写入 PostgreSQL 17。超管入口为 `/admin/`，管理台调用同源 `/admin-api/*`。

## 本地运行

以下命令在 `server/` 执行。首次启动时生成并安全保存持久的开发密码及 32 字节十六进制主密钥。下次启动使用同一组值。

```sh
npm ci
export YOUTUBE_DEV_DB_PASSWORD="$(openssl rand -hex 24)"
export YOUTUBE_CSRF_SECRET="$(openssl rand -hex 32)"
docker compose -f deploy/compose.dev.yaml up -d --wait
export DATABASE_URL="postgresql://youtube:${YOUTUBE_DEV_DB_PASSWORD}@127.0.0.1:55432/youtube"
npm run db:unified -- migrate
read -rs -p '初始化超管密码 ' admin_password
printf '%s\n' "$admin_password" | npm run --silent db:unified -- bootstrap-admin
unset admin_password
npm run dev
```

浏览器访问 `http://127.0.0.1:8230/admin/`。开发时 Vite 接入应用 HTTP 监听器。Windows 桌面联调从原生工作树的仓根运行 `npm run dev:release2:full`，启动器向桌面进程传入当前根地址。用 `PORT` 选择其他本地端口。

## 凭据与外部接口

| 配置                                                         | 用途                                                                                                               |
| ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `YOUTUBE_ORIGIN`                                             | 完整 HTTPS 来源，如 `https://example.com`。开发可用 HTTP 回环地址。值使用标准 origin 格式。                        |
| `YOUTUBE_CSRF_SECRET`                                        | 持久的 64 位十六进制主密钥，用于会话校验、验证码保护和派生加密密钥。备份数据库时另行安全保存密钥。                 |
| `YOUTUBE_RESOURCE_VAULT_FILE`                                | 可指定 32 字节原始二进制文件用于加密 YouTube Data API 凭据。已有密文时更换密钥需要协调重新加密。                   |
| `YOUTUBE_POWER_BASE`、`YOUTUBE_POWER_TOKEN_FILE`             | PowerTokens HTTPS 来源和平台集成 Bearer 凭据文件。也可使用 `YOUTUBE_POWER_TOKEN`。                                 |
| `YOUTUBE_POWER_CA_FILE`                                      | 可选的上游私有 CA 文件。                                                                                           |
| `YOUTUBE_MEMBER_VAULT_FILE`                                  | 可选的 32 字节原始二进制文件，用于加密会员个人 Key。默认从主密钥派生。                                             |
| `YOUTUBE_EXPECTED_KEY_PREFIX`、`YOUTUBE_POINTS_PER_YUAN`     | 可选的个人 Key 前缀和积分汇率。默认汇率每元人民币 10 积分。                                                        |
| `YOUTUBE_SMTP_HOST`、`YOUTUBE_SMTP_PORT`、`YOUTUBE_SMTP_TLS` | SMTP 的主机、端口及 TLS 模式，支持 starttls 与 smtps。                                                             |
| `YOUTUBE_SMTP_USER`、`YOUTUBE_SMTP_PASSWORD`、`YOUTUBE_FROM` | 发信账户、密码和发件人，可用 `YOUTUBE_SMTP_CA_FILE` 配置私有 CA。                                                  |
| `YOUTUBE_RESOURCE_PROXY`、`YOUTUBE_POWER_PROXY`              | 分别配置资源采集和 PowerTokens 的 HTTPS 出站代理。Compose 默认直连，原生进程未设置时仍读取通用 HTTPS 或 ALL 代理。 |
| `NO_PROXY`                                                   | 资源和 PowerTokens 按主机或域名后缀及可选端口绕过代理。SMTP 单独配置。                                             |
| `YOUTUBE_SMTP_PROXY`                                         | 初始发信配置可选的 HTTP CONNECT 或 SOCKS5 代理地址。                                                               |

桌面账号通过 `/api/account/v1/*` 注册、登录、找回密码和验证本机。自助注册后等待超管审核，审核通过后用卡密激活。超管可预创建已通过审核的账号，用户验证邮箱后设置自己的密码。资源库、余额流水和个人模型凭据接口使用已激活本机的账号会话。

**同机重装恢复**。原设备凭据可验证时无需人工处理。若客户端提示「需要确认本机授权」，管理员应先独立确认用户身份和恢复意图，再在「用户管理 → 详情 → 注册审核 → 恢复本机授权」核对账号并输入该用户当前客户端的恢复码。仅凭恢复码不能认定用户身份。确认会使其他会话退出并轮换模型密钥，保留卡密、积分和到期时间。中转同步待确认时按用户详情中的提示复核。切勿向用户索取密码、卡密、设备凭据或数据库。

签名验证通过且设备冲突时，`POST /api/account/v1/status` 才附带 `recovery_code`。恢复码每十分钟轮换，允许当前和上一时间段。超管通过受会话、Origin 和 CSRF 保护的 `POST /admin-api/members/{id}/recover-device` 提交 `code`。登录失效、卡修订改变、审批或卡状态变化时拒绝旧请求，先刷新核实绑定结果。先升级服务端，旧客户端仍可按原流程解绑并重新输入原卡密。

管理台「邮件设置」可保存 Gmail、网易 163 和自定义发信配置。密码和代理凭据加密保存。未保存数据库配置时，服务使用环境变量提供的发信配置。「系统设置」可更新待审核账号收到的扫码提示语和客服二维码。

在管理台的热点视频库设置中，启用采集频道上限填 `0` 表示不限总数。正数仅统计本剧场处于采集状态的频道。每轮新增量、搜索预算和项目配额继续独立生效。已核验英文频道在缺少音轨标注时可依据英文叙事标题辅助判断，仍须命中分类且不能存在相反的语言证据。新库首次接入时分别检查两个剧场的启用开关和分类规则。

两个剧场的采集和链接补录统一自动审核。视频必须超过 40 分钟，且为公开、非直播、非 Shorts 的合规来源。中文剧场要求标题命中分类。英文剧场也接受简介命中、具有英语音轨或文字证据且语言一致的剧情标题。通过后自动上架，未通过的已收录视频可在「审核记录」查看。启用剧场后，采集进程按每批最多 250 条自动复核历史候选，沿用原入库时间与 7 天可见期，不另行调用 YouTube。仅对证据完整且明确由新系统自动排除的视频按新版规则复核。人工驳回、下架、删除及无法判明来源的历史驳回均不会自动恢复。

英文剧场的「应用频道扩充建议」会保留已有关键词并补足至最多 30 组，检查间隔如为 24 小时则建议改为 12 小时。保存后，近 7 天有合格新片的频道按基础间隔减半检查（向下取整，最短 1 小时）。连续 3 轮无更新且收录满 3 天、近 7 天无合格更新的英文频道，检查间隔至少 48 小时。自最近合格更新（无更新按收录时间）满 14 天则至少 72 小时。英文定时发现每 3 小时按固定时段轮换，计划每天 28 次视频搜索、4 次频道搜索。低产英文频道在规则升级后分批回看近 7 天，每个太平洋配额日最多安排 20 个回扫任务、使用 100 次资料请求。

搜索和资料请求分账，分别受配置预算和项目上限约束。未配置项目上限时按 100 次搜索和 10,000 次资料请求限制。预留 10% 供交互。双剧场均启用且预算不少于 10 时，中文和英文后台搜索分别保障 25%、40%，资料分别保障 45%、30%，剩余份额共享。停用剧场释放保留份额。状态核验和回扫消耗同一资料预算。

资源榜单按北京时间、分剧场统计。今日新发现按视频去重，今日有效入库只计当日入库且仍在架的视频，今日自动排除合并采集和复核记录并按最后结果去重。跨天重复发现不计新增，未决记录区分核验中和已结束未入库。当日首次发现与当日首次入库按不同时间计算，下架、撤显和跨天入库会造成差异。规则排除按剧场和规则版本去重，缺失来源资料等临时排除可在 24 小时后重查。优先核验未决和久未检查的视频，双剧场合计每日最多 120 次统计请求。确认不公开、上传失败或连续两次完整响应均缺失才撤显。原片重新公开后，可用链接显式重验，仍需满足当前规则。资源榜单默认只看客户端可见资源，可切换全库已发布历史。「原片发布近 30 天」按 YouTube 发布时间筛选。客户端可见库存不再按首次入库时间过期，仍须已上架、来源可用且频道未隐藏，不受榜单关键词或天数筛选影响。新版通过请求头 `X-VideoHub-Catalog-Lease: rolling-v1` 协商五分钟展示租期，旧客户端沿用原 168 小时窗口。此前入库、今日上架的视频计入「采集任务」的历史补上架数量。

在管理台的热点视频库设置中保存 YouTube Data API 凭据并执行验证。已通过审核的账号在 PowerTokens 开户，绑卡后同步有效期。桌面用个人 Key 直连模型服务。管理员可在用户详情查看余额和流水、登记积分，在「积分充值单」里处理原单退款。余额由 PowerTokens 提供，服务端对同一会员的余额读请求复用十秒内的回执，充值、退款及授权变更会清理对应缓存。

若退款核销结果与原凭据冲突，系统暂停重复提交并继续核对中转状态。中转暂时查无此单或仍在冻结时，不要再次转账。待中转提供明确终态后，超管可在原单登记人工核对凭据，服务将复查归属、收据、金额和终态。无法确认时保留原单，联系中转核账。

「运行与安全」区分最近巡检完成时间与最近正常核对时间。无自动任务时不会刷新正常核对时间。巡检分批轮转处理撤权、充值、退款、关户与其他授权同步。停机时中断未接收完的安装包，优先等待在途业务和审计落库。

迁移 `0006` 移除本地赠分和计价表，保留账号、卡密、设备与管理设置。PowerTokens 未配置时，本地审核、登录与卡密激活仍可完成。

## 构建与验收

```sh
npm run build
npx playwright install --with-deps chromium
npm test
```

构建产物在 `dist/`，包括独立 ES 模块 `server.mjs` 和 `cli.mjs`、SQL 迁移及 `admin/` 浏览器资源。可用 `node dist/server.mjs` 启动。集成测试使用真实 PostgreSQL 17、一次性数据库及本地 HTTPS/SMTP 夹具。默认自动启动测试用 Docker PG。指定 `YOUTUBE_TEST_DATABASE_URL` 则使用隔离 PostgreSQL 实例，测试账户需能创建临时数据库、角色并切换角色进行恢复演练（建议用一次性实例的初始管理员）。备份/恢复回归需要可执行的 PostgreSQL 17 客户端工具。在仓根运行 `npm run check:contracts` 校验两端共享夹具。

## Linux 生产部署

`deploy/compose.yaml` 启动数据库和只读应用容器。应用监听主机回环端口，通过共享 Unix socket 使用 peer 身份连接数据库。宿主 Nginx 的 TLS 反向代理模板见 [nginx.conf](deploy/nginx.conf)。模板覆盖可信的协议和来源 IP 请求头。如需在管理台查看或操作宿主证书，发布时按[证书管理上线接入](docs/certificates.md)配置。原生安装可使用 [systemd 单元](deploy/videobuddy-youtube.service)，将 dist 部署至单元声明的工作目录，配置相应运行账号与数据库。

在 `server/` 设置 `POSTGRES_PASSWORD`、`YOUTUBE_ORIGIN`、`YOUTUBE_CSRF_SECRET`、`YOUTUBE_SECRETS_DIR` 及所需外部接口参数。将生产密钥文件放在仅授权账号可读的目录中，配置中的文件路径使用容器内 `/run/secrets/`。首次空库启动执行以下步骤。

```sh
docker compose -f deploy/compose.yaml up -d --wait postgres
docker compose -f deploy/compose.yaml build app
owner_url='postgresql://vb_owner@localhost/youtube?host=/var/run/postgresql'
docker compose -f deploy/compose.yaml run --rm -T --no-deps --user 1:1 -e DATABASE_URL="$owner_url" app node dist/cli.mjs migrate
read -rs -p '初始化超管密码 ' admin_password
printf '%s\n' "$admin_password" | docker compose -f deploy/compose.yaml run --rm -T --no-deps app node dist/cli.mjs bootstrap-admin
unset admin_password
docker compose -f deploy/compose.yaml up -d app
```

迁移账号拥有业务 schema，运行账号拥有业务表 DML。显式重置密码可在 `bootstrap-admin` 后追加 `--reset`，会注销已有管理会话。备份使用 `node dist/cli.mjs backup <新文件>`，以迁移账号执行，并为容器挂载独立可写备份目录。升级至 0007 时先停旧进程并等待在途请求结束，备份数据库，再执行迁移并启动新版本。0007 会取消旧规则生成的未决任务，保留历史裁决和当日配额，清理小说视频。

## 2.0 发行与运维

最新数据库迁移为 0014。发布前按[上线与回退](docs/release.md)核对数据库恢复、更新公钥、代理下载路径和备份。管理台「客户端版本」可上传、发布和撤回 Windows x64 版本。「运行与安全」提供系统状态、两步验证、恢复码和最近操作记录。使用 `/ready` 检查迁移完整性，`/health` 保留轻量数据库连通性检查。
