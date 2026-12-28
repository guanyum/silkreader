# Silk Reader

**走出茧房，丝般顺滑。**

[English](README.md) · **[简体中文](README.zh-CN.md)** · [日本語](README.ja.md) · [Español](README.es.md) · [العربية](README.ar.md) · [Português](README.pt.md) · [हिन्दी](README.hi.md) · [Bahasa Indonesia](README.id.md) · [Tiếng Việt](README.vi.md) · [ไทย](README.th.md) · [한국어](README.ko.md) · [Türkçe](README.tr.md) · [فارسی](README.fa.md) · [Français](README.fr.md) · [Deutsch](README.de.md)

Silk Reader 是一款自托管阅读器。订阅 X 作者、YouTube 频道和小宇宙节目后，Silk 会定时检查更新。

https://github.com/user-attachments/assets/634be8d6-6d21-4dd6-8144-0afe34953f09

[▶ 观看中文演示 · 2 分钟](assets/demo.zh-CN.mp4)

- **高分内容优先。** 筛出最近一天的未读内容，只看 6–10 分，按分数从高到低读。浏览时自动标记已读，减少重复阅读。
- **按分类挑选内容。** 通勤时选「AI」，看 X 上的最新资讯。健身时切到「金融」，看 YouTube 上的长视频。
- **跟进讨论。** 切到「引用」，把原帖和跟帖放在一起读。外文可以直接在帖内翻译，有疑问就问 AI。
- **收藏与稍后再看。** 没空看的视频先存到「稍后再看」，收藏的文章可以按关键词找回。

**界面和翻译目标均支持 15 种语言**，可分别设置。首次安装时优先匹配浏览器语言，未匹配时使用英语。之后可在「设置 → 系统」切换。

<details>
<summary>查看全部支持的语言</summary>

简体中文、英语、日语、韩语、法语、德语、西班牙语、葡萄牙语、阿拉伯语、波斯语、土耳其语、印地语、印度尼西亚语、越南语、泰语。

</details>

![桌面时间线，按未读、评分和日期筛选，左侧可切换分类](assets/desktop.png)

<details>
<summary>查看手机时间线（两张截图均为示例数据）</summary>

<img src="assets/mobile.png" width="340" alt="手机上的单列时间线和分类筛选">

</details>

## 架构

![X、YouTube 和小宇宙的独立采集器把更新发给 Silk Server，汇入浏览器中的同一条时间线。采集器与服务端可同机、跨机或异地部署。](assets/architecture.zh-CN.svg)

采集器向平台查询更新，服务端把内容和阅读状态存入 SQLite。分类、评分、翻译和问答可分别指定模型。播放音视频时，浏览器会访问媒体服务。

## 安装

先启动 **Server**，再在浏览器中创建实例、下载配置，最后用这份配置启动 **Collector（采集器）**。只需接入一个平台就能开始阅读。

![启动 Server 后，按向导连接模型、确认分类并添加实例。选择同机或另一台设备启动采集器，在线后添加订阅并开始首次采集。](assets/install.zh-CN.svg)

