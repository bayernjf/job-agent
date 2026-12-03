# AGENTS.md — JobAgent 项目指令

本文档供在本仓库工作的 AI coding agents 使用。**修改代码或文档前应先通读本文件**，并保持本文档与项目实际状态同步。本文件是项目工程约定的单一事实源；`CLAUDE.md` 只引用本文件。工程惯例与 `agent-world` 对齐。

## 本地容器运行时（macOS）

本机 macOS 开发只用 OrbStack，不再使用 Docker Desktop。`docker` / `docker compose`
命令不变（`docker context` 为 `orbstack`）。拉公共镜像直连失败时，用
`docker.m.daocloud.io` 等镜像站前缀兜底。完整约定与恢复步骤见
`../bayjf/AGENTS.md` 的「本地容器运行时约定（macOS）」和
`~/000mycodes-backups/README.md`。

## 0. 任务追踪与文档分层（接手先读 handoff）

- **[handoff.md](handoff.md) 是任务追踪主入口**：当前状态 + 活跃待办 + 最近变更 + 「Project documents」文档索引。任何 agent 接手先读它。
- **全文设计放 [docs/](docs/)**：一个主题一份文档（产品、技术选型、design-*），设计文档只写设计，不重复记流水进度。
- **缓做事项放 [docs/deferred-items.md](docs/deferred-items.md)**：每条必须带**触发条件**；触发后移回 handoff 待办并标「已重启日期」。
- **[docs/README.md](docs/README.md)** 是"我想做 X 该看哪个"的场景导航，不重复维护清单（清单以 handoff 为准）。
- **新增任何文档后**：在 handoff「Project documents」登记一行（含一句话定位），并在 docs/README 补场景入口。
- **handoff 归档惯例（2026-09-18 起执行，对齐 agent-world）**：主文件只保留「项目当前状态 + 活跃任务 + 最近 5 条变更 + 文档索引」；编号待办标 ✅ 后，详细过程（实现步骤 / commit 链 / 踩坑 / 验证数据）整块滚入 `docs/handoff-archive-YYYY-MM-DD.md`，主文件只留**一行结论 + commit hash**；真正在推进 / 还在跑的活跃项保留详情；归档文件冻结只读、不再追加。首个归档 [docs/handoff-archive-2026-09-18.md](docs/handoff-archive-2026-09-18.md)。
- 文档状态：现行 / 历史 / 归档；实施进度统一记 handoff。

## 项目概览

JobAgent 把开发者的 GitHub/Gitee 行为痕迹（commit / PR / Issue / 项目演进）分析为**可信、可解释、可复核**的能力画像，服务于技术招聘与应聘。当前 **M1 完成、P1 扩展稳定、P2 职位聚合+画像↔岗位匹配完成、GitHub/Gitee 双源、演示模式 Demo Mode 已落地**；**P3（C 端优先批次）与 MCP 接入面已落地，生产形态 C 已于 2026-09-30 上线**（`https://app.job-agent.bayjf.com`；J1–J5 人工 smoke 与生产 cron/轮询已于 2026-10-02 实测通过，J6 异议邮箱已于 2026-10-08 闭环（真实投递验证通过）、J7 生产 `LLM_*` 已于 2026-10-09 配齐并连通验证，B4 备份已于 2026-11-09 自动化（LaunchAgent 每周日 03:00 + 分块转储，输出 `~/000mycodes-backups/job-agent`）且 10-31/11-09 两套均通过端到端 restore 验证；2026-11-15 首次定时运行因本机出口链路被中间盒 RST 而失败（脚本已加固：窗口重试 + 失败 marker，见 handoff 2026-11-17），剩 CWS 上架——卡 $5 开发者账号；阶段与待办以 handoff.md 为准）；**求职 Agent 阶段 1「求职工作台」与阶段 2「半自动投递」均已落地（2026-10-03/04，见运行架构第 10 条）**——扩展在 ATS 页一键填充简历/求职信（**填完停手，绝不自动点提交**）、结果回写已通，硬边界由决策 #20 拍板；**决策 #22「扩展登录态」（2026-10-04）与 #23「简历声明逐条核验」（2026-10-05）已拍板并全链落地**（后者＝`packages/claim-core` 反向核验通路）；**LLM 供给双轨已落地且生产可用（决策 #21）：生产 `LLM_*` 于 2026-10-09 配齐（J7），后切 hub/Ark 供给——2026-11-11 修复 temperature 只接受 1、推理耗时撞超时两串联根因后真实端到端跑通润色与求职信**；**决策 #24「分析消费定时器」（2026-10-06）已拍板并上线：GitHub Actions `schedule` 实测连续数小时丢触发，故改由已在用的 Cloudflare 账号跑 Worker Cron（`apps/cron-worker`，`*/5` 档），排队最坏等待从数小时降到 ≤5 分钟；GH 轮询的 `schedule` 已于 2026-10-07 删除（`d0fbd8c`，工作流只留手动派发）——删除前实测 `*/15` 在 39h11m 内只交付 **7/156 次（≈4.5%）**，而 Worker Cron 两次 `*/5` 触发均 `Ok`，因此 Worker 是**唯一的自动消费者**（观测面见运行架构第 11 条）**；**指令式全网搜岗 websearch P0 已落地并上线（2026-10-08/09，决策 #16 扩展，handoff item139–142）**——工作台自然语言搜岗（Tavily 主通道 + 意图解析 LLM fail-closed 回落规则 + JD 抽取 + URL 去重入岗位池）＋结果筛选/CSV 导出＋预设/历史管理；**搜岗是付费搜索，成本硬约束＝仅登录态主动触发、禁止任何自动/定时调度**（唯一创建路径 `POST /api/agent/search`，CF Worker `*/5` 只消费既存 queued 任务、空转零 Tavily 调用）；生产迁移 032/033 与 `TAVILY_API_KEY` 已于 2026-10-09 配齐并验证真实搜索链路；**决策 #25「B 端完整闭环分期」已于 2026-10-13 拍板，第一刀＝B3-a 最小子集「招聘方自建 JD」已落地（PRD F14，handoff item156）**——`/recruit` 发布私有 JD（`POST/GET /job-postings/recruiter`、`DELETE /job-postings/recruiter/:id`，闸沿用 F10 `requireRecruiter`）并按它排候选人（复用 `GET /candidates` 的 skills 过滤）；**硬不变量＝私有岗位绝不进 C 端公开池，判据是迁移 036 新增的 `job_postings.created_by_account_id` 且排除写在两方言仓储的每次池读取里**（`search` 默认 / `countBySource` / `countActiveFresh` / `markStale`），所以 API/MCP/CLI/`agent-tick` 自动受保护，单条读取与下线在路由层做行级归属（越权 404）；`teams`/席位/计费（B2-b/B3-c）仍按 deferred 的触发条件挂着；**B3-b「招聘方 pipeline 状态机」（迁移 039 + 三端点 + `/recruit` 投递区，item164）已于 2026-10-14/15 落地并生产部署**（生产实查 complete 画像 5 条、招聘方账号 0 个 ⇒ B1-b 过滤下推不立项）。 **后续决策已全部拍板**：#26 BYOK SSRF 守卫（屏蔽云元数据/link-local）、#27 api_tokens 去明文（迁移 041，先生产执行后合并）、#28 扩展测试超时显式化、#29 内置 LLM 账号级限流兜底（20/h，BYOK 不计数）、#30 分享菜单/证明卡（编号漂移注记见决策清单 #31）、**#31 验证期（2026-11-13）：功能开发暂停至 2026-12-25 前后，关键路径＝CWS 上架/真人提交/告警 webhook/真实用户，以既有埋点裁决——agent 侧可自主项已清零**；2026-10-24 全面代码审查 12 项动作已全部闭环（含 ESLint 0、shared 拆分、`api_tokens` 安全、活跃 bug 链修复）。

