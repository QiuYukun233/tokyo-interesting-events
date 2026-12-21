# 东京有点意思 — 给 Claude 的项目说明

一个东京事件发现站。产品定位不是活动搜索引擎，而是**现实世界版的 Steam 探索队列**：
从大量候选中持续生成有限、解释充分、值得逐个判断的队列，再用朋友间的共同兴趣把
"发现"推进到"成行"。完整产品方案见 `docs/信息雷达与探索队列方案.md`。

**当前进度：阶段 2（探索队列已上线，2026-09-01 部署 Vercel）。** 抓取管线能出数据，来源健康监测与
候选诊断台已就位；tag 词表、tags 表、打 tag 脚本、队列引擎纯函数（`lib/queue.mjs`）已建。
云端半边（Turso 镜像、votes/rounds、队列 API、`/queue` 与 `/wantlist` 两页）已按
`docs/探索队列设计.md` 实现并上线。每日 CI（`.github/workflows/update-events.yml`）
2026-09-06 至 10-12 停摆过一个多月，已修复（见已知问题 2）。
闸门已按 0006 降级为纯事实闸门：品味不再是判决问题。
**阶段 3 起步（2026-10-12）：朋友投票**——想去清单一项生成分享链接 `/i/<code>`，朋友免口令
三态投票、投完揭晓。设计见 `docs/朋友投票设计.md`；朋友的票存 `invite_replies`，不进 `votes`。
**多人（2026-12-18）**：站长在 `/people` 给朋友生成 `/join/<token>` 链接，朋友有自己的队列。
成员不进原来的表，每人一套 `<表>__<成员id>`，靠改写表名的客户端隔离；见 `docs/多人设计.md`。
路由一律用 `sessionFor(request)` 取身份和客户端，不要直接 `cloudClient()` 读个人数据。
**爱好路线（2026-12-20）**：手写清单 `data/hobbies.json`（8 条，每条三步），规则在 `lib/hobby.mjs`。
去过并且不讨厌（`visits` 里 loved/fine）的爱好，每轮给一条「下一步」（至多 2 条，豁免上限）；
没开始的爱好每轮给一条第 1 步「试一次」。页面 `/hobbies`、`/hobbies/<id>`。进度不落库，现算。
云端镜像没有 `objectType`，所以哪一步是店铺要在清单的 `steps[].match` 里写明来源。
**Google 登录（2026-12-18）**：`/login` 用 Google 账号登录，首次自动成为成员（上限 30）。
只需环境变量 `GOOGLE_CLIENT_ID`；验证在 `lib/google-auth.mjs`，会话存 `member_sessions`。

## 常用命令

```bash
npm test                     # node:test，覆盖 lib/ 和 scripts/ 下全部 *.test.mjs
npm run lint                 # eslint
npm run update-events        # 抓取，把候选写进 data/pool.db（不发布任何东西）
npm run apply-gate           # 自动规则判决事实性不合格的候选
npm run review               # 本地后台 http://127.0.0.1:4321，人工放行/排除
npm run export-site          # 池子 → data/events.json（已发布）+ backstage.json
npm run check-sources        # 读注册表报来源健康；有严重告警则退出码非 0
npm run collect-shop-changes # 单独跑开闭店采集
npm run collect-infra-tourism # 国交省インフラツーリズム门户 → 东京 4 个常设见学项目（place 型，按月手动跑）
npm run collect-mdms-mania   # マダミスマニア 东京剧本杀店（place 型；每日任务里是非致命步骤）
npm run collect-annual       # 手写年度日历 data/annual.json → 开始前 45 天写进池子（--dry-run 只看不写；不联网，手动跑）
npm run collect-prtimes      # PR TIMES 新闻稿，按 data/watchlist.json 关注名单过滤（--dry-run 只看不写；每日任务里是非致命步骤）
npm run tag-candidates       # 廉价模型批量打 tag（--dry-run 预览 / --retag 整批重打）
npm run summarize-candidates # 廉价模型写卡片上的一句话中文简介（--dry-run / --limit N / --rewrite）
npm run push-cloud           # 候选+分数单向上行 Turso（--dry-run 只报数量）
npm run dev                  # 本地站点
npm run build                # 构建
```

`npm run update-events` 会**真实访问外部站点**。改解析器时优先靠单测里的 HTML 夹具验证，
不要为了看一眼结果就反复打真站。

## 目录约定

