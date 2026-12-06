/**
 * Router 共享依赖（Q1 单文件拆分）。
 * createApp 组装出一个 RouteDeps，各域 register 函数从中解构所需名字，
 * handler 逻辑与原 index.ts 完全一致（仅把闭包变量改为从 d 取）。
 */
import type { Context } from 'hono';
import type { AgentRepos } from '../agent-runner.js';
import type { AgentConfig } from '../agent-config.js';
import type { AuthProvider } from '../auth-provider.js';
import type { ResumePolishProvider } from '@jobagent/resume-core';
import type { CatalogCache, CoverLetterProvider } from '@jobagent/llm';
import type { AuthConfig } from '../auth-config.js';
import type { DemoConfig } from '../demo-config.js';
import type { LlmQuotaConfig } from '../llm-quota.js';
import type { ApiDeps, ApiRepos } from './types.js';
import type { FunnelRecorder, UsageRecorder } from '@jobagent/storage';
import type { HubCatalog } from '../hub-catalog.js';

export interface RouteDeps {
  /** 全部仓储（生产 createStorage / 测试内存库） */
  repos: ApiRepos;
  /** 可注入的"现在" */
  now: () => string;
  /** 可注入的单调时钟（epoch ms），用于墙钟预算；默认 Date.now */
  nowMs: () => number;
  /**
   * 岗位新鲜窗口（天），来自 `JOB_STALE_DAYS`（默认 7），与 `/job-postings/stats` 同源。
   * 推荐给候选人与岗位匹配必须按它过滤——已关闭的岗位不该出现在"为你推荐的岗位"里。
   */
  jobStaleDays: number;
  /** 演示模式配置 */
  cfg: DemoConfig;
  /** 内置 LLM 账号级限流配置（决策 #29） */
  llmQuota: LlmQuotaConfig;
  /** 账号 / OAuth 配置 */
  authCfg: AuthConfig;
  githubProvider: AuthProvider | null;
  giteeProvider: AuthProvider | null;
  /** model-hub 统一身份 provider（未配置 MODEL_HUB_URL/TOKEN 时为 null，路由 501） */
  hubProvider: AuthProvider | null;
  /** 简历 LLM 润色（未配置为 null，规则版兜底） */
  polishProvider: ResumePolishProvider | null;
  /** 求职信 LLM 生成（A 档；未配置为 null，端点如实返回 LLM_NOT_CONFIGURED） */
  coverLetterProvider: CoverLetterProvider | null;
  /** 内置模型目录缓存（LLM 供给 P0；启动加载一次 + admin 写后显式刷新） */
  catalogCache: CatalogCache;
  /** model-hub 目录同步（W5-1；未配置为 null，维持 env 内置面） */
  hubCatalog: HubCatalog | null;
  /** BYOK 密钥加密钥（LLM_ENC_KEY env；null=未配置，BYOK 保存端点 503） */
  llmEncKey: string | null;
  /** OAuth state 签名密钥（AUTH_STATE_SECRET 或进程随机） */
  stateSecret: string;
  agentConfig: AgentConfig;
  agentRepos: AgentRepos;
  /** 加盐 IP 哈希（无可信 IP 返回 null） */
  ipHashOf: (c: Context) => string | null;
  /** cron 端点鉴权（CRON_SECRET 常量时间比较 / x-vercel-cron 回退） */
  cronAuthorized: (c: Context) => boolean;
  /** 原始注入依赖（cron override：processJobOnce / runMaintenance） */
  deps: ApiDeps;
  /** Web Push 发送器（决策 #25-2；watch-heartbeat 告警用，测试注入 fake） */
  sendWebPush: typeof import('../web-push.js').sendWebPush;
  /** 外部平台告警 webhook 发送器（2026-10-14；watch-heartbeat 边沿告警用，测试注入 fake） */
  sendAlertWebhook: typeof import('../alert-webhook.js').sendAlertWebhook;
  /** 用量计量 recorder（决策 #25 ④ Wave A；fail-open，埋点只追加 usage_events） */
  usageRecorder: UsageRecorder;
  /** 验证漏斗 recorder（design-funnel-analytics-20261015；fail-open，埋点只追加 funnel_events） */
  funnelRecorder: FunnelRecorder;
}