- 包管理器：**pnpm workspaces**（`pnpm-workspace.yaml`，不使用 npm/yarn，避免多套 lockfile）
- Node 版本以 **[.nvmrc](.nvmrc)** 为准（`nvm use`）；语言 TypeScript（**strict**、ESM）
- **切换 Node 版本后必须重编译原生依赖**：`better-sqlite3` 是 native addon，其二进制 ABI 与编译时的 Node 大版本绑定（Node 22＝`NODE_MODULE_VERSION` 127、Node 24＝137）。用 fnm/nvm 切到 `.nvmrc` 版本后，若加载报 `NODE_MODULE_VERSION ... requires ...`、或大量 SQLite 测试集体崩，在仓库根运行 **`pnpm rebuild -r better-sqlite3`**——必须带 **`-r`** 递归到 workspace 子包（根目录 `pnpm rebuild better-sqlite3` 因子包依赖 selector 不匹配会**静默 no-op**）；该改动只作用于不入库的 `node_modules`。CI 在 Linux runner 上全新 install，不受此影响。
- 后端：Hono + Zod；分析任务由独立 Worker 消费
- 数据库：**SQLite（本地/实验）+ PostgreSQL（生产）双方言** + Drizzle ORM（**Drizzle 与方言差异只允许出现在 `packages/storage` 内部**，业务只依赖统一 async 仓储接口与 `createStorage()` 工厂、按 `DB_DRIVER` 切换，见下；MVP 不引入 Redis）
- GitHub 采集：官方 Octokit，GraphQL 批量优先、REST 补；生产用 GitHub App
- Gitee 采集（第二证据源，2026-09-14 G-A+G-B 落地）：官方 v5 **REST-only（无 GraphQL）**，匿名可读公开数据、`GITEE_TOKEN` 可选仅提额；产出与 GitHub 一致的证据源无关 `AnalyzerInput`，CLI `--platform gitee` 与在线链路（API `platform` 枚举、Worker 多源路由、报告页/扩展平台切换 UI）均已打通；events 行为流（方案 A 补近期 PushEvent 提交）与行为多样性弱信号（方案 B：双源聚合源无关 `BehaviorEventSummary`、analyzer 新增 `narrow_activity_scope`、规则版本 0.1→0.2）均已于 2026-09-15 落地；跨源镜像去重、在线多源融合画像（`platform=all` 一次作业双采）、跨源 PR/issue 同帖去重（7 天窗 `CROSS_SOURCE_THREAD_WINDOW_MS`，2026-09-18 锁定）与融合作业配额权重（demo 扣 2）均已落地；Gitee OAuth 登录/认领已随 item33（2026-09-19）落地（见 docs/design-gitee-oauth-20260919.md），仅剩真实 Gitee App 凭证首次冒烟与认证态精确限频缓做（见 deferred #12、docs/design-gitee-source-20260914.md、docs/design-behavior-diversity-20260915.md、docs/design-cross-source-fusion-20260915.md）
- 页面：Astro + React islands；落地页是独立工程 `../job-agent-landing`；浏览器扩展 `apps/extension`（P1：四 ATS 一键填充——Greenhouse/Lever/Workday/Ashby，2026-10-15 起含 Ashby 且 detect 顺序为最特异者优先）
- 测试：Vitest（就近单元）+ Playwright（E2E）
- 分析深度：MVP 为 **L0 元数据 + L1 行为时序**，**不 clone 仓库**；**L3 语义层 A/B/C 已全部落地（2026-10-11，`RULE_VERSION 0.9`）**——L3-A 不 clone 规则版（`semantic-source`/`semantic-core`）、L3-B LLM 语义摘要（`--llm`，fail-closed 回落）、L3-C 并入主画像（`analyze --semantic` + 报告页「语义洞察」板块 + API 公开透传；设计见 docs/design-semantic-layer-20261011.md）；L2/L4 见 docs/deferred-items
- **LLM 模型供给双轨（决策 #21，2026-10-03 P0 落地）**：内置模型＝**Admin UI 管理目录**（`accounts.is_admin` + `llm_catalog_models` 表 + `/[locale]/admin` 面板；**凭证永远 env only**——`LLM_BASE_URL`/`LLM_API_KEY`，admin 面板结构上无凭证字段）；BYOK＝**登录用户自由设置**（`user_llm_configs` 一行一账号，apiKey 服务端 AES-256-GCM 加密列，`LLM_ENC_KEY` env；`/account/llm-config` 4 端点 + 工作台 ModelSettings 面板）。请求路由（`apps/api/src/routes/llm-resolve.ts`）：**BYOK 优先 → 内置回落**；都无→polish 规则版 / cover-letter 503。首个 admin＝`ADMIN_ACCOUNT_LOGINS` env 白名单登录自动置位。设计见 [docs/design-llm-model-provisioning-20261003.md](docs/design-llm-model-provisioning-20261003.md)。

> 选型理由、备选方案与待核实项见 [docs/技术选型-MVP-20260910.md](docs/技术选型-MVP-20260910.md)；产品范围以 [docs/PRD.md](docs/PRD.md) 为准；未决策事项见 [docs/待拍板决策清单-20260910.md](docs/待拍板决策清单-20260910.md)，**不得把"建议"当作"已决策"直接实现**。

## 项目结构（已按技术选型文档第 7 章落地，2026-09-10 脚手架）

