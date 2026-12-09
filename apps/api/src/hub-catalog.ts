/**
 * model-hub 目录同步（W5-1）。
 *
 * 内置面不再由本地 admin 手工维护：本服务用 @bayjf/model-kit 拉取 hub
 * 投影，把**文本模型元数据**同步到 llm_catalog_models（本地缓存表，加
 * source='hub' / revision / assignment_id），并刷新进程内 catalogCache。
 *
 * 凭证纪律：hub 投影含 api_key，但**绝不落本地表**——它只留在 model-kit 的
 * 0600 缓存里，运行时由 hub 解析（见 llm-resolve）。这样本地表仍保持纯元数据，
 * 与既有「凭证不进目录」的白名单不变量一致。
 *
 * job-agent 只消费文本模型，非文本投影不进本地表。
 */
import {
  initModelKit,
  type DriverFactory,
  type ModelKit,
  type ResolvedModel,
  type TestResult,
  postUsage,
} from '@bayjf/model-kit';
import {
  LlmCoverLetterProvider,
  LlmJdExtractionProvider,
  LlmResumePolishProvider,
  OpenAICompatibleClient,
  llmTemperatureFromEnv,
  llmTimeoutFromEnv,
  providerFromBaseUrl,
  type CatalogCache,
  type CoverLetterProvider,
  type LlmFetch,
  type MeteredResumePolishProvider,
} from '@jobagent/llm';
import { LlmResponseError } from '@jobagent/llm';
import type { NewLlmCatalogModel } from '@jobagent/storage';
import type { LlmCatalogModel } from '@jobagent/shared';
import type { ApiRepos } from './routes/types.js';

export interface HubCatalogConfig {
  hubUrl: string;
  token: string;
  cachePath: string;
  fetchImpl?: typeof fetch;
}

export interface HubSyncResult {
  /** 同步所依据的 hub catalog revision。 */
  revision: number;
  /** 拉到的文本模型数。 */
  pulled: number;
  /** 写入本地表的行数。 */
  synced: number;
}

export interface ResolvedBuiltin {
  cover: CoverLetterProvider;
  polish: MeteredResumePolishProvider;
  /** JD 抽取同样走 hub 投影，否则这条链路的 token 永远进不了 hub 账本。 */
  jd: LlmJdExtractionProvider;
  /** 解析到的 hub 投影模型（含 assignmentId/定价，供用量上报）。 */
  model: ResolvedModel;
}

export interface HubCatalog {
  readonly kit: ModelKit;
  /** 拉取最新投影并同步到本地表 + 刷新缓存。 */
  sync(): Promise<HubSyncResult>;
  /**
   * 解析内置面 provider：取 hub 投影的主文本模型（凭证来自 kit 缓存），
   * 构造 cover/polish。无文本模型时返回 null（调用方按 none 处理）。
   */
  resolveBuiltin(): Promise<ResolvedBuiltin | null>;
  /** L3：验证 token 与清单可达。 */
  ping(): ReturnType<ModelKit['pingHub']>;
  /** L4：按 alias 解析并跑最小真实调用。 */
  test(
    alias: string,
    opts?: { deep?: boolean },
  ): ReturnType<ModelKit['testConnection']>;
  /**
   * 把内置面一次成功调用的用量上报到 hub（POST /pub/v1/usage，含
   * assignment_id）。fire-and-forget：解析/上报失败绝不影响主链路。
   */
  reportUsage(input: HubUsageInput): Promise<void>;
}

export interface HubUsageInput {
  feature: string;
  assignmentId: string;
  promptTokens?: number | undefined;
  completionTokens?: number | undefined;
}

