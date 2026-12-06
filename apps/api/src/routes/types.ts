/**
 * API 层共享类型（从原 index.ts 抽出，Q1 单文件拆分）。
 * 测试仍从 `../index.js` 导入（index.ts re-export 本文件），保持调用方不变。
 */
import type {
  IAccountsRepository,
  IAnalysisJobsRepository,
  IApplicationsRepository,
  IInterviewsRepository,
  IAuthSessionsRepository,
  IDemoSessionsRepository,
  ILlmCatalogRepository,
  IProfilesRepository,
  IProfileRemovalRequestsRepository,
  IJobPostingsRepository,
  IJobPreferencesRepository,
  IJobRunsRepository,
  IJobRunEventsRepository,
  ISubmitIntentsRepository,
  IEvidenceRepository,
  IClaimVerificationsRepository,
  IUserLlmConfigsRepository,
  IExtensionAuthCodesRepository,
  ICronHeartbeatRepository,
  ColumnRequirement,
  IApiTokensRepository,
  ISearchPresetsRepository,
  ISearchRunsRepository,
  INotificationSubscriptionsRepository,
  IUsageEventsRepository,
  UsageRecorder,
  IFunnelEventsRepository,
  IProfileEventsRepository,
  FunnelRecorder,
} from '@jobagent/storage';
import type { Principal } from '@jobagent/shared';
import type { DemoConfig } from '../demo-config.js';
import type { LlmQuotaConfig } from '../llm-quota.js';
import type { AuthConfig } from '../auth-config.js';
import type { AuthProvider } from '../auth-provider.js';
import type { ResumePolishProvider } from '@jobagent/resume-core';
import type { CatalogCache, CoverLetterProvider } from '@jobagent/llm';
import type { ClaimOneResult } from '@jobagent/worker';
import type { MaintenanceTask } from '../cron-jobs.js';
import type { AgentConfig } from '../agent-config.js';
import type { HubCatalog } from '../hub-catalog.js';

export interface ApiRepos {
  jobs: IAnalysisJobsRepository;
  profiles: IProfilesRepository;
  jobPostings: IJobPostingsRepository;
  evidence: IEvidenceRepository;
  demoSessions: IDemoSessionsRepository;
  applications: IApplicationsRepository;
  interviews: IInterviewsRepository;
  accounts: IAccountsRepository;
  authSessions: IAuthSessionsRepository;
  /** 画像移除申请单（审计 S3，按主体撤回的公开申请通道） */
  profileRemovalRequests: IProfileRemovalRequestsRepository;
  /** 求职偏好集（迁移 018，求职 Agent 阶段 1） */
  jobPreferences: IJobPreferencesRepository;
  /** 求职任务状态机实例（迁移 019） */
  jobRuns: IJobRunsRepository;
  /** 求职任务迁移审计日志（迁移 020，可回放） */
  jobRunEvents: IJobRunEventsRepository;
  /** 待投票据 / 人机闸票据（迁移 021） */
  submitIntents: ISubmitIntentsRepository;
  /** 内置模型目录（LLM 供给 P0，迁移 024） */
  llmCatalog: ILlmCatalogRepository;
  /** BYOK 模型配置（LLM 供给 P0，迁移 025） */
  userLlmConfigs: IUserLlmConfigsRepository;
  /** 一次性授权码（扩展登录态，迁移 026） */
  extensionAuthCodes: IExtensionAuthCodesRepository;
  /** 扩展长期 Bearer 凭证（扩展登录态，迁移 027） */
  apiTokens: IApiTokensRepository;
  /** 逐条声明核验结论（决策 #23，迁移 029） */
  claimVerifications: IClaimVerificationsRepository;
  /** cron 消费通道存活信号（迁移 031；API cron 端点写、/health?deep=1 读） */
  cronHeartbeat: ICronHeartbeatRepository;
  /** 筛选条件预设（指令式搜岗，迁移 032） */
  searchPresets: ISearchPresetsRepository;
  /** 指令式全网搜岗任务（指令式搜岗，迁移 032） */
  searchRuns: ISearchRunsRepository;
  /** 触达通道订阅（决策 #25，迁移 034；行的存在性即 opt-in） */
  notificationSubscriptions: INotificationSubscriptionsRepository;
  /** 成本回采用量事件（决策 #25 ④，迁移 038；写口只经 UsageRecorder，读侧聚合查询） */
  usageEvents: IUsageEventsRepository;
  /** 验证漏斗匿名事件（design-funnel-analytics-20261015，迁移 040；写口只经 FunnelRecorder） */
  funnelEvents: IFunnelEventsRepository;
  /** 画像归属/破坏性操作审计（评审 P1-1，迁移 043；DELETE 级联前落 deleted 事件） */
  profileEvents: IProfileEventsRepository;
  /** 深健康检查（SELECT 1 往返）；由持久化层提供，/health?deep=1 使用 */
  ping: () => Promise<void>;
  /** 迁移漂移守卫（deferred「迁移漂移守卫」）：核对实际 schema 关键列，返回缺失列表 */
  verifyRequiredColumns: (requirements: ColumnRequirement[]) => Promise<string[]>;
}