```text
job-agent/
├─ packages/
│  ├─ shared/         # AbilityProfile/EvidenceItem/JobPosting 类型 + Zod 契约（单一事实源，JobPosting 为 P2 预留）
│  ├─ storage/        # 持久化抽象层：仓储接口（统一 async）+ entities 共享 + sqlite/postgres 双实现 + 迁移器（业务模块禁裸 SQL；设计见 docs/design-storage-dual-dialect-20260911.md）
│  ├─ github-source/  # Octokit、GraphQL 查询、L0/L1 采集、限频/缓存（首个 EvidenceSource）
│  ├─ gitee-source/   # 第二个 EvidenceSource：Gitee v5 REST-only 采集→证据源无关 AnalyzerInput（CLI --platform 选源；设计见 docs/design-gitee-source-20260914.md）
│  ├─ job-source/     # 岗位池采集：五源（RemoteOK/Remotive/WeWorkRemotely/Greenhouse/Lever 日更 + HN 月更）JobPosting 抽取与去重入库（六源，websearch 补第六源 Jobicy）
│  ├─ search-source/  # 指令式全网搜岗（websearch P0）：Tavily 主通道 + 意图解析（LLM 优先 fail-closed 回落规则）+ JD 抽取 + 列表页误报过滤 + ATS 域 include_domains 混合召回；**成本硬约束＝仅登录态主动触发、禁止自动调度**（设计见 docs/design-websearch-job-discovery-20261008.md）
│  ├─ analyzer-core/  # 纯函数：行为信号→真实性分级→能力标签→画像装配；规则版本化
│  ├─ resume-core/    # 纯函数：画像+岗位+匹配→岗位定向简历 ResumeDraft（match-input 映射 / rank 排序 / tailor 装配 / render md+html / polish 受约束润色安全层；阶段 1 起也产规则版求职信 CoverLetterDraft；只重排不造事实，设计见 docs/design-targeted-resume-20260915.md）
│  ├─ claim-core/     # 纯函数：简历声明逐条核验（决策 #23，反向通路）——声明+画像技能标签+真实证据行→supportable/partial/no_trace/insufficient_data；独立 CLAIM_RULE_VERSION、判定绝不回写画像、绝不升 RULE_VERSION；设计见 docs/design-claim-verification-20261005.md
│  ├─ semantic-source/ # L3 语义采集（不 clone）：复用 createOctokit，listRepos sort=pushed + getTree recursive 截断 2000 + readme raw ≤16KB + 关键文件白名单（package.json/pyproject.toml/go.mod/Cargo.toml/requirements.txt/Dockerfile + workflows 第一条 ≤7 个）≤16KB；单仓降级 missing；REST 预算默认 60（超限硬失败，不降级）
│  ├─ semantic-core/   # 纯函数 analyzeSemantic：成熟度五布尔 + fileCount + starBand、techStack 解析（deps/pyproject/go.mod/Cargo/requirements）、repoKind 六档、domainHints 词边界；缺失传透不冒充零；独立 SEMANTIC_RULE_VERSION='0.1'（L3-A，设计见 docs/design-semantic-layer-20261011.md）
│  ├─ agent-core/     # 纯函数：求职任务状态机（JobRun 迁移表）、偏好→匹配条件/硬过滤、质量闸与候选选择、可解释匹配报告（只出 code+事实）、票据计划、投递限频判断（阶段 1 求职工作台，设计见 docs/设计-求职Agent-20261002.md §10）
│  ├─ llm/            # LLM 端口（LlmClient）+ FakeLlmClient（测试）+ OpenAICompatibleClient（/chat/completions，注入 fetch 测试）+ LlmResumePolishProvider（Zod 校验）；createResumePolishProviderFromEnv 无 LLM_API_KEY 返回 null（默认关闭走规则版），凭证只从服务端 LLM_* env 读（见 .env.example、简历设计 §7/§10）
│  └─ ui-tokens/      # 设计 token 单一事实源（无构建静态 CSS，--ja-* 变量；report 与 extension 共用，设计见 docs/design-tokens-20260910.md）
├─ apps/
│  ├─ api/            # Hono：触发分析、查询任务/画像、只读分享接口，以及求职工作台 `/agent/*` + `/internal/cron/agent-tick` + 搜岗 `/agent/search*` + `/internal/cron/search-tick`（编排壳在 src/agent-runner.ts）
│  ├─ worker/         # 消费 analysis_jobs，调用 github-source + analyzer-core
│  ├─ cli/            # 本地批量分析，导出 JSONL/报告（供决策 #8 标注实验）
│  ├─ report/         # Astro 报告页 + React islands（含 `/[locale]/workbench` 求职工作台）
│  ├─ extension/      # P1 浏览器扩展（MV3 + content script + Shadow DOM 面板 + 四 ATS 适配器〔greenhouse/ashby/lever/workday，判据最特异者优先〕+ esbuild；试用指南见其 README）
│  ├─ mcp/            # MCP stdio 服务（只读薄壳，见决策 #19）
│  └─ cron-worker/    # Cloudflare Worker：`*/5` 档叫醒 `process-job` + `agent-tick` + `search-tick`（决策 #24，纯决策核+薄壳，凭证走 wrangler secret；GitHub 轮询仅临时交叉验证）
├─ db/migrations/sqlite/   # SQLite 编号迁移（NNN_verb_snake_case.sql）
├─ db/migrations/postgres/ # Postgres 编号迁移（与 sqlite 编号/文件名一一对应），规范见 MIGRATION_CONVENTION.md
├─ tools/             # check-migrations.sh / preflight.sh / backup-db.sh（naive，已被分块淘汰）/ backup-db-chunked.sh / backup-db-launchd.sh / verify-cron-consumers.sh / smoke-deploy.sh / check-doc-anchors.mjs 等工程脚本
├─ tests/fixtures/    # 录制并脱敏的 GitHub 响应夹具
└─ docs/              # 产品/技术全文（PRD、技术选型、决策清单、讨论、deferred）
```

> 结构已按技术选型文档第 7 章落地；M1 完成 `packages/shared`（Zod 契约）、`packages/storage`（持久化层 + 迁移）、`github-source`/`analyzer-core`/`cli` 与三应用；P1（2026-09-11 决策）新增 `apps/extension`（真实环境冒烟：Greenhouse/Lever 通过，Workday 平台受限见 handoff）。

## 常用命令

