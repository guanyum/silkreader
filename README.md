# Silk Reader

[English](README.md) · [简体中文](README.zh-CN.md) · [Français](README.fr.md) · [Español](README.es.md) · [Deutsch](README.de.md)

Follow X, YouTube and Xiaoyuzhou in one timeline. Filter posts by category or score, read originals alongside translations, watch videos, listen to podcasts and save items for later.

## Before you download

Silk Reader is an independent, self-hosted reader. The platforms it supports have no affiliation with it and do not endorse it. Follow applicable laws and platform agreements. Use only accounts and credentials you have permission to use, and access only authorized content. Do not bypass sign-in, payment, rate or quota limits. Do not abuse bulk collection, disrupt services, track people, infringe privacy, or copy, distribute or sell content without permission.

The MIT license covers the software. It grants no rights to third-party data, content, trademarks or APIs. Operators must check permissions and data-handling requirements. Using the YouTube features means you agree to the [YouTube Terms of Service](https://www.youtube.com/t/terms). Before downloading, read the [privacy notice, data flows and revocation instructions](PRIVACY.md), [X Developer Agreement](https://docs.x.com/developer-terms/agreement), [YouTube Developer Policies](https://developers.google.com/youtube/terms/developer-policies) and [Xiaoyuzhou service agreement](https://post.xiaoyuzhoufm.com/podcast-agreement/).

## Install

Verify the package against the SHA-256 digest in the release notes. Use an empty data directory for a new installation. If the repository is private, sign in to GitHub with an account that has access.

**[Download Silk Reader v0.9.0 · silkreader-0.9.0.tar.gz](https://github.com/guanyum/silkreader/releases/download/v0.9.0/silkreader-0.9.0.tar.gz)**

[Installation and accounts](INSTALL.md) · [Upgrades and backups](UPGRADE.md) · [Build from source](INSTALL.md#从源码构建) (guides in Chinese)

![Desktop timeline in two columns, filtered by category](assets/desktop.png)

<details>
<summary>See the mobile timeline</summary>

<img src="assets/mobile.png" width="390" alt="The same posts and translations on a phone">

</details>

The screenshots use sample accounts, posts and illustrations.

## Architecture

![Collectors send updates from X, YouTube and Xiaoyuzhou to Silk Server. The server stores posts in SQLite, calls AI models as needed and delivers one timeline to the browser.](assets/architecture.svg)

Collectors can run on the same machine as Silk Server or on separate machines, even in different regions.

## Start reading

You'll need Node.js 24 and a ChatGPT authorization or an API key from OpenAI or DeepSeek. Choose at least one collector. The package includes the web app, server, three collectors and their runtime dependencies. Platforms and model providers may charge for use.

| Source | What you can follow | What you need |
| --- | --- | --- |
| X API | Following feed, lists, individual authors | Your own X developer app and OAuth 2.0 authorization |
| YouTube | Individual channels, account subscriptions | Your API key. Account sync also requires read-only OAuth. See the [setup guide](YOUTUBE.md). |
| Xiaoyuzhou | Individual shows, account subscriptions | Add shows without signing in. To sync, scan a QR code using your account and have Chrome or Chromium installed. |

```sh
tar -xzf silkreader-0.9.0.tar.gz
cd silkreader-0.9.0
./start.sh
```

Open the local address printed in the terminal. Follow the [installation guide](INSTALL.md) to choose languages, connect a model, confirm categories and connect the collector instances you need. Enable a source and start your first collection. By default, only the local machine can connect. The database lives outside the program directory.

On scheduled runs, the X collector looks up missing original authors of reposts in batches. If an original is unavailable, it still saves other posts. These lookups may consume additional API quota. See [troubleshooting](INSTALL.md#数据与故障排查).

## Interface and translation languages

Choose both languages in the first setup step or under **Settings → System**. Both support English, Simplified Chinese, Japanese, Spanish, Arabic, Portuguese, Hindi, Indonesian, Vietnamese, Thai, Korean, Turkish, Persian, French and German. New installations start in your browser language or fall back to English. Existing installations keep their saved preferences, or Chinese if no language was saved. For example, you can use the app in English and translate posts and articles into French. When you change the interface language, Silk asks whether to change the translation target too. Changing only the target leaves the interface alone.

Existing translations stay as they are. If you fetch an article again or hide and then show a translation, Silk asks whether to translate again when the saved language differs from your target. Declining keeps the existing translation. A successful new translation replaces it. Silk stores a single translation for each item.

## What you can do

- **Personalize your timeline.** Follow the X accounts you already follow, lists and individual authors. Filter by unread status, time, score, category or media type.
- **Manage manual subscriptions.** Author, channel and show pages display “Subscribed” only for active manual subscriptions. Unsubscribing in Silk preserves existing account sync and saved content.
- **Set default categories** for X authors, YouTube channels and Xiaoyuzhou shows in subscription settings. Silk registers X authors when it saves their posts. Select “Subscribe” to check an author for updates on a schedule.
- **Catch up on videos and podcasts.** Refresh a YouTube channel or Xiaoyuzhou show or fetch older items. Videos and episodes appear in the timeline. Select “All” for the date range to browse by original publication time.
- **Get context.** Read threads, fetch earlier posts, translate text and ask the AI questions.
- **Revisit content.** Search saved posts, manage bookmarks and review each task in the collection log.
- **Check your version.** Open **Settings → System**. Release packages also show the build commit.

## Contribute

Use the `feature` or `feature/<name>` branch specified by the maintainer. [Build from source](INSTALL.md#从源码构建), run the tests and open a pull request against that branch with verification steps. Leave `.silk/sync.json` to the sync tool. Once a build passes acceptance checks, the maintainer merges it into `main` and tags the release.

Silk Reader uses the [MIT license](LICENSE). See [THIRD_PARTY_NOTICES](THIRD_PARTY_NOTICES) for licenses and credits for bundled dependencies.