/** 投影文本模型 → 本地目录行（纯元数据；凭证不进表）。 */
function projectToCatalog(models: readonly ResolvedModel[]): LlmCatalogModel[] {
  let defaultAssigned = false;
  return models.map((m, index) => {
    const isPrimary = m.role === 'primary';
    const isDefault = isPrimary && !defaultAssigned;
    if (isDefault) defaultAssigned = true;
    return {
      id: m.alias ?? m.assignmentId,
      provider: providerFromBaseUrl(m.baseUrl),
      model: m.model,
      enabled: true,
      isDefault,
      sortOrder: index,
      modalities: ['text'],
    } satisfies LlmCatalogModel;
  });
}

/** 投影文本模型 → 落库行（含 hub 投影字段）。 */
function projectToRows(
  models: readonly ResolvedModel[],
  catalog: readonly LlmCatalogModel[],
  revision: number,
  now: string,
): NewLlmCatalogModel[] {
  return models.map((m, index) => {
    // catalog is projectToCatalog(models), so indices line up by construction.
    const base = catalog[index];
    if (!base) throw new Error('catalog projection index mismatch');
    return {
      ...base,
      source: 'hub',
      revision,
      assignmentId: m.assignmentId,
      createdAt: now,
      updatedAt: now,
    };
  });
}

/** 把 LlmClient 失败映射为 L4 结果错误码。 */
function mapClientError(err: unknown): TestResult['error'] {
  if (err instanceof LlmResponseError) {
    const status = err.detail?.status;
    if (status === 401) return { code: 'unauthorized' };
    if (status === 403) return { code: 'forbidden' };
    if (status === 404) return { code: 'model_not_found' };
    if (status === 429) return { code: 'rate_limited' };
    if (err.detail?.kind === 'timeout') return { code: 'network', hint: 'timed out' };
    return { code: 'server_error', detail: err.message };
  }
  return { code: 'network', detail: err instanceof Error ? err.message : String(err) };
}

/**
 * hub 投影里逐模型声明的采样温度。adapter 是宽松 bag（`[key: string]: unknown`），
 * 只认有限数，其余按未声明处理。上游可能只接受固定值：Ark `ark-code-latest`
 * 对 0.3 直接回 HTTP 400，而各 feature 默认温度全在被拒区间——投影已经给了
 * 正确答案（`adapter.temperature=1`），消费端不读就等于把它丢掉。
 */
function adapterTemperature(model: ResolvedModel): number | undefined {
  const raw = model.adapter?.temperature;
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : undefined;
}

/**
 * L4 driver factory：用 job-agent 自己的 LlmClient（OpenAICompatibleClient）
 * 跑最小 JSON 调用，验证模型能完成 job-agent 实际需要的 JSON 任务，而不是
 * 走 model-kit 的通用 probe。fetchImpl 透传（测试用假 fetch，生产用真实 fetch）。
 */
function createLlmDriverFactory(fetchImpl?: LlmFetch): DriverFactory {
  return (model: ResolvedModel) => ({
    probe: async () => {
      const start = Date.now();
      const client = new OpenAICompatibleClient({
        baseUrl: model.baseUrl,
        apiKey: model.apiKey,
        model: model.model,
        provider: providerFromBaseUrl(model.baseUrl),
        temperature: adapterTemperature(model) ?? llmTemperatureFromEnv(),
        timeoutMs: llmTimeoutFromEnv(),
        ...(fetchImpl ? { fetchImpl } : {}),
      });
      try {
        await client.generateJson({
          messages: [
            { role: 'system', content: 'Reply with a JSON object.' },
            { role: 'user', content: 'Return {"ok":true}' },
          ],
          temperature: 0,
        });
        return { ok: true, latency_ms: Date.now() - start, scope: 'L4' };
      } catch (err) {
        return {
          ok: false,
          latency_ms: Date.now() - start,
          scope: 'L4',
          error: mapClientError(err),
        };
      }
    },
  });
}

/**
 * 构建 hub 目录同步服务：初始化 model-kit（拉取 + 缓存兜底），但不立即写库
 * （首次写库由 sync() 触发，通常在启动后或 admin 手动同步时）。
 */