```bash
pnpm install                 # 安装依赖
pnpm -r typecheck            # 全仓类型检查，不产出文件
pnpm -r test                 # 全部就近单测（Vitest）
pnpm -r build                # 构建各 workspace
pnpm --filter <pkg> dev      # 只跑某个包/应用
pnpm --filter <pkg> exec vitest run path/to/file.test.ts  # 跑单个测试文件
pnpm migrate:up / migrate:down / migrate:status          # SQLite 应用/回滚一步/查看状态；目标库优先级 `--db <path>` > `DB_PATH` > 仓库根 data/job-agent.db，每次执行先打印选中的路径与来源；migrate:pg:* 走 Postgres（读 DATABASE_URL，不接受库路径参数）
bash tools/check-migrations.sh   # 校验 sqlite/postgres 两目录命名/编号/文件头 + 文件名集合对齐（可传单目录参数）
bash tools/preflight.sh          # 上线前一键本地预检（typecheck/迁移/单测/build/audit，首败即停；--e2e 追加三套 Playwright：report / agent 真全栈 / extension；--deploy 追加形态 C 产物闸：ASTRO_ADAPTER=vercel 构建 + 一次性 Docker PG 迁移幂等与 storage 实跑〔无 docker 则 SKIP〕+ 扩展 CWS release 打包）
bash tools/backup-db-chunked.sh  # 数据库备份（B4，现行）：分块转储 → ~/000mycodes-backups/job-agent（主转储 public-only + job_postings 按 200 行/块 CSV + .state 断点，JA_TS/JA_SKIP_MAIN 续跑）；naive 单文件 pg_dump 已被池化器 ~2 分钟掐断淘汰，勿再用
bash tools/backup-db-launchd.sh  # LaunchAgent 同款包装：等 Docker 就绪 + 失败窗口内重试 + 失败写 LAST-RUN-FAILED.txt（每周日 03:00 自动跑 com.bayjf.jobagent.backup；手动补跑同此命令；5432/6543 协议层被中间盒间歇 RST 时会失败并留 marker，见 handoff 2026-11-17）
bash tools/verify-cron-consumers.sh --since <ISO>  # 核对四个 cron 消费者（process-job/agent-tick/search-tick/watchdog）心跳都晚于给定时刻；缺行＝该消费者从未被调用（部署 cron-worker 后收口用；--since 接受带偏移的 ISO，退出码 0/1/2＝正常/用法错/超时）
pnpm e2e                         # report 页 Playwright E2E（拉起 Astro，mock API）
pnpm e2e:agent                   # 求职工作台「真全栈」E2E：真 API + 真 SQLite + 真报告页（不 mock），夹具零网络（改 /agent/*、工作台或票据契约时必跑）
pnpm e2e:extension               # 扩展 E2E：--headless=new 加载 unpacked MV3、零网络（先 build dist；设计见 docs/design-extension-e2e-20260914.md）
# 岗位定向简历：库模式 --profile <profileId> --job <jobId>；离线模式 --profile <画像.json> --job-file <岗位.json> [--evidence e.json] [--local-fields l.json] [--format md|html|json] [--locale zh-CN|en] [-o out]
pnpm --filter @jobagent/cli build && node apps/cli/dist/index.js resume build --profile <id|file> --job <jobId> --format md -o resume.md
# 多岗位批量（P-R3）：--jobs id1,id2（逐岗含零命中降级）或全库 top --limit N；逐岗写 --out-dir（默认 resumes/，md|html）
node apps/cli/dist/index.js resume batch --profile <id|file> --limit 5 --format md --out-dir resumes
# 认证运维：物理清理过期/已撤销 auth_sessions（默认保留 24h）与无有效会话的未认领闲置 accounts（默认保留 30d），不触碰 profiles/evidence；生产 cron 调度随部署
node apps/cli/dist/index.js auth cleanup [--retain-hours 24] [--account-retain-hours 720]
# 在线生成等价端点：POST /resumes/build {profileId, jobId, local?, locale?, format?}（不入库，见 docs/API.md §3.4）；报告页深链 <locale>/report/<profileId>?resumeJob=<jobId>
# L3 语义信号（不 clone，默认 5 仓）：node apps/cli/dist/index.js semantic analyze <user> [--repos N] [--out <file>] [--format json|markdown] [--llm]；主画像并入（L3-C）：node apps/cli/dist/index.js analyze <user> --semantic [--llm]
docker compose up -d             # Docker 运行时 smoke（SQLite；--profile with-pg 加 PG；需 GITHUB_TOKEN 给 worker）
```

提交或交付前至少完成：typecheck、相关单测、build、迁移校验、`git diff --check`。

## 运行架构（分析管道）

1. 接口收到用户名 → Zod 校验 → 命中未过期画像快照则直接返回。
2. 否则创建 `analysis_jobs(queued)`，API 立即返回 `jobId`。
3. Worker 认领：**分阶段采集只用于降级，不用于提前发布**（T28，2026-09-25 晚纠正批次 6 的过度实现）——`collectStagedL0` 取 L0、`collectStagedL1` 补 L1，正常路径**等 L1 到齐后一次性** `profiles.insert` + `jobs.succeed`；只有 L1 真失败/预算耗尽（含 `collectStagedL1` 意外抛错）才以"仅 L0 + `missing:['l1_failed']` + `analysisLayers:['L0']`"落一份 **`partial` 终态**画像。⚠️ **一次分析永远只发布一份可分享结论**：不允许先落 `partial:L0` 再升级同一 `profileId`（那会让同一链接先后给出两份不同分级，违背下面第 5 条）。进度只走 `jobs.stage`。不支持分阶段的源回退一次性 `collect`。
   - **错误重试策略**：`not_found`（账号/仓库不存在）直接失败不重试；`api_error`/`budget_exhausted` 等瞬时错误重试至多 3 次。
   - **僵尸任务回收**：Worker 启动时将 >5 分钟仍 `running` 的任务重置为 `queued`（崩溃恢复）。
4. `analyzer-core`（**纯函数、带版本、无 I/O**）计算真实性信号、能力标签、规则化面试题，产出完整 `AbilityProfile`。
5. 画像以**不可变快照**写入 `profiles`，证据写入 `evidence`；分享链接永远指向生成时版本。
6. 任一层失败必须显式标注缺失，**禁止输出"看似完整"的报告**。
7. **演示模式三态身份（anonymous/demo/user，设计见 docs/design-demo-mode-20260915.md）**：只读公开端点全放行；唯一受限是"触发新分析"，画像缓存命中先于权限检查、任何身份放行且不扣配额；demo（HttpOnly Cookie `jobagent_demo`）经受三道闸——会话单条条件 UPDATE 原子扣减、IP 加盐哈希滑窗、Worker demo 并发闸（formal 永不被闸）。**扣减按作业成本权重（2026-09-18 决策）**：单源 github/gitee 扣 1，`platform=all` 双源融合作业扣 `fusionAnalyzeCost`（默认 2，env `DEMO_FUSION_QUOTA_COST`，最小 1）；条件 UPDATE 用 `analyze_count + cost <= quota`，**剩余不足 cost 整单影响 0 行、绝不部分扣减**，`jobs.create` 失败在 catch 按原 cost 补偿（SQLite `MAX`/PG `GREATEST` 兜底不为负）；IP 滑窗按请求数计 1、Worker 并发闸不按 cost（all 只占一个 job 槽）。改 `/analyze`、Worker 认领或配额逻辑时必须保持这些顺序与错误码（DEMO_REQUIRED/QUOTA_EXCEEDED/RATE_LIMITED），且**不得把 analyzer-core 拖入身份/配额逻辑**。**会话配额与 TTL（2026-09-21 决策，#14 同批）**：每会话 3 次新分析、有效期 24h（`DEMO_SESSION_TTL_MS=86400000`，代码默认值已对齐）。
8. **报告页授权分级闸与登录回跳（2026-09-19 落地，设计见 [docs/design-auth-gating-20260919.md](docs/design-auth-gating-20260919.md)）**：报告页是 Astro SSR **直读只读 storage（不走 API）**，身份由 `apps/report/src/lib/auth.ts` 的 `resolveViewer` 解析（只读、不 `touch`、坏/过期会话静默降级匿名）。两档可见性——未登录（anonymous/demo）可见结论/技能/匹配/简历/投递与匹配理由证据（决策 #10 要求可回溯），登录 `user` 才可见招聘方三视图**原始证据外链、面试题、`interview-kit.md`**（该端点未登录 `401`）；登录墙用纯 SSR `GateCard`，登录链接必须带同源 `return_to`（API 侧 `sanitizeReturnTo` 白名单防开放重定向）。**JSON API 与页面同口径（2026-10-05 起）**：`GET /profiles/:id` 对未登录（anonymous/demo）读者把 `snapshot.interviewQuestions` 置空、只以 `gating.interviewQuestions.count` 如实报数（`apps/api/src/routes/helpers.ts` 的 `formatProfileForViewer`）——**墙只画在页面上不等于访问控制**，凡是"登录才可见"的内容都要在 API 投影里同时收口；`/exportable` 投影本就无证据 URL 与面试题，`job-recommendations` 的匹配理由证据按决策 #10 **继续公开**（公开报告页依赖它，不是漏洞，勿再收）。