export interface ApiDeps {
  /** 注入仓储（测试用内存库；生产默认 createStorage） */
  repos?: ApiRepos;
  /** 注入"现在"（测试确定性） */
  now?: () => string;
  /**
   * 注入单调时钟（epoch ms），用于墙钟预算（JD LLM 预算 / tick 截止时刻）。
   * 默认 Date.now；测试注入可控时钟后预算判断不再依赖真实耗时与机器负载。
   */
  nowMs?: () => number;
  /** 注入演示配置（测试用；默认从环境变量加载） */
  demoConfig?: DemoConfig;
  /** 注入内置 LLM 账号配额（决策 #29）；默认从 LLM_ACCOUNT_RATE_PER_HOUR 加载 */
  llmQuota?: LlmQuotaConfig;
  /** 注入账号/OAuth 配置（测试用；默认从环境变量加载） */
  authConfig?: AuthConfig;
  /**
   * GitHub OAuth provider。
   * 不传（undefined）= 按 GITHUB_OAUTH_* env 自动构造（未配置则为 null，登录路由 501）；
   * 显式传 null = 强制禁用；测试注入 FakeAuthProvider 走完整登录链路、不打网络。
   */
  githubAuthProvider?: AuthProvider | null;
  /**
   * Gitee OAuth provider。
   * 不传（undefined）= 按 GITEE_OAUTH_* env 自动构造（未配置则为 null，登录路由 501）；
   * 显式传 null = 强制禁用；测试注入 FakeAuthProvider(platform='gitee') 走完整登录链路、不打网络。
   */
  giteeAuthProvider?: AuthProvider | null;
  /**
   * model-hub 统一身份 provider。
   * 不传（undefined）= 按 MODEL_HUB_URL / MODEL_HUB_TOKEN 自动构造（缺一则为 null，登录路由 501）；
   * 显式传 null = 强制禁用；测试注入 FakeAuthProvider(platform='model-hub') 走完整登录链路。
   */
  hubAuthProvider?: AuthProvider | null;
  /**
   * 简历 LLM 润色 provider（设计 §7/§10 #4）。
   * 不传（undefined）= 按服务端 LLM_* 环境变量自动构造（无 LLM_API_KEY 则为 null，默认关闭走规则版）；
   * 显式传 null = 强制关闭；测试注入 FakeLlmClient 包装的 provider。
   */
  resumePolish?: ResumePolishProvider | null;
  /**
   * 求职信 LLM provider（A 档，2026-10-03）。
   * 不传（undefined）= 按服务端 LLM_* 环境变量自动构造（无 LLM_API_KEY 则为 null，
   * 端点如实返回 LLM_NOT_CONFIGURED，不伪造求职信）；显式传 null = 强制关闭。
   */
  coverLetter?: CoverLetterProvider | null;
  /**
   * 单任务处理（serverless cron）。不传 = 调 @jobagent/worker 的 claimAndProcessOne
   * （读 GITHUB_TOKEN/GITEE_TOKEN）；测试注入 fake，避免打真实采集。
   */
  processJobOnce?: () => Promise<ClaimOneResult>;
  /**
   * 数据清理（serverless cron）。不传 = cron-jobs.runMaintenance（默认保留窗口）；
   * 测试注入 fake。
   */
  runMaintenance?: (task: MaintenanceTask, nowIso: string) => Promise<unknown>;
  /**
   * 求职 Agent 运行配置（阶段 1）。不传 = 按 AGENT_* env 加载（缺失则用内置默认）。
   */
  agentConfig?: AgentConfig;
  /**
   * 内置模型目录缓存（LLM 供给 P0）。不传 = 创建空缓存并尝试从仓储预载；
   * 测试注入固定缓存避免读库。
   */
  llmCatalogCache?: CatalogCache;
  /**
   * model-hub 目录同步服务（W5-1）。
   * 不传（undefined）= 按 MODEL_HUB_URL/TOKEN 自动创建（未配置则为 null）；
   * 显式注入 = 测试用 fake hub；显式 null = 强制不启用 hub。
   */
  hubCatalog?: HubCatalog | null;
  /**
   * BYOK 密钥加密钥（LLM_ENC_KEY）。不传 = 读环境变量；显式传 null = 强制禁用
   * BYOK 保存（503 ENCRYPTION_NOT_CONFIGURED）。
   */
  llmEncKey?: string | null;
  /**
   * Web Push 发送器（决策 #25-2 触达通道）。不传 = 用 web-push.ts 的 sendWebPush
   * （VAPID 未配置时返回 []，不真发）；测试注入 fake 断言告警推送。
   */
  sendWebPush?: typeof import('../web-push.js').sendWebPush;
  /**
   * 外部平台告警 webhook 发送器（2026-10-14，watch-heartbeat stale 翻转边沿用）。
   * 不传 = 用 alert-webhook.ts 的 sendAlertWebhook（读 ALERT_WEBHOOK_URL，未配即静默）；
   * 测试注入 fake 断言平台告警发送。
   */
  sendAlertWebhook?: typeof import('../alert-webhook.js').sendAlertWebhook;
  /**
   * 用量计量 recorder（决策 #25 ④ Wave A；fail-open，失败只记日志绝不阻塞主链路）。
   * 不传 = 按 repos.usageEvents 装配真实 recorder；测试注入 fake 断言埋点、
   * 或注入 createNullUsageRecorder() 显式关闭计量。
   */
  usageRecorder?: UsageRecorder;
  /**
   * 验证漏斗 recorder（design-funnel-analytics-20261015；fail-open，失败只记日志）。
   * 不传 = 按 repos.funnelEvents 装配真实 recorder；测试注入 fake 断言埋点、
   * 或注入 createNullFunnelRecorder() 显式关闭。
   */
  funnelRecorder?: FunnelRecorder;
}

/** Hono 应用环境变量类型（principal 由全局中间件注入）。 */
export interface HonoEnv {
  Variables: { principal: Principal };
}