准备 Node.js 24 和 POSIX Shell。模型可选 ChatGPT 订阅、OpenAI 官方 API 或 DeepSeek 官方 API。平台和模型服务可能收费。安装前请阅读[数据规范与隐私](#数据规范与隐私)和[隐私说明](PRIVACY.md)。

<details>
<summary>复制给编程助手安装</summary>

> 请从 https://github.com/guanyum/silkreader 的 Releases 页面下载 Silk Reader 正式发行包，核对 SHA-256。若没有正式发行包，请停下并告诉我。保留已有数据，只在本机启动 Server。给我初始化地址，等我验证模型、确认分类、创建实例并下载配置。按我选择的位置启动采集器，再帮我确认实例在线和首次采集结果。密钥和授权信息由我填写。

</details>

### 先启动 Server

下载 [Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz)，按 [Release 页面](https://github.com/guanyum/silkreader/releases)公布的 SHA-256 核对文件。发行包已包含三个采集器和运行依赖。

在下载目录运行以下命令。

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

保持终端运行，在本机浏览器打开终端显示的地址，默认是 `http://127.0.0.1:3000`。初始化向导没有登录保护，请勿直接暴露到公网。

### 第 1 步 · 连接 AI 模型

分别选择界面语言和翻译目标语言。使用 ChatGPT 订阅时，按提示授权并粘贴完整回调地址。使用 OpenAI 或 DeepSeek 官方 API 时，填入对应的 API Key。点击「验证连接」。

<img src="assets/setup.zh-CN.png" width="350" alt="首次打开 Silk Reader 的四步初始化向导，第 1 步选择语言和 AI 模型">

### 第 2 步 · 确认阅读分类

可以沿用推荐分类，也可以改名、排序或增删。例如，把「投资」改名为「金融」。点击「确认分类」。

### 第 3 步 · 订阅第一条来源

**先创建实例。** 点击「添加实例」，选择平台和安装位置，填入采集器能访问的 Server 地址。

- **A · 与 Server 同机**　填写终端打印的本机地址。
- **B · 另一台设备**　先通过内网或 VPN 为 Server 配置受限的 HTTPS 入口，再填写采集机可访问的 HTTPS 地址。X 采集器还需要支持 WebSocket（WSS）。

<img src="assets/instance.zh-CN.png" width="350" alt="添加 YouTube 实例时选择与 Server 同机或另一台设备，并填写 Server 地址">

点击「创建实例并获取配置」→「下载实例配置文件」。每个实例使用自己的配置文件。保留其中的服务地址和令牌，按所选平台补充配置。

| 平台 | 启动前准备 |
| --- | --- |
| X | 保留下载的配置，实例在线后再授权。 |
| YouTube | 填写 `COLLECTOR_YOUTUBE_API_KEY`。同步账号订阅还需[只读授权](YOUTUBE.md)。安装 Python 3 可辅助识别 Shorts。 |
| 小宇宙 | 手动添加节目无需登录。要扫码同步订阅，去掉 `COLLECTOR_XYZ_CHROMIUM_PATH` 行首的 `#`，填入 Chrome 或 Chromium 的可执行文件路径。 |

**再启动采集器。** 按安装位置选择 A 或 B。下方示例使用 YouTube，请将 `silk-youtube-api-4.env` 换成实际下载的文件名，目录按平台选择。

| 平台 | A · 同机配置文件名 | B · 采集机目录 |
| --- | --- | --- |
| X | `x-api.env` | `collector-x-api/` |
| YouTube | `youtube-api.env` | `collector-youtube-api/` |
| 小宇宙 | `xyz.env` | `collector-xyz/` |

#### A · 与 Server 同机

启动器默认每个平台读取一份同机配置。另开终端，按 A 列命名。若启动 Server 时设置了 `SILK_DATA_DIR`，请在新终端也设为相同的绝对路径。若提示 `EEXIST`，原文件已保留，请先核对所属实例。

```sh
data="${SILK_DATA_DIR:-$HOME/.local/share/silkreader}"
node -e '
  const fs = require("node:fs")
  const [source, target] = process.argv.slice(1)
  const config = fs.readFileSync(source)
  fs.mkdirSync(require("node:path").dirname(target), { recursive: true, mode: 0o700 })
  fs.writeFileSync(target, config, { flag: "wx", mode: 0o600 })
' "$HOME/Downloads/silk-youtube-api-4.env" "$data/youtube-api.env"
```

在运行 Server 的终端按 Ctrl+C，再运行 `./start.sh`，然后刷新向导页面。如果某个平台配置有误，启动器会在终端报错并跳过该采集器。Server 和其他配置正确的采集器仍会启动。修正配置后按上述步骤重启。

只要启动器还在运行，YouTube 或小宇宙采集器退出后就会自动重启。连续退出时，重试间隔逐步延长，最长 60 秒。按 Ctrl+C 停止启动器会取消后续重试。

#### B · 另一台设备

保持原机器上的 Server 运行。在采集机上安装 Node.js 24，解压同一版本的发行包。把配置文件安全地传到采集机，放进上表 B 列对应的目录，保留下载时的文件名。同一平台的多个实例应分别解压到不同目录，避免共用数据。

在采集机上进入解压后的 Silk Reader 目录，运行以下命令。

```sh
cd collector-youtube-api
chmod 600 silk-youtube-api-4.env
node --env-file=silk-youtube-api-4.env service.mjs
```

保持这个终端运行。采集机只需运行选定的采集器，无需再启动 Server。

#### 实例在线后添加订阅

回到浏览器中的第 3 步，按所选平台完成配置。

- **X**　点击「配置 X 应用」，用自己的 X 应用完成 OAuth 2.0 授权，选择「我的关注」、列表或单个作者。
- **YouTube**　添加频道并选择分类，或使用已授权的账号订阅。
- **小宇宙**　直接添加节目，或扫码同步账号订阅。

启用至少一项订阅后，点击「确认数据源」。

### 第 4 步 · 开始首次采集

核对模型、分类和来源，点击「开始首次采集」。至少一项订阅检查成功后，点击「进入 Silk」。即使没有新增内容，也可以在「抓取记录」中查看检查结果。

<details>
<summary>可选：用 Cloudflare Tunnel 和 Zero Trust 在手机上远程阅读</summary>

只在本机阅读可以跳过。远程阅读时，**Access 验证身份，Tunnel 转发请求**。浏览器使用公开域名，Server 仍只监听本机，无需对公网开放 3000 端口。

1. **先限制访问。** 在 Cloudflare Zero Trust 的「Access controls → Applications」创建[自托管应用](https://developers.cloudflare.com/cloudflare-one/access-controls/applications/http-apps/self-hosted-public-app/)。选择已接入 Cloudflare 的专用子域名（如 `silk.example.com`），路径留空，保护整个站点。添加 Allow 策略，只允许自己的邮箱，可用[邮箱验证码](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/)登录。
2. **再连接本机。** 在「Networking → Tunnels」[创建隧道](https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/get-started/create-remote-tunnel/)，按提示在 Server 所在机器运行 `cloudflared`。在「Routes → Add route → Published application」把同一域名指向 `http://127.0.0.1:3000`（端口以启动器输出为准），启用 **Protect with Access** 并选择上一步的应用。
3. **验证访问范围。** 用手机无痕窗口打开首页和 `/api/version`，未登录时都应要求认证或拒绝访问。用获准邮箱登录后，确认能打开时间线。若未登录就能看到内容，请先停用该路由，检查 Access 策略。

**采集器仍用原连接地址。** 同机用本机地址，异地用私网 HTTPS 地址。Silk 实例令牌不能代替浏览器登录，采集器也未内置 [Access 服务令牌](https://developers.cloudflare.com/cloudflare-one/access-controls/service-credentials/service-tokens/)支持。请勿为此放行整个 `/api/*`。

</details>

## 数据规范与隐私

- **本机保存什么？** 部署设备保存订阅、帖子、媒体信息、已读状态、收藏、译文和凭据。浏览器保存筛选和播放偏好。请勿分享密钥、授权回调链接或数据库。
- **启用远程访问后呢？** 使用上述方案时，Cloudflare 会处理登录身份和经隧道转发的请求。请妥善保管隧道令牌。
- **可以怎样使用？** 仅访问获准内容，遵守版权、访问限额、[X 开发者政策](https://docs.x.com/developer-terms/policy)和[小宇宙协议](https://post.xiaoyuzhoufm.com/podcast-agreement/)。不得用 X 内容训练基础模型。Silk 使用 YouTube API 服务，使用相关功能即表示同意 [YouTube 服务条款](https://www.youtube.com/t/terms)。请阅读 [Google 隐私政策](https://policies.google.com/privacy)。
- **如何停止和删除？** 在「设置 → 订阅采集」暂停采集，到 [Google](https://myaccount.google.com/permissions)、[X](https://x.com/settings/connected_apps) 或相应平台撤销授权。历史数据会保留到主动删除。彻底清空个人实例时，先停服，再清理该实例的数据、凭据、浏览器存储和备份。使用他人部署的实例时，请私下联系部署者申请删除。

[MIT 许可证](LICENSE)仅适用于软件。另见[第三方许可声明](THIRD_PARTY_NOTICES)。