9. **两侧分工的硬事实（改 B/C 任何表面前先读，全量见 [docs/design-recruiter-roles-20260925.md](docs/design-recruiter-roles-20260925.md) §1.1）**：项目**没有** B/C 两套账号，只有四条判据互不一致的机制——① 报告页 `?view=recruiter`（纯 query，无身份判断）② 内容分级闸（判据是"已登录"，与招聘方无关）③ `/[locale]/recruit` 工作台（SSR 直出）④ 端点闸（**#17-F10 已落地 2026-09-30**（`2129ede3`，迁移 015 给 `accounts` 加 `recruiter_declared_at`）：`/candidates` 与 `/interviews` 读写一律要求「已登录 **且** 已显式声明招聘方」——anonymous/demo `401`、已登录未声明 `403 RECRUITER_DECLARATION_REQUIRED`，判据在 `apps/api/src/routes/helpers.ts` 的 `requireRecruiter`；**旧口径"`/candidates` 不查身份"已作废**，别再照它判断可见性。`/applications` 自 2026-09-25 起**按画像认领状态**设闸——未认领画像沿用公开读写，已认领画像读与写只认本人 401/403，投递 PATCH 对有主行非主一律 404）。**② 仍然只是"已登录"墙，与招聘方无关，不得描述成招聘方角色机制**；④ 才是角色墙，但其形态是**自声明时间戳**：数据模型上**没有 `role` 列**，也不得建 `teams`/`memberships`/席位表——那是 #17 第二期（触发条件见 deferred）；实施顺序：投递归属（#17-F11 / 任务 T01–T03b）与招聘方声明（F10）**均已落地**。**主力功能是应聘方（C）**：`accounts` 的语义即"通过 OAuth 登录的开发者"，招聘侧无独立身份线。改报告页/认证时保持「结论公开、证据原文登录可见」矩阵，勿把 analyzer-core 拖入身份逻辑。

10. **求职 Agent 工作台（阶段 1 + 阶段 2 均已落地，2026-10-03/04，设计见 [docs/设计-求职Agent-20261002.md](docs/设计-求职Agent-20261002.md) §10/§11）**：`packages/agent-core`（纯函数：任务状态机、偏好→匹配条件与硬过滤、质量闸与候选选择、可解释匹配报告、票据计划）＋ `apps/api/src/agent-runner.ts`（编排壳：读库/写票据/装配闸）＋ `apps/report` 的 `/[locale]/workbench` 页面与 `AgentWorkbench` island。四条硬约束：① **扩展只填充、绝不点提交**——`POST /agent/runs/:id/approve` 把 `submit_intents` 置 `approved`，扩展凭扩展登录态（决策 #22：一次性授权码换长期 Bearer token）拉 `pending-fills` 在 ATS 页一键填充简历/求职信后**停手等用户本人提交**，全程不存在自动点提交的外部写动作；② 状态迁移一律经仓储的 `compareAndSetStatus` **原子条件更新**并落一条 `job_run_events`（可回放），**禁止绕过状态机直接写 `status`**；**读侧同样有契约**——事件流只按分页取（`listLatestPage` / `listOlderPage`），返回永远按 `created_at` **升序**，排序与游标都用 `(created_at, 写入序)`（SQLite `rowid` / Postgres `ctid`）：主键是 `evt-<uuid>`，字典序与时间无关，而同一次 tick 落的多条迁移共用同一个 `created_at`，**拿时间戳当游标会把同刻那组从中间切断＝丢审计事件**；显示层的折叠/分页**不得**改变这条顺序，也不得让被截掉的页看起来像"到底了"；③ 匹配报告**只出 code + 事实**（`title_match`/`tag_match`/`description_match` + 缺口标签），句子由渲染侧按 locale 现拼，内核不写自然语言；④ 投递限频按**岗位来源**统计 24h 内「已确认 + 已投递」，额度不足**整批 429、绝不部分确认**；⑤ **质量闸必须可见、且只可由人显式越过**（2026-10-14，item160/161）：`agent-core` 的 `selectCandidatesWithReasons` 给每条被挡岗位一个原因码（`no_title_or_tag_hit`/`below_min_tier`/`over_candidate_limit`），`GET /agent/runs/:id/gate-exclusions` 与 tick **共用同一份 `deriveRunCandidates`**（界面不许与内核各算一套闸的口径；该读口每次现算、刻意不落库，落库的判决会与下一轮扫描漂移），`POST /agent/runs/:id/gate-override` 只写一张 `pending` 票据 + 一条 `actor='user'` 的 `gate_override` 事件（与状态 CAS 同事务）——**越过的只有质量闸**，确认、投递、每来源每日额度一道不少（`gate_override` 是唯一不推进流水线的迁移，任务进入 `submitting`/`submitted`/`tracking` 后一律拒绝）。另有一条新鲜度口径（item159）：面向求职者的三个读口（画像推荐、岗位匹配、Agent 扫岗）**必须传 `JobPostingQuery.seenAfter`**（按 `last_seen_at`，窗口旋钮 `JOB_STALE_DAYS` 默认 7 天），而运营面 `GET /job-postings`、CLI、MCP `search_jobs` **不传**——"源站已不再列出的岗位不能变成待投票据"，但运营需要看到全部 active 行。另有两条产品级不变量：**结果回写闭环**（`PATCH /applications/:id` 与票据端点共用同一 `OutcomeFeedbackSchema`，AI 辅助披露固定追加在每封求职信末尾、模型无法省略）；**决策 #20-2 快照暂不落库**（简历/求职信按需重装配）。业务代码只依赖 `@jobagent/agent-core` 纯函数与 storage 仓储，不得把 I/O 塞进内核。

