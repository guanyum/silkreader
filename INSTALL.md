# 安装 Silk Reader

## 环境与启动

在 macOS 上用 Node.js 24.20.0 验证。启动脚本支持 Node.js 24.x 和 POSIX shell。分发包包含运行库，无需 npm 或额外数据库。小宇宙扫码需要本机安装 Chrome 或 Chromium。YouTube 账号授权示例和 Shorts 辅助识别使用 Python 3。GitHub 的 Source code 归档需要先[从源码构建](#从源码构建)。

1. 从 [README 的下载入口](README.md)取得分发包，按 Release 公布的 SHA-256 核对文件。
2. 解压后进入目录，运行 `./start.sh`。脚本先验证 Node.js、内置 SQLite、依赖和目录写入权限。通过后才会打开业务库，自动建表和索引。
3. 等终端打印访问地址后打开 [本机阅读器](http://127.0.0.1:3000)。端口被占用时可用 `SERVER_PORT=3100 ./start.sh`，后续使用同一地址和端口。正常停止用 Ctrl+C。

安装向导不提供登录保护。启动器只监听本机回环地址，请勿直接将服务暴露到公网。

## 第一次采集

1. **验证模型**。选择 DeepSeek，填写 API Key，或选择 ChatGPT，按向导完成授权并回填完整回调地址。二选一，验证时会发出模型请求。不要向他人分享回调地址。
2. **确认分类**。可保留默认分类，之后在设置中调整。
3. **创建实例**。点「添加实例」，选择所需平台和「与 Server 同机」，填入启动器打印的地址。为每个实例分别下载配置，妥善保管令牌。按下表命名并保存至数据目录。只配置你要使用的平台。
4. **填写配置并连接**。保留下载文件中的服务地址和令牌。按下表补充所需凭据，权限设为 `0600`。在运行服务的终端按 Ctrl+C，重新运行 `./start.sh`。回到设置确认实例在线。
5. **启用并验证**。从下表选择至少一个来源，确认数据源后开始首次采集。至少一个来源检查成功即可进入时间线。新增数为零时，可在「抓取记录」确认任务结果。以后从「设置 → 订阅采集」添加实例，重复第 3 至 5 步。

| 平台与文件名 | 重启前准备 | 连接后操作 |
| --- | --- | --- |
| X API · `x-api.env` | 仅需原下载文件 | 在「配置 X 应用」完成下方授权，再启用「我的关注」或添加列表、作者 |
| YouTube · `youtube-api.env` | 填写 `COLLECTOR_YOUTUBE_API_KEY`，同步账号另按[授权手册](YOUTUBE.md)配置只读 OAuth | 添加频道或查看账号订阅 |
| 小宇宙 · `xyz.env` | 手动订阅无需登录。扫码同步请去掉 `COLLECTOR_XYZ_CHROMIUM_PATH` 行开头的 `#`，填入本机浏览器可执行文件的绝对路径 | 添加节目，或在账号订阅下使用本人账号扫码 |

例如，保存第一个 X API 实例的配置。请根据实际文件名、平台和编号调整，不要覆盖其他实例的配置。

```sh
file="$HOME/Downloads/silk-x-api-4.env"
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
mkdir -p "$data"
install -m 600 "$file" "$data/x-api.env"
```

**X 应用授权**。在自己的 X 开发者应用启用 OAuth 2.0 用户授权，登记页面显示的完整回调地址。同机默认端口下可用 `http://127.0.0.1:3000/oauth/x/callback`。所需权限为 `tweet.read users.read list.read offline.access`。填入 Client ID，公开客户端可留空 Client Secret，机密客户端需填写。保存后完成授权并确认绑定。

**小宇宙浏览器**。macOS 的 Chrome 示例为 `COLLECTOR_XYZ_CHROMIUM_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"`。浏览器本体不随包分发。请在有权使用网页会话和订阅数据的前提下连接。

## 数据与故障排查

X 定时采集会按用户 ID 批量补查缺失的作者资料。单条原帖或作者仍不可用时，抓取记录显示原因，当前来源保留待补事件 ID。后续正常采集时每轮最多补查 20 条，四次等待时间依次至少为 15 分钟、1 小时、6 小时、24 小时。仍不可用时停止自动补查。暂停后重新启用来源会重置进度并清理旧的待补记录。

在「设置 → 订阅采集 → X API」启停我的关注、添加 List 或作者并管理来源分类。暂停实例后可查阅已有订阅。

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
| 小宇宙登录状态 | 数据目录下的 `xyz/account.json` | `COLLECTOR_XYZ_STATE_DIR` 指定目录 |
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

源码本地构建显示产品版本。分发包的构建提交号来自正式打包时的公开源码提交。