| 路径 | 职责 |
|---|---|
| `app/` | 前台页面（Next.js）。直接 import `data/events.json`，无运行时抓取 |
| `data/pool.db` | **候选池，记录之源**（SQLite）。`events.json` 与 `backstage.json` 都是它的导出 |
| `data/` | 管线产物 + 人工数据。字段定义见 `docs/数据契约.md` |
| `lib/` | 与抓取无关的纯逻辑：过滤、去重、契约校验、来源健康、编辑标注 |
| `scripts/sources/` | **每个来源一个适配器**，导出 `parseXxx(html, source)`，旁边放同名 `.test.mjs` |
| `scripts/lib/` | 管线骨架（`run-ingestion.mjs`）与共用工具（`event-utils.mjs`） |
| `scripts/*.mjs` | 可执行入口 |
| `docs/` | 方案、架构、契约、来源清单、决策记录 |
| `research/` | 调研笔记，不参与构建 |

## 代码约定

**不要用文件名做版本管理。** 不允许出现 `foo-v2.mjs`、`index-v3.mjs`、`update-events-v6.mjs`。
需要改写就改原文件，用 git 保留历史。这条规矩的来由见
`docs/决策记录/0001-收敛版本树.md`——2026-08-28 之前仓库里堆了 6 代平行副本，
真正生效的只有一条链，另外五条的测试还在红着，测试信号因此完全失效。

其余约定：
- 每个 `.mjs` 模块旁边放同名 `.test.mjs`，用 `node:test` + `node:assert/strict`。
- 解析器的测试用**内联 HTML 夹具**，不打网络。
- 新来源必须先确认 `robots.txt` 与使用条款；管线自身会在抓取前校验 robots（`run-ingestion.mjs`）。
- 站点只保留摘要，始终链接回主办方。
- 代码与注释用英文（沿用既有文件），文档与提交信息用汉语。

## 数据流

```
npm run update-events
  → scripts/sources/index.mjs        来源注册表（source-registry 共 37 条，含开闭店家族）
  → scripts/lib/run-ingestion.mjs    robots 校验 → 并发抓取 → 按 accessMethod 解析
      → lib/activity-filter.mjs      算理由码（不再决定发布）
      → lib/pool-db.mjs              upsert 进 candidates 表
  → data/pool.db                     ← 记录之源
  → data/review-events.json          诊断队列
  → data/source-registry.json        来源健康

npm run apply-gate     → lib/gate.mjs 对 pending 应用规则，写 decisions（decidedBy: rule:…）
npm run review         → 本地后台，人工写 decisions（decidedBy: human）
npm run tag-candidates → 廉价模型打 tag，只写 tags 表（taggedBy: ai:…）
npm run summarize-candidates → 廉价模型写一句话简介，只写 summaries 表（writtenBy: ai:…）
npm run push-cloud     → Turso 镜像（事实合格集合 + score + tags；votes/rounds 只在云端）
npm run export-site    → data/events.json（只含 published）+ data/backstage.json（整池，分类）
```

**最要紧的一条规矩：抓取只写 `candidates`，判决只写 `decisions`，打 tag 只写 `tags`，简介只写 `summaries`。**
没有判决行的候选就是 pending，所以重抓永远不会撤销任何人的决定，
也没有任何抓取代码路径能让东西上前台。见 `docs/决策记录/0003-候选池与后台.md`。

**推论（0004）：任何采集脚本的唯一写入口是 `upsertCandidate()`。**
不写 `data/events.json`、不写 `data/review-events.json`、不自行判决发布。
手动触发的 `collect-*.mjs` 也一样，手动不是绕开规矩的理由。
开闭店链路曾经违反这条并因此白跑了很久，见
`docs/决策记录/0004-采集脚本一律写池子.md`。

详细说明见 `docs/架构.md`。事件记录的字段契约见 `docs/数据契约.md`，
来源逐个的状态见 `docs/来源清单.md`。

## 已知问题

0. **闸门已按 0006 降级为纯事实闸门，积压不再逐条人判。** `decisions` 只回答
   「能不能收录」；品味交给探索队列的云端 votes（`docs/探索队列设计.md`）。
   0005 的廉价模型初判范围随之变窄：只初判事实合格性。
   `scripts/undecide-batch.mjs` 能整批撤回某个 `decidedBy` 的判决；
   `scripts/tag-candidates.mjs --retag` 能整批重打 tag。
1. **事实规则继续从判决里长**（0002）：目前 `rule:trade_only_admission`、
   `rule:not_a_destination`、`rule:not_open_to_public`。判据面板只统计人的判决。