11. **消费观测面与迁移漂移守卫（2026-10-07 起，决策 #24 的收口）**：分析队列、求职任务与搜岗队列只由 `apps/cron-worker` 的 `*/5` 档驱动（GH `schedule` 已删），而"消费者是否活着"**必须在应用内可读**，不允许只存在于 serverless 日志——`cron_heartbeat`（迁移 031，双方言，一消费者一行：`last_success_at`/`last_result`/`last_error`）由 `process-job`、`agent-tick` 与 `search-tick` **在每次尝试后回写**（成功清 `last_error`，失败连错误一起记），`GET /health?deep=1` 返回 `cronHeartbeat`（**`schemaDrift` 只在检出缺列时才出现在响应里**，此时整体 503——健康响应无该键，探活方不要把「键缺失」当异常）。两条硬约束：① **`/health?deep=1` 会在检测到缺列时返回 503**，因为 `DB_AUTO_MIGRATE=false` 是刻意的（冷启动绝不碰 DDL），漂移必须显式暴露而不是伪装成 ok；② 代码新读一张表/一列时，**同步把它加进 `apps/api/src/routes/system.ts` 的 `REQUIRED_COLUMNS`**（该清单是漂移守卫的覆盖面本身，漏加＝那道保护对那笔迁移无效）。**合并顺序**：新迁移先在 Production 执行、再让 `dev → main` 合并（判定命令与完整步骤见 [部署执行单](docs/部署执行单-形态C-20260921.md) 顶部硬勾选与 **B5**）——2026-10-02 缺 002/008–017、10-07 缺 030（`agent-tick` 每 5 分钟 500）、10-08 差点缺 031（那批同时删了 GH schedule，缺表会把**分析消费与求职 Agent 一起**打断，已本机复现）。**自动告警已落地（2026-10-10，闭环 deferred「Cron Worker 的失败信号没有任何读者」）**：`watch-heartbeat` 在 stale **翻转边沿**（上轮健康→本轮 stale）向全部启用的 `web_push` 订阅推 Web Push（`ApiDeps.sendWebPush?` 注入，缺省用真实现、VAPID 未配置天然降级；防抖＝比较 watchdog 行自身 `lastError`，同消息跳过）；`digest-tick` 每日兜底（读 `cronHeartbeat.listAll()` + `WATCHDOG_STALE_THRESHOLDS` 同判据——零候选产纯告警信、有候选正文顶部加告警段）。**外部平台 webhook 通道已于 2026-10-14 落地**（`apps/api/src/alert-webhook.ts` + `ApiDeps.sendAlertWebhook?` 注入）：同一翻转边沿向 `ALERT_WEBHOOK_URL` POST 一条告警（企业微信/飞书/Slack 兼容，按 URL 主机自动识别报文格式；绝不抛、失败只记服务端日志、未配静默）——这是"必定有人看"的平台读者，不依赖用户开订阅。**仍缺的一环**：平台 webhook 需要用户提供一个机器人 webhook 地址配进生产 env；告警其余部分仍依赖真实订阅开启。`wrangler tail` 在本机需带 `HTTPS_PROXY`（`watch.cloudflare.com` 被污染 DNS）。设计见 [docs/design-cron-scheduler-20261006.md](docs/design-cron-scheduler-20261006.md) §4.6（该节旧版"与 GitHub run 变红等价"已作废）与 [docs/design-notification-channels-20261010.md](docs/design-notification-channels-20261010.md) §10，明细见 handoff item132–140 与 item162。


### 内核与 I/O 分离（硬约束）

- `analyzer-core` 不发请求、不读数据库、不读文件系统；输入是采集后的结构化数据，输出是画像，便于对固定夹具做单测。
- `github-source`（Octokit/GraphQL）与 `gitee-source`（Gitee v5 REST-only）是两个 `EvidenceSource`，都产出证据源无关的 `AnalyzerInput`，analyzer 内核不感知来源（`analyze(input,{platform})` 仅切换主体标识与数据来源 caveat）；未来作品集等以同接口新增，内核不改。

## 数据访问抽象层与迁移

### 所有 DB 访问收敛到单一持久化模块（硬约束，对齐 agent-world）

- 设唯一持久化/仓储抽象（如各服务内的 `db.ts` / repository），对外只暴露 `getX/insertX/listX` 等方法；**业务模块内禁止裸 SQL、禁止直接调用驱动/Drizzle 查询**。
- **SQL 方言差异只允许出现在该模块内部**（W3-6 起落地 Postgres/SQLite 双轨：业务只依赖统一 async 仓储接口与 `createStorage()` 工厂，按 `DB_DRIVER` 切换，见 [docs/design-storage-dual-dialect-20260911.md](docs/design-storage-dual-dialect-20260911.md)）；Drizzle 只在这层内部做类型化查询，调用方不感知。
- 数据库字段 `snake_case`，TS 字段 `camelCase`，转换集中在数据访问层。

### 迁移规范

- 结构变更只通过 **`db/migrations/{sqlite,postgres}/NNN_verb_snake_case.sql`** 编号文件（两侧各一份、编号文件名对齐），规则（文件头、幂等、`COMMENT ON`、只追加不重写、回滚）见 [MIGRATION_CONVENTION.md](MIGRATION_CONVENTION.md)。
- W1 已落地：迁移器（按序应用）、`scripts/migrate-down`（回滚一步，无安全 down 则拒绝）、`migrations.test.ts`（干净库顺序加载/编号连续/关键表存在），实现见 `packages/storage`。**W3-6 已扩展为双方言**：`db/migrations/{sqlite,postgres}` 对称目录、双方言 schema/迁移文本一致性测试防漂移、`postgres-behavior.test.ts` 仅在 `DATABASE_TEST_URL` 存在时实跑（否则 skip）；CI 提供 `postgres:16-alpine` service 并注入该变量，双方言测试在流水线真实 PG 上实跑；新增/改表必须两侧各一份编号文件名对齐的迁移，`bash tools/check-migrations.sh` 会校验对齐。
- M1 核心表：`profiles`（画像快照 JSONB + analyzerVersion + 时间窗）、`evidence`、`analysis_jobs`、`waitlist`；演示模式 006–008（demo_sessions/demo_ip_windows 等）；账号主脊 010 `accounts`、011 `auth_sessions`（GitHub/Gitee 双 OAuth 登录 + 本人认领，2026-09-18/19 落地）。Gitee OAuth 仅差真实 App 凭证首次冒烟（见 deferred）。
- 画像存**快照**而非实时重算，避免源数据变化导致已分享结论漂移；优先存**证据指针与精简原始快照（带 ETag）**，不做无标注全量拷贝。

## GitHub 采集与外部约束

- 只用官方 **Octokit**，启用 throttling / retry 插件处理次级限频；**凭证只在服务端，绝不下发前端、不入 Git**。
- 限额以 GitHub 官方文档当期值为准（2026-09-18 已复核精确值，写回技术选型 6.7）：非企业 installation token 起步 REST 约 5,000 次/小时、GraphQL 约 5,000 点/小时，>20 仓库/组织成员逐档加成、上限均 12,500/小时；GitHub App 额度更高。
- 必须实现：单画像调用预算、ETag 条件请求、缓存优先、限频退避、剩余额度监控。
- GraphQL 查询越大点成本越高，**不要假设它必然比 REST 省**，关键取法先做 spike 实测。

## 代码规范