export async function createHubCatalog(
  config: HubCatalogConfig,
  repos: ApiRepos,
  catalogCache: CatalogCache,
): Promise<HubCatalog> {
  const driverFactory = createLlmDriverFactory(config.fetchImpl as LlmFetch | undefined);

  const kit = await initModelKit({
    hubUrl: config.hubUrl,
    token: config.token,
    cachePath: config.cachePath,
    ...(config.fetchImpl ? { fetch: config.fetchImpl } : {}),
  });

  const sync = async (): Promise<HubSyncResult> => {
    await kit.refresh();
    const textModels = kit.list('text');
    const catalog = projectToCatalog(textModels);
    const revision = kit.revision ?? 0;
    const now = new Date().toISOString();
    const rows = projectToRows(textModels, catalog, revision, now);
    await repos.llmCatalog.replaceAll(rows);
    catalogCache.refresh(catalog);
    return { revision, pulled: textModels.length, synced: rows.length };
  };

  const reportUsage = async (input: HubUsageInput): Promise<void> => {
    const model = kit
      .list('text')
      .find((m) => m.assignmentId === input.assignmentId);
    if (!model) {
      // 静默丢弃会让账本出现"产品在用、hub 没记录"的空档：目录里认不出这个
      // assignment 本身就是需要人看的不一致，不能只 return。
      console.warn('[hub] usage dropped: assignment not in catalog', input.assignmentId);
      return;
    }
    await postUsage(
      config.hubUrl,
      config.token,
      config.fetchImpl ?? fetch,
      {
        project: 'job-agent',
        feature: input.feature,
        billingSource: 'builtin',
        model,
        inputTokens: input.promptTokens,
        outputTokens: input.completionTokens,
        httpStatus: 200,
      },
      // kit 的 postUsage 默认把失败吞掉（计费不许打断业务），观察者是唯一出口。
      // 4xx 是我们发了 hub 拒收的东西（feature 不在枚举、token 失效），按错误报。
      (reason) => {
        const status = /HTTP (\d{3})/.exec(reason)?.[1];
        const rejected = status !== undefined && status.startsWith('4');
        console.error(
          `[hub] ${rejected ? 'usage report rejected' : 'usage report failed'}: ${reason}`,
        );
      },
    );
  };

  const resolveBuiltin = async (): Promise<ResolvedBuiltin | null> => {
    let primary: ResolvedModel;
    try {
      primary = kit.primary('text');
    } catch {
      return null;
    }
    const client = new OpenAICompatibleClient({
      baseUrl: primary.baseUrl,
      apiKey: primary.apiKey,
      model: primary.model,
      provider: providerFromBaseUrl(primary.baseUrl),
      temperature: adapterTemperature(primary) ?? llmTemperatureFromEnv(),
      // 投影只声明 temperature，不声明超时；漏读 LLM_TIMEOUT_MS 会让这条路径
      // 永远卡在客户端默认 30s，而推理模型一次润色实测就要 23–30s。
      timeoutMs: llmTimeoutFromEnv(),
      // 注入的 fetch 必须透传：漏掉它，测试里的 polish/cover 调用会带着夹具占位密钥
      // 打到真实上游（实测收到 Ark 的 401），违反「测试零网络」硬约束。
      ...(config.fetchImpl ? { fetchImpl: config.fetchImpl as LlmFetch } : {}),
    });
    return {
      cover: new LlmCoverLetterProvider(client),
      polish: new LlmResumePolishProvider(client),
      jd: new LlmJdExtractionProvider(client, {
        temperature: adapterTemperature(primary) ?? llmTemperatureFromEnv(),
      }),
      model: primary,
    };
  };

  return {
    kit,
    sync,
    resolveBuiltin,
    ping: () => kit.pingHub(),
    test: (alias, opts) =>
      kit.testConnection(alias, { deep: opts?.deep, driverFactory }),
    reportUsage,
  };
}
