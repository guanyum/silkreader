# 安装 Silk Reader

## 环境与启动

在 macOS 上用 Node.js 24.20.0 验证。启动脚本支持 Node.js 24.x 和 POSIX shell。分发包包含运行库，无需 npm 或额外数据库。小宇宙扫码需要本机安装 Chrome 或 Chromium。YouTube 账号授权示例和 Shorts 辅助识别使用 Python 3。GitHub 的 Source code 归档需要先[从源码构建](#从源码构建)。

1. 从 [README 的下载入口](README.md)取得分发包，按 Release 公布的 SHA-256 核对文件。
2. 解压后进入目录，运行 `./start.sh`。脚本先验证 Node.js、内置 SQLite、依赖和目录写入权限。通过后才会打开业务库，自动建表和索引。
3. 等终端打印访问地址后打开 [本机阅读器](http://127.0.0.1:3000)。端口被占用时可用 `SERVER_PORT=3100 ./start.sh`，后续使用同一地址和端口。正常停止用 Ctrl+C。

安装向导不提供登录保护。启动器只监听本机回环地址，请勿直接将服务暴露到公网。

## 第一次采集

1. **选择语言并验证模型**。页面语言和翻译目标各有 15 种选择，新安装优先匹配浏览器语言，找不到匹配时使用英语。之后仍可在「设置 → 系统」分别修改。选择「OpenAI 官方 API」或「DeepSeek 官方」并填写相应的 API Key，也可选择「ChatGPT 订阅」并按向导完成授权，回填完整回调地址。OpenAI 官方 API 预填 `gpt-6-luna` 和 Low，支持自定义模型 ID 和思考强度。验证时会发出模型请求，成功后在服务端加密保存密钥。不要向他人分享回调地址。
2. **确认分类**。可保留默认分类，之后在设置中调整。
3. **创建实例**。点「添加实例」，选择所需平台和「与 Server 同机」，填入启动器打印的地址。为每个实例分别下载配置，妥善保管令牌。按下表命名并保存至数据目录。只配置你要使用的平台。
4. **填写配置并连接**。保留下载文件中的服务地址和令牌。按下表补充所需凭据，权限设为 `0600`。在运行服务的终端按 Ctrl+C，重新运行 `./start.sh`。回到设置确认实例在线。
5. **启用并验证**。从下表选择至少一个来源，确认数据源后开始首次采集。至少一个来源检查成功即可进入时间线。新增数为零时，可在「抓取记录」确认任务结果。以后从「设置 → 订阅采集」添加实例，重复第 3 至 5 步。

| 平台与文件名 | 重启前准备 | 连接后操作 |
| --- | --- | --- |
| X API · `x-api.env` | 仅需原下载文件 | 在「配置 X 应用」完成下方授权，再启用「我的关注」或添加列表、作者 |
| YouTube · `youtube-api.env` | 填写 `COLLECTOR_YOUTUBE_API_KEY`，同步账号另按[授权手册](YOUTUBE.md)配置只读 OAuth | 添加频道或查看账号订阅 |
| 小宇宙 · `xyz.env` | 手动订阅无需登录。扫码同步请去掉 `COLLECTOR_XYZ_CHROMIUM_PATH` 行开头的 `#`，填入本机浏览器可执行文件的绝对路径 | 添加节目，或在账号订阅下使用本人账号扫码 |

启动器默认每个平台读取一份同机配置。另开终端保存配置，若启动 Server 时设置了 `SILK_DATA_DIR`，在这里也要设为相同的绝对路径。下面以第一个 X API 实例为例，按实际文件名、平台和编号调整。出现 `EEXIST` 表示目标已存在，原文件已保留。请先核对所属实例。

```sh
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
node -e '
  const fs = require("node:fs")
  const [source, target] = process.argv.slice(1)
  const config = fs.readFileSync(source)
  fs.mkdirSync(require("node:path").dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, config, { flag: "wx", mode: 0o600 })
' "$HOME/Downloads/silk-x-api-4.env" "$data/x-api.env"
```

**X 应用授权**。在自己的 X 开发者应用启用 OAuth 2.0 用户授权，登记页面显示的完整回调地址。同机默认端口下可用 `http://127.0.0.1:3000/oauth/x/callback`。所需权限为 `tweet.read users.read list.read offline.access`。填入 Client ID，公开客户端可留空 Client Secret，机密客户端需填写。保存后完成授权并确认绑定。

**小宇宙浏览器**。macOS 的 Chrome 示例为 `COLLECTOR_XYZ_CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`。浏览器本体不随包分发。请在有权使用网页会话和订阅数据的前提下连接。

**异机安装**。先准备采集机可访问的受限 HTTPS 入口。X 还需要支持 WSS。按 [README](README.md) 安装步骤的 B 部分，在另一台设备上使用同版本发行包。每个实例单独运行，分别保存配置和状态。默认情况下，异机 X 在采集器工作目录的 `data/` 保存账号，YouTube 使用 `youtube.sqlite`，小宇宙使用下载配置中指定的 `./state/`。重启时回到原工作目录。备份时别漏掉采集机。

## 管理主动订阅

在作者、频道或节目页，点「订阅」可建立 Silk 内的手动订阅。多个实例可用时，选择本次要操作的实例。只要一个实例启用了该作者的主动订阅，页面就显示「已订阅」。仅通过关注流、列表或账号同步收录时，仍显示「订阅」。

- 首次手动订阅 YouTube 频道需要选择分类，每个实例最多手动订阅 100 个频道。恢复已暂停的手动订阅不会重复占用名额。
- YouTube 和小宇宙的暂停与屏蔽共用一个开关。订阅已屏蔽的频道或节目时，确认后才解除屏蔽。X 作者屏蔽独立管理。订阅操作不会开启已暂停的采集器。
- 点「已订阅」可以确认取消选中实例的手动订阅。账号订阅与手动订阅可以同时存在，同一个实例只采集一份。取消手动订阅后，已有的账号订阅仍可继续采集。操作不会改动原平台上的关注关系。

## 数据与故障排查

**启动时跳过某个采集器。** 启动器会在终端指出配置有误的平台和原因。Server 和其他配置正确的采集器仍会启动。按提示检查对应的 `.env` 文件或环境变量，例如文件权限是否为 `0600`、YouTube 是否填写了 `COLLECTOR_YOUTUBE_API_KEY`。修正后按 Ctrl+C 停止启动器，使用原启动参数重新运行 `./start.sh`，在「设置 → 订阅采集」确认实例在线。

**启动时提示实例地址与当前 Server 不一致。** 先核对数据目录、实例和端口。若只是忘记了启动参数，用原来的端口重启，例如 `SERVER_PORT=3100 ./start.sh`。如果确认要更换端口，停止服务，保留原令牌，仅将这个 Server 对应的各份同机配置中的 `SILK_SERVER_URL` 更新为启动器提示的地址，再用新端口启动。环境变量方式也要同步修改。使用 X 时检查开发者应用登记的回调地址。仅从未连接过的实例能重新生成配置。

**同机采集器退出后自动重启。** 只要启动器还在运行，YouTube 或小宇宙采集器退出后就会自动重启，即使该进程正常退出也是如此。连续退出时，重试间隔逐步延长，最长 60 秒。按 Ctrl+C 停止启动器会取消后续重试。

**小宇宙登录状态。** 同机状态根目录默认为数据目录下的 `xyz/`，可用 `COLLECTOR_XYZ_STATE_DIR` 指定。每份实例令牌有独立的会话文件。重启原实例时保留原令牌和状态目录。新建或重建的实例请重新扫码，手动订阅节目无需扫码。若原实例使用旧版登录文件，可按[备份与迁移说明](UPGRADE.md)处理。

X 定时采集会按用户 ID 批量补查缺失的作者资料。单条原帖或作者仍不可用时，抓取记录显示原因，当前来源保留待补事件 ID。后续正常采集时每轮最多补查 20 条，四次等待时间依次至少为 15 分钟、1 小时、6 小时、24 小时。仍不可用时停止自动补查。暂停后重新启用来源会重置进度并清理旧的待补记录。

在「设置 → 订阅采集 → X API」启停「我的关注」、添加 List 或作者。可以为「我的关注」和每个 List 分别选择或清空默认分类。

- 在「作者分类」里搜索已收录的作者，点名称查看最近帖子，点头像进入作者页。登记作者不增加定时请求。点「订阅」才会按该作者追新，点「已订阅」可以管理订阅。
- AI 未给出有效分类时，集合内的帖子先用集合默认分类，再用作者默认分类。独立作者、搜索及主动补抓只用作者默认分类兜底。两级都未设置时使用系统默认值。
- 暂停实例后仍可管理已有订阅。已核验身份的作者可以直接订阅，恢复采集时开始追新。新账号需要联网解析，请在实例恢复且冷却结束后添加。
- 在作者、频道或节目页点「补抓更早内容」，每次只抓一页。有多个符合条件的实例时，选择本次使用的实例。空页后可以再次手动尝试。

整页读取遇到网络故障或 5xx，依次等待 1、3、10 分钟重试。连续 20 分钟没有新页即结束本轮。402 表示需核对开发者账户，结束本轮并至少冷却 1 小时。429 按平台给出的恢复时间等待，缺失时等待 15 分钟。授权失效后须重新授权，整页数据无效时结束本轮。异常结束不推进已提交的水位。

默认数据目录为 `~/.local/share/silkreader`，可通过 `SILK_DATA_DIR` 指定。使用同一系统账号和目录重启，才能继续读取数据和授权。

| 内容 | 默认位置 | 覆盖变量 |
|---|---|---|
| 数据库 | 数据目录下的 `silk-reader.sqlite` | `SILK_READER_DB_PATH` |
| 图片缓存 | 数据库旁的 `media-cache/` | `SILK_READER_MEDIA_CACHE_PATH` |
| X 连接文件 | 数据目录下的 `x-api.env` | `SILK_X_API_ENV_FILE` |
| X 账号授权 | 数据目录下的 `x-api/` | `X_API_DATA_DIR` |
| YouTube 连接文件 | 数据目录下的 `youtube-api.env` | `SILK_YOUTUBE_API_ENV_FILE` |
| YouTube 采集记录 | 数据目录下的 `youtube-api/youtube.sqlite` | `SILK_YOUTUBE_DATA_DIR` 指定目录 |
| 小宇宙连接文件 | 数据目录下的 `xyz.env` | `SILK_XYZ_ENV_FILE` |
| 小宇宙登录状态 | 数据目录下的 `xyz/accounts/<实例令牌指纹>/account.json` | `COLLECTOR_XYZ_STATE_DIR` 指定状态根目录 |
| ChatGPT 授权 | 数据目录下的 `chatgpt/session.json` | `SILK_CHATGPT_AUTH_FILE` |
| 模型密钥 | `~/.config/silk-reader/model.key` | `SILK_MODEL_KEY_FILE` |

- 上表路径变量在启动脚本的环境中设置。首次运行没有连接文件或实例令牌时只启动阅读器。实例离线时检查配置文件所在目录、文件权限和服务地址是否匹配，修改后重启。
- 如果提示权限不足，请确认当前账号可在数据库和授权目录创建并删除临时文件。请勿用管理员权限反复启动。
- 若向导重新出现，先停止服务，核对账号和数据目录。不要直接覆盖旧数据，详见[备份说明](UPGRADE.md)。

## 从源码构建

在同一套源码根目录操作。推荐版本见 `.nvmrc`，验证环境为 Node.js 24.20.0、npm 11.5.1、内置 SQLite 3.53.4。Server、X API 和小宇宙分别使用对应的依赖锁文件，YouTube 使用 Node.js 内置库。仅通过 Git 克隆时需要 Git。

```sh
(cd collector-xyz && npm ci --ignore-scripts --omit=optional)
(cd server && npm ci && npm run build && SILK_TEST_BUILD=1 npm test)
(cd collector-x-api && npm ci && npm test)
node --test test/*.test.mjs
./start.sh
```

默认构建和发行包不会发送页面诊断事件。只有同站网关已配置接收 `POST /__reader_trace` 并返回 204 时，才可在 `server/` 中运行 `SILK_READER_TRACE=1 npm run build` 开启诊断。启用后，浏览器向同站发送页面、刷新和手势事件，可能包含帖子组 ID、滚动位置和手势距离，并为同站 API 请求添加临时页面标识 `X-Silk-Page-Id`。取消该变量并重新构建即可关闭。

源码本地构建显示产品版本。分发包的构建提交号来自正式打包时的公开源码提交。