- TypeScript strict 必须通过；避免 `any` 与不必要的类型断言；所有外部输入与 LLM 输出用 Zod 校验。
- 共享类型与画像契约只放在 `packages/shared`（含 P2 预留的 `JobPosting`，source+sourceUrl 去重唯一键），全链路复用，禁止各处重复定义。
- 能力/真实性结论必须挂 `evidenceRefs`；**无证据不下结论，证据不足走 `insufficient_data`**。
- 用户可见文案**中英双语并行**（决策 #4 海内外同步，落地即 i18n，见下条），内部标识、代码命名、GitHub 内容用英文。
- **i18n（报告页/UI 落地起执行）**：用户可见字符串一律走 `t()`，先加中文 key 再加同构英文 key，禁止在组件硬编码用户可见文案（仅代码注释、术语数据、输入 placeholder 示例、语言切换器本身可例外）；用一致性测试守护中英文 key 对齐。各前端字典独立（report 与 extension 各一套）；扩展无 URL 语言段，语言取 localStorage 覆盖 + `navigator.languages` 协商，其 MV3 manifest/商店元数据走 Chrome 原生 `_locales`（`__MSG_*__`，目录用 `zh_CN`），详见 docs/design-i18n-20260910.md 第 8 节。
- **内核散文的语言归属（与上条并列，改画像输出或交付物渲染前必读）**：`analyzer-core` 写进快照的句子（`summary.headline`、`collaboration.prSummary`、`activity.cadenceSummary`、信号 `label`/`detail`、`improvementSuggestions`）是**数据层英文原文**，全链路存档与 API 都以此为准；面向读者的句子由 **`packages/shared` 的 composer** 现拼——`composeHeadline` / `composePrSummary` / `composeSeniorityBand` / `composeSkillDepthLabel` / `composeImprovementSuggestion`，一律是 `(facts | code, locale) => string`。三条硬规矩：①渲染侧**只认 `code` 与 facts，绝不按英文句子匹配**（改文案不能让渲染分支失效）；②**取不到的事实不许编**，退回快照英文原句也比猜数好（例：外部 merged PR 数不在快照里，`externalMergedContributions` 是去重仓库名 ≤5，不能当 PR 数用）；③若内核改调 composer 而**输出必须逐字节不变，用写在测试里的旧字面量钉住**，这样不升 `RULE_VERSION`（升了就意味着同一版本对应两套输出，缓存与分享链接失去可复现性）。内核散文要新增可本地化字段时，先补 `facts` 再升规则版本（见 T33）。
- **设计 token（UI 落地起执行）**：颜色/间距/圆角/阴影用 CSS 变量，禁止散落 `#hex/rgb/hsl` 与硬编码尺寸；不写带 hex fallback 的 `var(--x, #xxx)`。token 单一事实源在 `packages/ui-tokens/tokens.css`（`:root, :host` 双选择器），新前端只消费不另立色板；扩展在 Shadow DOM 内 `:host` 作用域加载，颜色字面量由 tokens-guard 测试守护，详见 docs/design-tokens-20260910.md 第 8 节。
- 未经明确需求不引入新框架/状态库/中间件（尤其不在 MVP 引入 Redis、消息队列、clone 沙箱，见 deferred）。
- 最小权限：新增 GitHub scope、环境变量、对外接口时说明用途。

## 测试与验证

- 测试**就近放置**：`*.test.ts` / `*.test.tsx`，Vitest；E2E 用 Playwright。
- **E2E 里的地址一律写 IPv4 字面量（`http://127.0.0.1:<port>`），不要写 `localhost`**：webServer 绑的是
  `--host 127.0.0.1`，而 macOS 上 `localhost` 优先解析 `::1`——本机若同时开着**别的 Astro 项目**的 dev
  server，它会接住 Playwright 的每一次导航并返回它自己的 404 页，症状是整批用例死在 `waitForHydrated`
  上、看起来像「岛全不水合」。会话 Cookie 只有同域才发，所以 `baseURL` 与 `addCookies({ domain })`
  **必须一起改**，只改一边会把登录类用例换成另一种失败（2026-10-08 实修，见 handoff item140）。
  **大规模 E2E 变红时，先读 `test-results/<失败用例>/error-context.md` 的页面快照**——一条快照就能
  分清「访问错了东西」与「代码坏了」，省掉一整轮误诊。
- **`analyzer-core` 测试优先级最高**：基于 `tests/fixtures` 脱敏夹具覆盖每条真实性信号，以及"证据不足→`insufficient_data`"分支。
- **默认确定性**：测试不打真实 GitHub、不调真实 LLM，外部响应一律用录制夹具/fake；API/Worker 对夹具做集成测试；Playwright 覆盖"输入用户名→生成→报告→分享"主链路。**求职工作台另有「真全栈」E2E**（`pnpm e2e:agent`，配置 `playwright.agent.config.ts`、用例与夹具在 `e2e/agent/`）：真 Chromium → 真 `apps/api`（真 Hono + 真 SQLite + 真迁移）→ 真报告页 SSR，**不 mock 任何 API**，因此能抓到只在真链路暴露的字段/契约错配（2026-10-03 的「工作台下载简历 404」就靠它抓出并钉成回归；夹具刻意让来源原生 `jobId` ≠ 岗位池主键）。夹具岗位由 `e2e/agent/global-setup.ts` 直接写库，零网络、档位与条数可预期；CI 独立一步跑并上传 artifacts。扩展另有独立 E2E（`pnpm e2e:extension`，配置 `playwright.extension.config.ts`、用例在 `e2e/extension/`）：`launchPersistentContext` + `--headless=new` 加载 unpacked MV3，route 拦截 ATS 页与全部 API，覆盖 content script 注入/Shadow DOM 面板/岗位匹配区块，不连真实 ATS、不打网络。
- **storage 的真实 Postgres 行为测试**（`packages/storage/src/postgres-behavior.test.ts`，2026-10-11 实数 **17 例**；用例数会漂移，复述前先跑 `grep -c '^  pgIt(' packages/storage/src/postgres-behavior.test.ts`——`grep -c 'pgIt('` 会多算 helper 定义一行）：CI 与有 Docker 的机器用 `DATABASE_TEST_URL` 指向真实 PG 实跑（CI 已配 `postgres:16-alpine` service）；无该变量时自动起 embedded-postgres，起不来则整文件 skip（不是失败）。**已知 macOS 兼容问题**：embedded-postgres 18.1.0-beta.15 内置 PG 二进制在部分 macOS（2026-09 在 macOS 26 实测）启动即 FATAL `postmaster became multithreaded during startup`，与 LC_ALL/Node 无关，属系统级问题；本机要让这些用例转绿，用 Docker PG 并设 `DATABASE_TEST_URL=postgres://...`（`docker compose --profile with-pg up -d`，或一次性临时容器）。⚠️ **套件内部分用例用固定主键、依赖库内干净状态**（如 `prof-pg-owner`）——对同一库连跑两遍会假红，复跑前先换干净库（2026-10-06 实测踩过）；新增用例**必须给自己造的行加随机后缀**（2026-10-11 实测：`job_run_events` 的同刻排序用例先用固定 `evt-*` 主键，连跑第二遍即假红）。测试已对该失败路径做健壮性处理（非 Error reject 防御、teardown 限时不挂 hook），排查时看 `[postgres-behavior] ... tests skip:` 警告里的真实原因。
- **文档即被测面**：五条仓库级守护随 `pnpm -r test` 在 CI 实跑（与既有约定同放 `apps/api/src`）——`api-doc-consistency.test.ts` 钉 docs/API.md 路由双向对齐、`env-doc-consistency.test.ts` 钉「代码读取的 env ↔ `.env.example` ↔ docs/API.md ↔ 部署执行单 E3 总表」与演示模式默认值、`doc-links.test.ts` 钉全仓 Markdown 相对链接可达、`doc-commands.test.ts` 钉现行文档里出现的命令真的可跑（根/包 package.json 有该 script、`tools/*.sh` 存在、写到的 `apps|packages/*/dist/...` 入口所属包在）、`doc-anchors.test.ts` 钉**活文档里的 `file:line` 锚点必须解析到真实行**（实现单一事实源 `tools/check-doc-anchors.mjs`；归档与"某日评审"按时间点记录惯例排除）。**引用已失效的历史行号时不要写成 `path:line`，写成"该文件 517 行"**——前者是活锚点、会被守护判红。新增/改名 script、脚本文件、文档或 env 变量时以这五条的报错为准，不要靠人眼对齐；每条守护都带「至少检查 N 处」的反空转断言。
- 交付前：`pnpm -r typecheck` + 相关测试 + `pnpm -r build` + `git diff --check`，并在汇报中说明验证覆盖与未覆盖项。

