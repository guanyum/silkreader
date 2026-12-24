# Silk Reader

将 X、YouTube 和小宇宙的更新放在一条时间线上。按分类和评分挑选帖子，读原文和译文，观看视频，收听播客，也可以收藏起来稍后继续。

## 使用须知

Silk Reader 是独立开发的自托管阅读器，与各数据源平台无隶属或背书关系。请遵守适用法律和各平台协议，仅用本人有权使用的账号和凭据访问获准内容。请勿绕过登录、付费、访问频率或配额限制，不得恶意批量采集、干扰服务、跟踪监控他人、侵犯隐私，或未经授权复制、传播、出售内容。

MIT 许可适用于软件，不授予第三方数据、内容、商标或接口的使用权。部署者负责核实适用的权限和数据处理要求。使用 YouTube 功能即表示同意 [YouTube 服务条款](https://www.youtube.com/t/terms)。下载前请阅读[隐私说明、数据流向及撤权方法](PRIVACY.md)、[X 开发者协议](https://docs.x.com/developer-terms/agreement)、[YouTube 开发者政策](https://developers.google.com/youtube/terms/developer-policies)和[小宇宙服务协议](https://post.xiaoyuzhoufm.com/podcast-agreement/)。

## 安装

下载下方安装包，按发行说明中的 SHA-256 校验文件。首次安装请使用空数据目录。仓库为私有时，请先登录有访问权限的 GitHub 账号。

**[下载 Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz)**

[安装与账号配置](INSTALL.md) · [升级与备份](UPGRADE.md) · [从源码构建](INSTALL.md#从源码构建)

![桌面端按分类筛选的双栏时间线](assets/desktop.png)

<details>
<summary>查看手机时间线</summary>

<img src="assets/mobile.png" width="390" alt="手机端同一组帖子和译文">

</details>

截图中的账号、帖子和插图均为示例数据。

## 开始阅读

准备 Node.js 24 和可用的 DeepSeek API Key 或 ChatGPT 授权。按需选择至少一个采集器。分发包已包含网页、Server、三个采集器及其运行库。平台及模型服务可能收费。

| 来源 | 可以订阅 | 需要准备 |
| --- | --- | --- |
| X API | 我的关注、列表、作者 | 自己的 X 开发者应用及 OAuth 2.0 授权 |
| YouTube | 单个频道、账号订阅 | 自己的 API Key，同步账号另需只读 OAuth，详见[配置手册](YOUTUBE.md) |
| 小宇宙 | 手动添加节目、账号订阅 | 手动订阅无需登录，扫码同步需要 Chromium 或 Chrome 及本人账号 |

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

X 定时采集按需批量补齐转发原作者。个别原帖不可见时，其余帖子照常入库。补查可能额外使用 API 额度，详见[故障排查](INSTALL.md#数据与故障排查)。

打开终端提示的本机地址。按[安装手册](INSTALL.md)连接模型、确认分类，创建并连接所需实例，启用一个来源后开始首次采集。默认只允许本机访问。数据库保存在程序目录之外。

## 可以做什么

- **定制时间线**。订阅「我的关注」、X 列表和单个作者，按未读、时间、评分、分类或媒体类型筛选。
- **补看视频和补听播客**。在 YouTube 频道或小宇宙节目页刷新或补抓更早内容，视频和单集都会进入时间线。查找旧内容时，将时间范围切换为「全部」，按原发布时间浏览。
- **读懂上下文**。查看原帖与跟帖，按需补抓更早内容，用译文和 AI 对话辅助阅读。
- **回到读过的内容**。搜索已采集的帖子、管理收藏，在「抓取记录」查看每次任务的结果。
- **核对安装版本**。打开「设置 → 系统」查看产品版本。正式分发包还会显示构建提交号。

## 参与开发

请选择维护者指定的 `feature` 或 `feature/名称` 分支，按[从源码构建](INSTALL.md#从源码构建)的步骤运行并测试。提交 Pull Request 时以该开发分支为目标，附上验证步骤。请保留 `.silk/sync.json`，由维护工具更新同步进度。验收通过的版本会合入 `main` 并打上正式版本标签。

本项目采用 [MIT 许可证](LICENSE)。随包第三方组件的许可和署名见 [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES)。