2. **探索队列已部署 Vercel**（2026-09-01）：https://tokyo-interesting-events.vercel.app
   ，GitHub push 到 main 即自动部署，函数跑东京 hnd1（vercel.json）。构建是标准
   `next build`（vinext/Cloudflare 残留已于 2026-09-02 清掉）。
   三个 secrets（TURSO_×2、QUEUE_TOKEN）在 Vercel 项目环境变量里。
   旧前台保留：首页 `app/page.tsx` 只按热度（popularity）挑 12 条，`/pool` 仍全量铺开（2026-09-02）。
   **每日 CI** 东京时间 07:10 跑全链路（抓取→闸门→打 tag→导出→构建→push-cloud→提交触发部署）。
   2026-09-06 起因工作流 YAML 语法错误（`run: echo '...: ...'` 里的冒号）静默停摆，
   2026-10-12 修复。**GitHub 仓库尚未配置 Actions secrets**（`ANTHROPIC_BASE_URL`/
   `ANTHROPIC_API_KEY`/`TURSO_DATABASE_URL`/`TURSO_AUTH_TOKEN`），配齐之前 CI 会跳过
   打 tag 与 push-cloud，线上队列吃不到新候选。
   改工作流后看 `gh run list`：0 秒失败 = 文件无效，`gh run view` 只说 "workflow file issue"，
   具体行号要到网页上看。
   10/14–11/15 又停了一个月：`check-sources` 的严重告警让任务在导出前退出。
   现已挪到最后一步（数据先发出，任务仍标红）。
   **三个来源挡 GitHub IP**（CoRich、スポーツエントリー、JR-Cross，`japanOnly`）：CI 跳过，
   由 `scripts/local-daily.ps1`（Windows 计划任务，日本本机）每天跑全量管线并提交；
   它也顺带打 tag、push-cloud（读 `.env.local`），补上 GitHub 没配 secrets 的那两步。
   **渋谷PARCO 已暂停**（2026-12-13）：它的 robots.txt 自 12-01 起对所有来路都返回 503，
   12-02 起 CI 天天标红。注册项注释在 `scripts/sources/index.mjs`，恢复方法见 `docs/来源清单.md`。
3. **打 tag 已真实跑过一轮**（2026-09-01，deepseek-chat 走 Anthropic 兼容端点）：874 条全部入 tags 表。
   新抓的候选再跑 `npm run tag-candidates` 即可增量补打。
   DeepSeek 的端点与 key 放在仓库 `.env.local`（gitignored，`tag-candidates.mjs` 自己加载），
   不再放用户级全局环境变量——全局 `ANTHROPIC_BASE_URL` 会挡 Claude Code 的 Remote Control。
6. **候选的粒度还只做到「一个地址一个候选」。** 更模糊的边界——同一片区的
   一批店、同一天开放的一批工厂——现在没有合并，因为"多近算一趟"是产品判断。
   见方案 §4.3；做探索队列时大概需要在"地点"之上再有一个"行程"层。
4. **候选量距漏斗目标仍有差距。** 池子 4,029 条候选（2026-10-12；其中 3,599 条 pending，2,898 条有 tag）。方案 §10 的目标是
   每周 1,000 条原始候选。「新运动」家族已由スポーツエントリー补上
   （2026-09-02 接入，386 条，`sourceFamily: sports_entry`，八成是马拉松，靠队列的
   家族上限压着；2026-10-12 在 GitHub runner 上返回 403，疑似挡数据中心 IP，待查）。
   2026-09-07 又接了 8 条稀缺体验/车站设施入口（特别开放、科学开放日、公园特别体验、
   JR-Cross），见 `docs/来源清单.md`「2026-09-07 接入的 8 条」。方案与实测见 `docs/信息获取管道设计.md`；其末尾「第六轮」
   （2026-08-31）剩 6 个已核过 robots/条款、尚未接入的候选源（銭湯、railf、fashion-press、灯台、自卫队、cinemap）。
   Loft 家族（新宿ロフトプラスワン等 4 个 talk 馆，`talk_live`，186 条）也已于
   2026-09-02 接入；同站的 live house 刻意没接，见 `scripts/sources/loft.mjs`。
   インフラツーリズム同日接入，但东京都内只有 4 条（报告估的 20–40 不成立）。
5. **餐饮、影视、手作三个品类 2026-09-02 各接了一条入口**：えん食べ（连锁店当季菜单，
   47 条，品味价值靠投票）、東京ミニシアター上映時間（cinematokyo.com 的 showtimes.json，
   509 条）、ものづくり応援団（东京每月 2–3 条）。餐厅本身仍只有 HotPepper 一条路。剧场、剧本杀已接。
   CoRich舞台芸術！已上线（386 条候选，全部待判），不按类型过滤——演剧、音乐剧、
   落语、能楽、2.5次元舞台混着来，长尾是刻意的。マダミスマニア（mdms-mania.com）
   已接（`scripts/collect-mdms-mania.mjs`，21 家东京剧本杀店当作 `place` 候选，
   一家店一个候选；手写文章不是事件流，但 2026-12-15 起也进每日任务，
   非致命步骤，一天一页）。
   HotPepper（餐厅）需要先注册官方 API key（外部账号动作，尚未做）；映画.com
   （电影）与 Craftie（手作工坊）明确被利用规约挡住，不接；餐厅定期菜单和拼豆
   没有找到可规模化入口。见 `docs/信息获取管道设计.md` 第二轮、`docs/信息卡片设计参考.md`。