## 工程化门禁

- **PR 合并前三件套全绿**：typecheck / build / test；CI 建立后以 PR 上 Actions 为准（含 `pnpm audit --audit-level=high` 依赖审计与 gitleaks 密钥扫描）。
- **gitleaks 配置在仓库根 [.gitleaks.toml](.gitleaks.toml)**：新增 allowlist 必须能说明「被标记的值本身不是凭证」，并按值结构放行（当前仅一条：扩展 manifest `key` 的 RSA 公钥前缀）。两条硬约束——**保留 `[extend] useDefault = true`**（漏写会整体替换默认规则集、等于关闭全部扫描）；**不要用 `paths` 放行整个文件**（CI 用的 gitleaks 8.24.3 不遵守 `condition = "AND"`、会退化成 OR，路径 + 正则等于「该文件内所有 finding 都放行」）。改配置后用 CI 同版本在真实 commit range 上复跑，并植入探针确认真凭证仍会被报出。
- pre-commit（husky）至少跑 `pnpm -r typecheck`；脚手架期补齐 `.husky/pre-commit` 与 `.github/workflows/ci.yml`。

## Commit Message 规范

完整规则以 [git-commit-message.md](git-commit-message.md) 为准，要点：

```text
<type>(<scope>): <imperative English summary>

<English body explaining the purpose>
```

- type：`feat` / `fix` / `refactor` / `chore` / `docs` / `test` / `style` / `perf`
- scope 建议：`analyzer` / `github` / `api` / `worker` / `cli` / `report` / `db` / `docs` / `build`
- subject 为英文祈使句、≤50 字符；每个 commit 必须有简短英文 body 说明目的。
- **原子提交**：一个 commit 只做一件事；文档/配置/测试/功能/修复互不混提。
- 保留作者为用户本人，**不添加 AI co-author**；用户未明确要求时不 push。

### GitHub 内容语言

所有写入 GitHub 的内容必须用英文：Issue/PR 标题与描述、comments、reviews、commit/merge/tag message、Release、Actions 的 workflow/job/step/artifact 名称。本地中文文档、代码注释、面向用户中文文案与中文汇报不受限。

**本仓库不使用 GitHub Issues**：仓库里出现的 `#N` 一律指 **PR 号**或 `docs/deferred-items.md` / handoff 内的条目标号，因此 PR 标题与描述**不得写 `Closes #N` / `Fixes #N`**（会误关联到同名 PR 或指向空）；要指向缓做条目时写成 "resolves the deferred item recorded in `docs/deferred-items.md`"。

## Git 工作流

涉及提交、push、PR、合并、Actions、发布或分支同步时，必须先读并严格执行 [PULL_REQUEST_WORKFLOW.md](PULL_REQUEST_WORKFLOW.md)。本节只定义通用约定。

### 分支职责

| 分支 | 用途 |
| --- | --- |
| `main` | 稳定版本，**只能经 PR 合并**（禁止直接提交） |
| `dev` | 日常开发集成分支：**日常改动直接在此提交并 push**（2026-09-10 起，单人开发不做强制分支） |
| `feature/<描述>`、`fix/<描述>`、`chore/<描述>` | **可选**：需要独立 review / 长生命周期 / 实验性改动时才开，合入后删除 |

- **默认直接在 `dev` 上作业**：提交前 `fetch` + `pull --rebase`，本地三件套通过后再 push。
- `main` 例外：**永远不在 `main` 上直接提交**，只能由 `dev → main` 的真实 PR 合入。
- 需要临时分支时，从最新 `dev` 切出；合并后删除本地与远端临时分支（squash 合并后需 `git branch -D`）。
- 操作任何分支前先 `fetch` 并 `pull --rebase`；工作区不干净时先保护现有改动，不丢弃用户修改。
- **写任何「已 push / 未 push / 已合入 main」的结论前必须先 `git fetch` 再实查**（`git rev-parse origin/dev`、`git rev-list --count origin/main..dev`、`gh pr list`）：用户会在 agent 作业期间并行 push 与合并 PR，同一批工作内该声明可在几十分钟内失效三次。**handoff 里不再写 push/合并态断言**——`pr-helper-by-bayernjf` 自动化会在 push 后约 5 分钟内自动建并合 `dev → main` PR，断言写完即过期；只写 **hash、PR 号与查询命令**，让下一位实查。
- rebase/merge/pull 冲突时**立即停止并列出冲突文件，不自动解决**；不对共享分支 force push。
- 不擅自提交/push/PR/合并，只有用户明确要求时才执行。

### PR 描述模板

```markdown
## Summary
- ...

## Scope
- [ ] Analyzer core
- [ ] GitHub source
- [ ] API / Worker
- [ ] Report UI
- [ ] Database / migration
- [ ] Tests
- [ ] Documentation

## Validation
- [ ] `pnpm -r typecheck`
- [ ] `pnpm -r build`
- [ ] `pnpm -r test`
- [ ] `bash tools/check-migrations.sh`
- [ ] `git diff --check`
```

## 安全与秘密

- 不提交 `.env`、`.env.*.local`、GitHub token、用户数据；新增环境变量必须同步 `.env.example`。
- GitHub 访问令牌、未来的 LLM 密钥只存在于服务端环境变量/密钥管理，不进源码、构建产物或 Git 历史。
- 不执行、不 clone 不受信任的仓库代码（MVP 直接不 clone）。
- 不修改/删除与当前任务无关的用户改动与未跟踪文件；不执行破坏性 Git 命令，除非用户明确要求。

## 全局文档与 Git 规范

- Git 分支、提交、PR：优先读本地 `../bayjf/docs/GIT-CONVENTION.md`；远程/CI 兜底读 [GitHub](https://github.com/bayernjf/bayjf/blob/dev/docs/GIT-CONVENTION.md)。
- 文档目录、命名、handoff 与归档：遵循 [`bayjf/docs/DOC-CONVENTION.md`](https://github.com/bayernjf/bayjf/blob/dev/docs/DOC-CONVENTION.md)。
- 本仓文档入口：[`docs/README.md`](docs/README.md)。
