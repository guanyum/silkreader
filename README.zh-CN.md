# Silk Reader

[English](README.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md) · [Español](README.es.md) · [Deutsch](README.de.md)

Silk Reader 是一款自托管阅读器，把 **X 帖子、YouTube 视频和小宇宙播客** 汇集到同一条时间线。选好作者、频道和节目，Silk 就会定时检查更新。

- **快速补读。** 只看最近一天的未读内容，选 6–10 分，再按分数从高到低读。浏览时自动标记已读，减少重复阅读。
- **跟进讨论。** 切到「引用」，把原帖和跟帖放在一起读。外文可以直接在帖内翻译，有疑问就问 AI。
- **按场景挑内容。** 通勤时筛出播客，把长视频存到「稍后再看」。收藏的帖子可以按关键词找回。

![桌面时间线，按未读、评分和日期筛选，左侧可切换分类](assets/desktop.png)

<details>
<summary>查看手机时间线（两张截图均为示例数据）</summary>

<img src="assets/mobile.png" width="340" alt="手机上的单列时间线和分类筛选">

</details>

## 架构

![X、YouTube 和小宇宙的独立采集器把更新发给 Silk Server，汇入浏览器中的同一条时间线。采集器与服务端可同机、跨机或异地部署。](assets/architecture.zh-CN.svg)

采集器向平台查询更新，服务端把内容和阅读状态存入 SQLite。分类、评分、翻译和问答可分别指定模型。播放音视频时，浏览器会访问媒体服务。

## 安装

请先阅读[数据规范与隐私](#数据规范与隐私)。安装需要 Node.js 24、一个可用模型（OpenAI 或 DeepSeek 的 API Key，或 ChatGPT 订阅授权）和至少一个订阅源。平台和模型服务可能收费。

**复制给编程助手**

> 请按 <https://github.com/guanyum/silkreader> 的说明在本机安装 Silk Reader。优先使用正式发行包，若尚未发布，按 feature/v0.9.0 分支的中文 README 从源码构建。保留已有数据，只监听 127.0.0.1。给我初始化地址，等我输入密钥并完成授权，再帮我接通一个来源，核对首次抓取记录。

<details>
<summary>手动从源码安装</summary>

准备 Git、npm 和 POSIX Shell。使用有仓库访问权限的账号运行以下命令。

```sh
git clone --single-branch --branch feature/v0.9.0 https://github.com/guanyum/silkreader.git
cd silkreader
npm ci --prefix collector-xyz --ignore-scripts --omit=optional
npm ci --prefix collector-x-api
npm ci --prefix server
npm run build --prefix server
./start.sh
```

</details>

<details>
<summary>正式发行后，从安装包启动</summary>

阅读[隐私说明](PRIVACY.md)，下载 [Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz)，按发行说明校验文件的 SHA-256。未发布时请从源码安装。

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

</details>

打开终端显示的本机地址。初始化向导没有登录保护，请勿直接暴露到公网。

1. 分别选择界面语言和翻译目标，验证模型，确认分类。
2. 添加采集器，下载实例配置，保留服务地址和令牌，文件权限设为 `0600`。
   - **与 Server 同机**　使用启动器打印的本机地址。配置按下表命名，保存到 `~/.local/share/silkreader/`，按 Ctrl+C 停止后再运行 `./start.sh`。
   - **另一台设备**　先通过内网或 VPN 为 Server 配置受限的 HTTPS 入口，使用 X 时还需支持 WSS。填写采集机能访问的地址，将配置放在采集机上，按页面提示启动采集器。
3. 实例上线后完成授权，启用一个来源。到「抓取记录」确认检查成功，即使新增为零也能进入时间线。

| 来源 | 配置文件 | 订阅方式 |
| --- | --- | --- |
| X | `x-api.env` | 用自己的 X 应用完成 OAuth 2.0 授权，选择「我的关注」、列表或单个作者。 |
| YouTube | `youtube-api.env` | 重启前填入 `COLLECTOR_YOUTUBE_API_KEY`，上线后添加频道。同步账号订阅还需[只读授权](YOUTUBE.md)。 |
| 小宇宙 | `xyz.env` | 直接添加节目无需登录。同步账号订阅需配置 Chrome 或 Chromium 的路径并扫码。 |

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
- **什么会发到外部？** 模型服务可能收到帖子正文、引用、链接和提问。联网搜索会发送查询词。原站和播放器可能获取 IP 地址、读写 Cookie 或展示广告。
- **启用远程访问后呢？** 使用上述方案时，Cloudflare 会处理登录身份和经隧道转发的请求。请妥善保管隧道令牌。
- **可以怎样使用？** 仅访问获准内容，遵守版权、访问限额、[X 开发者政策](https://docs.x.com/developer-terms/policy)和[小宇宙协议](https://post.xiaoyuzhoufm.com/podcast-agreement/)。不得用 X 内容训练基础模型。Silk 使用 YouTube API 服务，使用相关功能即表示同意 [YouTube 服务条款](https://www.youtube.com/t/terms)。请阅读 [Google 隐私政策](https://policies.google.com/privacy)。
- **如何停止和删除？** 在「设置 → 订阅采集」暂停采集，到 [Google](https://myaccount.google.com/permissions)、[X](https://x.com/settings/connected_apps) 或相应平台撤销授权。历史数据会保留到主动删除。彻底清空个人实例时，先停服，再清理该实例的数据、凭据、浏览器存储和备份。使用他人部署的实例时，请私下联系部署者申请删除。

**升级前**，请停止全部进程，备份数据目录和模型密钥 `~/.config/silk-reader/model.key`，并核对[支持的升级路径](UPGRADE.md)。

[MIT 许可证](LICENSE)仅适用于软件。另见[第三方许可声明](THIRD_PARTY_NOTICES)。
