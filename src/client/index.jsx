/**
 * dsh-llm-retry-settings — 客户端设置 UI（设置 → 独立分区「LLM 自动重试」）
 *
 * 绑定本插件宿主半边（src/index.ts）注册的 `dsh-llm-retry` 命名空间：
 *  - ctx.settingsScope.bind({ namespace: 'dsh-llm-retry' })
 *  - 在 settings.section 槽位注册独立分区（设置页左侧导航项「LLM 自动重试」）
 *  - inject: ["slots", "settingsScope"]，运行时由客户端 runner 注入
 *
 * 布局（v0.2 重构）：
 *  - 头部：标题和总开关，策略摘要和保存操作
 *  - 重试行为：次数、初始退避、最大退避、抖动及等待时间
 *  - 重试错误码按类别多选，勾选即合并进
 *    provider 内置列表（并集不覆盖）；自定义码也可取消
 *
 * 交互模型（草稿 + 显式保存）：
 *  - 输入只改本地草稿，标脏；「保存」批量提交变更字段并对账快照验证
 *  - 「放弃」回滚草稿；外部变更在未编辑时自动跟随
 */

const NS = 'dsh-llm-retry'
const PLUGIN_ID = 'dsh-llm-retry-settings'
const CSS_TAG = PLUGIN_ID + '/client.css'

/**
 * 设置通道的双键（2026-09-22，DSH 0.1.7-alpha.1 适配）——只用于设置，不动 locale/CSS：
 *   0.1.6 = 宿主 settings.register(NS) 注册的插件 NS；
 *   0.1.7 = profile entry id（cordis.patch.yml 的 `id: llm-retry-settings`）——
 *           SettingsForms.describe() 回的 ns 就是 `entry.options.id`，且
 *           update()/mutate() 也按 entry id 找条目，用 NS 写会抛 No configurable plugin entry。
 */
const ENTRY_ID = 'llm-retry-settings'
const NS_KEYS = [NS, ENTRY_ID]

import { useState, useCallback, useEffect, useRef, useSyncExternalStore, memo } from 'react'

// [rc.8 compat] dsh-client-web-react 移除了静态模块导出；
// bindSnapshotSelector 本是 uSES selector bridge，这里用 useSyncExternalStore 内联等价实现。
/** 宿主 OS 用户目录 + 插件日志子路径 → 绝对路径（Windows 用反斜杠）。 */
const LOG_SUBPATH = ['.dsh', 'logs', 'dsh-llm-retry-settings', 'host.log']
const logPathFromHome = (home) => {
  if (typeof home !== 'string' || home === '') return ''
  const sep = home.indexOf('\\') >= 0 ? '\\' : '/'
  return [home.replace(/[\\/]+$/, ''), ...LOG_SUBPATH].join(sep)
}

function bindSnapshotSelector(scope) {
  const subscribe = (fn) => scope.subscribe(fn)
  const getSnapshot = () => scope.getSnapshot()
  return function useSelector(sel) {
    return sel(useSyncExternalStore(subscribe, getSnapshot))
  }
}

// 与宿主 src/index.ts 的 DEFAULTS 镜像（客户端拿不到宿主导出，此处手抄，改动需两处同步）
const DEFAULTS = {
  enabled: false,
  maxRetries: 5,
  initialDelayMs: 500,
  maxDelayMs: 10000,
  jitterRatio: 0.1,
  retryableCodes: ['EMPTY_RESPONSE', 'INVALID_TOOL_ARGUMENTS', 'RATE_LIMIT', 'SERVER', 'TIMEOUT', 'TRANSPORT'],
  autoContinue: false,
  maxContinuations: 2,
  continuationPrompt: '',
  continueOnError: false,
  honorProviderRetryAfter: true,
  maxProviderRetryAfterMs: 60000,
  overrides: [],
}

// 已知错误码全集：**模型请求链路**上会作为 failure.code 出现的码——扫自 dsh-llm /
// dsh-llm-deepseek / dsh-llm-deepseek-account / dsh-llm-deepseek-api-key / dsh-llm-pi-ai /
// dsh-llm-retry 六个包的实际源码（口径复核于 2026-10-17，脚本 tools/_codes-audit*.mjs）。
// 每条带 cat 分类（见 CODE_CATEGORIES），客户端按组渲染；warn=true 的码重试基本无意义
// （琥珀色），仅特殊场景手动勾选；列表之外的码（provider 手工配置）以「自定义」虚线 chip 出现。
//
// 刻意不列（**注册/装配期**抛出，在 agent/request-error 之前，勾选也永远命中不了）：
// INVALID_ADAPTER / DUPLICATE_ADAPTER / INVALID_CATALOG / *_DIRECTORY / *_DISCOVERY /
// INVALID_MODEL_* / INVALID_PREPARED_CALL / REGISTRATION_DISPOSED / INVARIANT /
// NO_CREDENTIAL_STORE / UNSTORABLE_PROVIDER_ID。
//
// ★ 以下 5 个码是**例外，已收录**（2026-10-17 逐个核实调用点，不是凭上游 issue 推断）：
//   · NO_ADAPTER —— 由 dsh-llm/lib/index.js 的 registration() 抛。它不仅被 prepareCall 调用
//     （那条路径会被 dsh-agent-loop:1213 捕获并降级继续），还被 **adapterStream（L2314，流式路径）**
//     调用 ⇒ 请求期真会出现，属可重试的瞬时故障。
//   · ACCOUNT_SIGN_IN_REQUIRED / ACCOUNT_TOKEN_INVALID —— 由 dsh-llm-deepseek-account 的
//     resolveAuth（L452）与其 onRequestError 的 401 映射（L462）抛出；官方插件自己在
//     `scope.on("agent/error")` 里按 ACCOUNT_SIGN_IN_REQUIRED 分支处理，证明它会上抛。
//   · CLIENT_UPGRADE_REQUIRED / MODEL_UNSUPPORTED —— 由 refuse() 抛，而 refuse 经
//     dsh-llm-deepseek 适配器的 prepareCall（L2120）与 stream（L2128）里的 dependencies.admit 调用。
//
// 同样不列 LLM_STREAM_IDLE_TIMEOUT / DEEPSEEK_FILES_API_TIMEOUT：它们只是 dsh-timeout
// TimeoutReason 的 code，从不作为 failure.code 出现——卡流被适配器改写为
// LlmError(..., "TIMEOUT")（pi-ai:1883、deepseek:1627），Files API 超时则回退 base64
// 继续发请求（deepseek:1732），根本不报错。
// 分类口径：按「重试有没有恢复价值」分六组，从上到下递减。
// transient 组是官方默认列表覆盖的瞬时故障；warn=true 的码一律落在后面四组。
// 文案（分组名/说明、每个码的 tooltip）全部走字典 L.catLabel / L.catNote / L.codeDesc：
// 这里只留结构与判据 —— 硬编码中文会让英文界面里 25 条码说明与 6 个分组标题全不可读。
const CODE_CATEGORIES = ['transient', 'quota', 'request', 'content', 'auth', 'misc']

const KNOWN_CODES = [
  // —— 瞬时故障 ——
  { code: 'SERVER', cat: 'transient' },
  { code: 'TIMEOUT', cat: 'transient' },
  { code: 'TRANSPORT', cat: 'transient' },
  { code: 'EMPTY_RESPONSE', cat: 'transient' },
  { code: 'STREAM_CLOSED', cat: 'transient' },
  { code: 'MALFORMED_RESPONSE', cat: 'transient' },
  // 流式管道 case "done" 抛（dsh-llm-pi-ai:1711）：工具参数 JSON 解析失败；内核标 retryChoice
  { code: 'INVALID_TOOL_ARGUMENTS', cat: 'transient' },
  { code: 'INVALID_RESPONSE', cat: 'transient' },
  { code: 'PI_AI_ERROR', cat: 'transient' },
  { code: 'PI_AI_NOT_WARMED', cat: 'transient' },
  // 适配器路由瞬时注销（上游 anywhere-labs/dsh-desktop#1133）：请求期真的会出现，值得重试
  { code: 'NO_ADAPTER', cat: 'transient' },
  // —— 限流与配额 ——
  { code: 'RATE_LIMIT', cat: 'quota' },
  { code: 'QUOTA', cat: 'quota', warn: true },
  // —— 请求与参数 ——
  { code: 'INVALID_REQUEST', cat: 'request' },
  { code: 'CONTEXT_WINDOW_EXCEEDED', cat: 'request', warn: true },
  { code: 'UNSUPPORTED_OPTION', cat: 'request', warn: true },
  { code: 'UNKNOWN_MODEL', cat: 'request', warn: true },
  { code: 'REQUEST_EXTENSION', cat: 'request', warn: true },
  { code: 'INVALID_REPLAY_STATE', cat: 'request', warn: true },
  // —— 内容与能力 ——
  { code: 'UNSUPPORTED_CONTENT', cat: 'content', warn: true },
  { code: 'UNSUPPORTED_REASONING_EFFORT', cat: 'content', warn: true },
  { code: 'FILES_API', cat: 'content', warn: true },
  // 图片必须卸载后才能继续（dsh-compaction-image-offload 在 request-error 里按它拦下并卸载）；
  // 重试同一次请求没用，得等压缩插件处理
  { code: 'IMAGE_OFFLOAD_REQUIRED', cat: 'content', warn: true },
  // 账号版 provider（dsh-llm-deepseek-account）：模型要求更高内核版本 / 内核不支持该模型
  { code: 'CLIENT_UPGRADE_REQUIRED', cat: 'content', warn: true },
  { code: 'MODEL_UNSUPPORTED', cat: 'content', warn: true },
  // —— 凭证与鉴权 ——
  { code: 'AUTH', cat: 'auth', warn: true },
  { code: 'INVALID_CREDENTIAL', cat: 'auth', warn: true },
  { code: 'MISSING_CREDENTIAL', cat: 'auth', warn: true },
  // 账号版 provider：未登录 / 账号端点 401（token 可能已被账号层刷新，故 ACCOUNT_TOKEN_INVALID 允许重试）
  { code: 'ACCOUNT_SIGN_IN_REQUIRED', cat: 'auth', warn: true },
  { code: 'ACCOUNT_TOKEN_INVALID', cat: 'auth' },
  // —— 取消与兜底 ——
  { code: 'ABORTED', cat: 'misc', warn: true },
  { code: 'UNKNOWN', cat: 'misc', warn: true },
]

const KNOWN_CODE_SET = new Set(KNOWN_CODES.map((k) => k.code))
// 自定义码白名单：宿主错误码是全大写标识符；输入侧同样放行 . 与 -（provider 侧可能带点）。
const CODE_RE = /^[A-Z0-9_][A-Z0-9_.-]*$/

const ZH = {
  title: 'LLM 自动重试',
  badgeOn: '已开启',
  badgeOff: '已关闭',
  statusOff: '使用服务商默认策略',
  statusOn: (n) => n === 0 ? '不重试' : `最多重试 ${n} 次`,
  continueOn: (n) => `截断后最多续写 ${n} 次`,
  continueOff: '自动续写已关闭',
  groupBehavior: '重试行为',
  fieldRetries: '最大重试次数',
  fieldRetriesHint: '设为 0 时不重试',
  fieldInitial: '首次重试间隔',
  fieldInitialHint: '首次重试前等待的时间，之后每次翻倍。',
  fieldMax: '最大重试间隔',
  fieldMaxHint: '每次重试的间隔不会超过这个值。',
  fieldJitter: '随机浮动比例',
  fieldJitterHint: '取值范围为 0 至 1。例如 0.1 表示上下浮动 10%。',
  honorRetryAfter: '采用服务商建议的等待时间',
  honorRetryAfterHint: '收到 Retry-After 时优先采用，超过上限则按上限等待。',
  maxRetryAfter: '等待上限',
  maxRetryAfterHint: '建议等待时间不会超过此上限。',
  groupCodes: '重试错误码',
  fieldCodesHint: '勾选的错误码会加入服务商的默认列表。',
  codesNone: '仅使用默认错误码',
  codesCount: (n) => `已选 ${n} 个`,
  codesClear: '清空',
  codesCustom: '自定义错误码',
  codesCustomChip: '自定义错误码，点击取消勾选',
  codesAddPlaceholder: '自定义错误码，例如 MY_PROVIDER_BUSY',
  codesAddBtn: '添加',
  codesAddDup: (c) => `已选中 ${c}`,
  codesAddBad: (c) => `${c} 含空白或非法字符（仅限 A-Z 0-9 _ - .）`,
  groupContinue: '自动续写',
  switchOn: '开启',
  switchOff: '关闭',
  continueHint: '回复达到输出上限时，自动发送续写提示词。',
  logTitle: '诊断日志',
  logFile: '~/.dsh/logs/dsh-llm-retry-settings/host.log',
  logOpen: '打开日志',
  logCopied: '已复制日志路径，粘贴到资源管理器地址栏即可。',
  logManual: '当前环境拿不到日志路径也复制不了，请手动访问上面的路径。',
  continueZero: '次数为 0，当前不会自动续写。',
  fieldMaxContinue: '最多连续续写',
  fieldMaxContinueHint: '回复完成或你再次发言后重新计数。',
  fieldPrompt: '续写提示词',
  fieldPromptHint: '留空时使用内置提示词。',
  fieldPromptPlaceholder: '请从中断处直接继续输出…',
  fieldPromptDefault: '使用默认提示词',
  fieldPromptCustom: '使用自定义提示词',
  suffixTimes: '次',
  suffixMs: 'ms',
  save: '保存',
  revert: '放弃',
  saving: '保存中…',
  saved: '已保存',
  saveFailed: '保存失败',
  saveFailedHint: '写入被宿主拒绝。插件已自动重读配置并重写一次；仍失败请刷新页面再试。',
  dirtyHint: '未保存',
  hostStale: '请重启 DSH 内核后再保存设置。',
  // —— 退避可视化 + 预算 ——
  groupBackoff: '重试间隔',
  previewCount: (n) => `前 ${n} 次`,
  backoffEmpty: '重试次数为 0，不会产生任何等待。',
  backoffBudget: (duration, n) => `${n} 次重试累计等待 ${duration}`,
  backoffSeq: (seq, n) => `${n} 次重试的等待时间为 ${seq}`,
  backoffHint: (p) => p ? `每次等待翻倍，随机浮动 ±${p}%，最长不超过最大重试间隔。` : '每次等待翻倍，直到达到最大重试间隔。',
  // —— provider/model 覆盖 ——
  groupOverrides: '服务商和模型规则',
  providerLabel: '服务商',
  modelLabel: '模型',
  overridesHint: '按顺序使用第一条匹配的规则。名称支持 * 通配，数值留空沿用全局设置。',
  overridesNone: '所有服务商和模型均使用全局设置。',
  overrideProviderPlaceholder: '如 jyld2 或 *',
  overrideModelPlaceholder: '如 qwen3.8-flash 或 *',
  overrideAdd: '添加规则',
  overrideRemove: '删除',
  overrideShortRetries: '次数',
  overrideShortInitial: '初始 (ms)',
  overrideShortMax: '上限 (ms)',
  overrideShortJitter: '抖动 (%)',
  // —— 观测面板 ——
  groupStats: '重试统计',
  statsRefresh: '刷新',
  statsLoading: '读取中…',
  statsUnavailable: (msg) => `无法读取重试记录，请稍后刷新。${msg}`,
  statsRetries: '重试',
  statsContinues: '续写',
  statsCapped: '达到上限',
  statsSkipped: '让位用户',
  statsByCode: '按错误码',
  statsByProvider: '按服务商',
  statsRecent: '最近记录',
  statsInProcess: '本次运行',
  statsTotal: '累计',
  statsLifetimeNote: '累计值来自最近保留的 512 KB 记录。',
  statsEmpty: '暂无记录',
  statsStale: '重启 DSH 内核后可查看重试记录。',
  statsKindRetry: '重试',
  statsKindContinue: '续写',
  statsKindCap: '触顶',
  statsKindSkip: '跳过',
  statsUptime: (mins) => {
    const m = Math.max(0, Math.round(mins))
    if (m < 60) return `已运行 ${m} 分钟`
    if (m < 1440) return `已运行 ${Math.floor(m / 60)} 小时 ${m % 60} 分`
    return `已运行 ${Math.floor(m / 1440)} 天 ${Math.floor((m % 1440) / 60)} 小时`
  },
  statsModels: '当前会话模型',
  statsDiag: (tag) => `宿主构建 ${tag}`,
  statsLogTail: '查看日志尾部',
  statsLogHide: '收起日志',
  statsLogEmpty: '（暂无日志）',
  // —— 续写增强 ——
  continueOnError: '重试耗尽后继续',
  continueOnErrorHint: '仅用于超时、断流等临时故障。',
  fieldPromptTemplate: '提示词模板',
  promptTemplateHint: '选中后可继续编辑，选择内置默认可清空。',
  promptTemplatePick: '插入模板…',
  fieldPromptTemplateState: (name) => `使用「${name}」模板`,

  // —— 错误码分组与逐码说明（原先硬编码在 CODE_CATEGORIES / KNOWN_CODES 里，
  //    导致英文界面下 25 条 tooltip 与 6 个分组标题全是中文）——
  catLabel: {
    transient: '瞬时故障',
    quota: '限流与配额',
    request: '请求与参数',
    content: '内容与能力',
    auth: '凭证与鉴权',
    misc: '取消与兜底',
  },
  catNote: {
    transient: '重试通常能恢复',
    quota: '退避后可能恢复',
    request: '多为确定性错误',
    content: '模型不支持，重试无意义',
    auth: '先修配置',
    misc: '慎选',
  },
  codeDesc: {
    SERVER: 'HTTP 5xx 服务端错误',
    TIMEOUT: '请求超时：整次请求未在时限内返回；SSE 卡流（stream idle 看门狗）也以此码上报',
    TRANSPORT: '网络中断、连接重置、流提前结束',
    EMPTY_RESPONSE: '流正常结束但零内容块；重试安全',
    STREAM_CLOSED: 'deepseek SSE 流未收到 [DONE] 就断开',
    MALFORMED_RESPONSE: 'SSE 数据帧格式损坏',
    INVALID_TOOL_ARGUMENTS: '模型输出的工具参数不是合法 JSON；重试可能拿到完好的参数',
    INVALID_RESPONSE: '响应结构不符合预期（偶发可试）',
    PI_AI_ERROR: 'pi-ai 兜底未知错误；STREAM_ERROR 流式失败归此类',
    PI_AI_NOT_WARMED: 'pi-ai 适配器尚未预热完成就被调用（启动竞态）；退避后重试通常能成',
    NO_ADAPTER: '适配器路由瞬时注销（provider 装载/重载竞态）；退避后重试通常能成',
    RATE_LIMIT: '429 限流',
    QUOTA: '配额/余额耗尽（规范字面值就是 QUOTA）；重试无意义',
    INVALID_REQUEST: '400 类请求被拒（如 thinking 模式 reasoning_text 冲突、payload 超限）',
    CONTEXT_WINDOW_EXCEEDED: '上下文超窗；重试同样失败，应压缩上下文',
    UNSUPPORTED_OPTION: '适配器不支持该生成参数（如 stop）；改参数而非重试',
    UNKNOWN_MODEL: '请求的模型不在目录；重试同样失败，应改模型选择',
    REQUEST_EXTENSION: 'deepseek 请求扩展（图片/搜索等）准备或受理失败；多为确定性错误',
    INVALID_REPLAY_STATE: 'pi-ai 重放状态损坏（内部管线错误）',
    UNSUPPORTED_CONTENT: '该模型不支持此类内容（如图片）',
    UNSUPPORTED_REASONING_EFFORT: '该模型不支持所选推理档位',
    FILES_API: 'deepseek 文件服务 HTTP 失败',
    IMAGE_OFFLOAD_REQUIRED: '上下文里的图片必须先卸载压缩才能继续；重试同一次请求无效',
    CLIENT_UPGRADE_REQUIRED: '该模型要求更高版本的 DSH；升级内核而非重试',
    MODEL_UNSUPPORTED: '当前 DSH 不支持该模型；换模型而非重试',
    AUTH: '401/403 认证被拒；修密钥而非重试',
    INVALID_CREDENTIAL: '凭证格式非法；修正存储值',
    MISSING_CREDENTIAL: '缺少 API Key；先去模型页配置',
    ACCOUNT_SIGN_IN_REQUIRED: '账号版 provider 未登录；先登录再重试',
    ACCOUNT_TOKEN_INVALID: '账号端点返回 401（账号层可能已刷新 token）；可重试',
    ABORTED: '调用方主动取消；绝不应重试',
    UNKNOWN: '非 LlmError 的通用兜底；勾选=广撒网',
  },
}

const EN = {
  title: 'LLM auto-retry',
  badgeOn: 'On',
  badgeOff: 'Off',
  statusOff: 'Provider defaults',
  statusOn: (n) => n === 0 ? 'No retries' : n === 1 ? '1 retry' : `Up to ${n} retries`,
  continueOn: (n) => n === 1 ? '1 continuation' : `${n} continuations`,
  continueOff: 'Auto-continue off',
  groupBehavior: 'Retry behavior',
  fieldRetries: 'Max retries',
  fieldRetriesHint: 'Set to 0 to skip retries.',
  fieldInitial: 'Initial delay',
  fieldInitialHint: 'The delay doubles after each retry.',
  fieldMax: 'Maximum delay',
  fieldMaxHint: 'The longest delay between local retries.',
  fieldJitter: 'Jitter ratio',
  fieldJitterHint: 'Use a ratio from 0 to 1. For example, 0.1 means ±10%.',
  honorRetryAfter: 'Follow Retry-After',
  honorRetryAfterHint: 'Use the provider’s suggested delay up to the limit below.',
  maxRetryAfter: 'Retry-After limit',
  maxRetryAfterHint: 'Caps the delay requested by the provider.',
  groupCodes: 'Retry codes',
  fieldCodesHint: 'Selections extend the provider’s default retry codes.',
  codesNone: 'Provider defaults only',
  codesCount: (n) => `${n} selected`,
  codesClear: 'Clear',
  codesCustom: 'Custom code',
  codesCustomChip: 'Custom code — click to unselect',
  codesAddPlaceholder: 'Custom code, e.g. MY_PROVIDER_BUSY',
  codesAddBtn: 'Add',
  codesAddDup: (c) => `${c} is already selected.`,
  codesAddBad: (c) => `${c} contains spaces or illegal characters (A-Z 0-9 _ - . only)`,
  groupContinue: 'Auto-continue',
  switchOn: 'on',
  switchOff: 'off',
  continueHint: 'Send the continuation prompt if a reply reaches its token limit.',
  logTitle: 'Diagnostic log',
  logFile: '~/.dsh/logs/dsh-llm-retry-settings/host.log',
  logOpen: 'Open log',
  logCopied: 'Log path copied — paste it into Explorer\'s address bar.',
  logManual: 'This environment exposes neither the log path nor the clipboard; open the path above manually.',
  continueZero: 'Set a limit above 0 to continue replies.',
  fieldMaxContinue: 'Max consecutive continuations',
  fieldMaxContinueHint: 'Resets when a reply finishes or you send a message.',
  fieldPrompt: 'Continuation prompt',
  fieldPromptHint: 'Leave blank to use the built-in prompt.',
  fieldPromptPlaceholder: 'Continue from where the reply stopped…',
  fieldPromptDefault: 'Using the default prompt',
  fieldPromptCustom: 'Using a custom prompt',
  suffixTimes: '×',
  suffixMs: 'ms',
  save: 'Save',
  revert: 'Discard',
  saving: 'Saving…',
  saved: 'Saved',
  saveFailed: 'Save failed',
  saveFailedHint: 'The host rejected the write. The plugin already re-read the config and retried once; refresh and try again if it persists.',
  dirtyHint: 'Unsaved',
  hostStale: 'Restart the DSH kernel before saving settings.',
  groupBackoff: 'Retry delays',
  previewCount: (n) => `First ${n} retries`,
  backoffEmpty: 'Zero retries. No waiting time.',
  backoffBudget: (duration, n) => `${n} retries · ${duration} total`,
  backoffSeq: (seq, n) => `Delays for ${n} retries are ${seq}`,
  backoffHint: (p) => p ? `Delays double with ±${p}% jitter up to the maximum delay.` : 'Delays double up to the maximum delay.',
  groupOverrides: 'Provider and model rules',
  providerLabel: 'Provider',
  modelLabel: 'Model',
  overridesHint: 'The first matching rule applies. Use * for any name. Blank values inherit global settings.',
  overridesNone: 'All providers and models use the global settings.',
  overrideProviderPlaceholder: 'e.g. jyld2 or *',
  overrideModelPlaceholder: 'e.g. qwen3.8-flash or *',
  overrideAdd: 'Add rule',
  overrideRemove: 'Delete',
  overrideShortRetries: 'Retries',
  overrideShortInitial: 'Initial (ms)',
  overrideShortMax: 'Max (ms)',
  overrideShortJitter: 'Jitter (%)',
  groupStats: 'Retry statistics',
  statsRefresh: 'Refresh',
  statsLoading: 'Loading…',
  statsUnavailable: (msg) => `Could not load retry activity. Try refreshing. ${msg}`,
  statsRetries: 'Retries',
  statsContinues: 'Resume',
  statsCapped: 'At limit',
  statsSkipped: 'Skipped',
  statsByCode: 'By error code',
  statsByProvider: 'By provider',
  statsRecent: 'Recent activity',
  statsInProcess: 'This run',
  statsTotal: 'Total',
  statsLifetimeNote: 'Totals cover up to 512 KB of recent events.',
  statsEmpty: 'No events yet',
  statsStale: 'Restart the DSH kernel to view retry activity.',
  statsKindRetry: 'retry',
  statsKindContinue: 'Resume',
  statsKindCap: 'cap',
  statsKindSkip: 'skip',
  statsUptime: (mins) => {
    const m = Math.max(0, Math.round(mins))
    if (m < 60) return `up ${m} min`
    if (m < 1440) return `up ${Math.floor(m / 60)}h ${m % 60}m`
    return `up ${Math.floor(m / 1440)}d ${Math.floor((m % 1440) / 60)}h`
  },
  statsModels: 'Active models',
  statsDiag: (tag) => `host build ${tag}`,
  statsLogTail: 'Show log tail',
  statsLogHide: 'Hide log',
  statsLogEmpty: '(no log yet)',
  continueOnError: 'Continue after retries',
  continueOnErrorHint: 'Only for temporary errors, such as a timeout.',
  fieldPromptTemplate: 'Prompt template',
  promptTemplateHint: 'Edit the text below or select the default to clear it.',
  promptTemplatePick: 'Insert template…',
  fieldPromptTemplateState: (name) => `Using ${name}`,

  // —— error-code groups and per-code descriptions (previously hardcoded Chinese) ——
  catLabel: {
    transient: 'Transient',
    quota: 'Rate limit & quota',
    request: 'Request & params',
    content: 'Content & capability',
    auth: 'Credentials & auth',
    misc: 'Cancel & fallback',
  },
  catNote: {
    transient: 'Retrying usually recovers',
    quota: 'May recover after backoff',
    request: 'Mostly deterministic errors',
    content: 'Unsupported by the model — retrying is pointless',
    auth: 'Fix the configuration first',
    misc: 'Pick with care',
  },
  codeDesc: {
    SERVER: 'HTTP 5xx server error',
    TIMEOUT: 'Request timed out before returning; the SSE stream-idle watchdog reports this code too',
    TRANSPORT: 'Connection dropped, reset, or the stream ended early',
    EMPTY_RESPONSE: 'Stream ended cleanly with zero content blocks; safe to retry',
    STREAM_CLOSED: 'deepseek SSE stream closed before [DONE]',
    MALFORMED_RESPONSE: 'Corrupted SSE frame',
    INVALID_TOOL_ARGUMENTS: 'The model emitted malformed tool-call arguments (invalid JSON); a retry may yield a clean call',
    INVALID_RESPONSE: 'Response shape did not match expectations (worth a try when rare)',
    PI_AI_ERROR: 'pi-ai catch-all; STREAM_ERROR stream failures land here',
    PI_AI_NOT_WARMED: 'pi-ai adapter called before warm-up (startup race); usually succeeds after backoff',
    NO_ADAPTER: 'Adapter route transiently unregistered (provider load/reload race); usually succeeds after backoff',
    RATE_LIMIT: '429 rate limited',
    QUOTA: 'Quota/balance exhausted; retrying is pointless',
    INVALID_REQUEST: '400-class rejection (e.g. thinking/reasoning_text conflict, oversized payload)',
    CONTEXT_WINDOW_EXCEEDED: 'Context window exceeded; a retry fails too — compact instead',
    UNSUPPORTED_OPTION: 'Adapter rejects this generation option (e.g. stop); change it rather than retry',
    UNKNOWN_MODEL: 'Model not in the catalog; switch models instead of retrying',
    REQUEST_EXTENSION: 'deepseek request extension (image/search) failed to prepare or accept; usually deterministic',
    INVALID_REPLAY_STATE: 'pi-ai replay state corrupted (internal pipeline error)',
    UNSUPPORTED_CONTENT: 'The model does not support this content type (e.g. images)',
    UNSUPPORTED_REASONING_EFFORT: 'The model does not support the selected reasoning effort',
    FILES_API: 'deepseek file service HTTP failure',
    IMAGE_OFFLOAD_REQUIRED: 'Context images must be offloaded by compaction before the request can proceed; retrying the same call does not help',
    CLIENT_UPGRADE_REQUIRED: 'This model needs a newer DSH; upgrade instead of retrying',
    MODEL_UNSUPPORTED: 'This DSH does not support the model; switch models instead of retrying',
    AUTH: '401/403 rejected; fix the key rather than retry',
    INVALID_CREDENTIAL: 'Credential format is invalid; fix the stored value',
    MISSING_CREDENTIAL: 'API key missing; configure it on the model page first',
    ACCOUNT_SIGN_IN_REQUIRED: 'Account provider is signed out; sign in before retrying',
    ACCOUNT_TOKEN_INVALID: 'Account endpoint returned 401 (the account layer may have refreshed the token); retryable',
    ABORTED: 'Cancelled by the caller; never retry',
    UNKNOWN: 'Generic non-LlmError fallback; selecting it casts a wide net',
  },
}

const STR = { zh: ZH, en: EN }
/** 语言来源优先级：内核 locale 设置（apply 里订阅）> <html lang> > 浏览器语言。 */
const LANG_OVERRIDE = { value: '' }
const normalizeLang = (raw) => (String(raw || '').toLowerCase().startsWith('en') ? 'en' : 'zh')
const detectLang = () => {
  if (LANG_OVERRIDE.value !== '') return LANG_OVERRIDE.value
  const html = typeof document !== 'undefined' && document.documentElement ? document.documentElement.lang : ''
  if (html) return normalizeLang(html)
  return normalizeLang(typeof navigator !== 'undefined' ? navigator.language : '')
}
const setLangOf = (raw) => { LANG_OVERRIDE.value = normalizeLang(raw) }
/** 当前语言字典。组件在渲染期读模块级 L，切语言时整棵树重渲染即可换词。 */
let L = ZH
const useL = () => {
  const next = STR[detectLang()] || ZH
  if (L !== next) L = next
  return L
}

const CSS = [
  // 卡片最底下那条分隔线已去掉（2026-10-05 用户诉求）；宿主自己的分区已经提供了边界。
  '.dlr-card{',
    '--dlr-bg:var(--dsw-alias-bg-layer-2,#fff);',
    '--dlr-ink:var(--dsw-alias-label-primary,#0f1115);',
    '--dlr-sub:var(--dsw-alias-label-secondary,#61666b);',
    '--dlr-line:var(--dsw-alias-border-l2,#e4e7ec);',
    '--dlr-blue:var(--dsw-alias-state-business-primary,#4176e6);',
    '--dlr-accent:color-mix(in srgb,var(--dlr-blue) 83%,var(--dlr-ink));',
    '--dlr-soft:color-mix(in srgb,var(--dlr-blue) 8%,var(--dlr-bg));',
    '--dlr-inverse:var(--dsw-alias-label-primary-foreground,#fff);',
    '--dlr-fill:var(--dsw-alias-interactive-bg-hover,rgba(127,127,127,.08));',
    '--dlr-warn:color-mix(in srgb,var(--dsw-alias-state-warn-label,#ba741c) 72%,var(--dlr-ink));',
    '--dlr-error:var(--dsw-alias-state-error-primary,#c84242);',
    'container:retry / inline-size;min-width:0;color:var(--dlr-ink);font-family:var(--dsw-font-family,inherit);font-variant-numeric:tabular-nums;line-height:1.5;padding-bottom:16px;display:flex;flex-direction:column',
  '}',
  '.dlr-card *{box-sizing:border-box}',
  '.dlr-card :is(input,button,select,textarea){font-family:inherit;font-variant-numeric:inherit;scroll-margin-top:110px}',
  '.dlr-card button{touch-action:manipulation}',
  '.dlr-card :is(button,input,textarea,select):focus-visible{outline:2px solid var(--dlr-blue);outline-offset:1px}',
  // 顶栏吸顶（2026-10-05）：保存/撤销在标题行右侧，整条顶栏 sticky 在滚动容器顶部。
  // 卡片高约 2400px，滚到中段时底部按钮早已不可见——这是用户提的诉求。
  //
  // top:0（不是 -24px）：sticky 的偏移相对滚动容器的内容盒，而宿主 `.VOzbGW_options{padding:24px}`
  // 有 24px 内边距。用 -24px 能把那条缝顶掉，但代价是吸住时整条顶栏被顶上去 24px、自身内边距被吃掉
  // ——看起来就像「吸顶时顶栏布局变了」（用户明确反对）。用 0 则吸住位置＝静止位置，顶栏一个像素都不动；
  // 那条 24px 的缝改由下面 scroll-state 查询在**吸住时**补一块同色背景带盖住，静止时不画任何东西。
  // 顶栏与内容之间的分隔线：用 box-shadow 画，不占高度——加 border 会让顶栏高 1px、
  // 吸住瞬间抖一下（用户对位移很敏感）。这条线常驻，吸顶时也靠它跟滚上来的内容分开。
  '.dlr-head{position:sticky;top:0;z-index:3;padding:12px 3px 10px;background:var(--dlr-bg);box-shadow:0 1px var(--dlr-line)}',
  // 真正吸住时（JS 置 data-stuck=1）再补一块同色背景带，盖住宿主 24px 内边距造成的那条缝；
  // 未吸住时不画那条带，静止态与原来一致（分隔线仍在）。
  // 吸住时补缝（2026-10-29 重做）。上一版有两个错：
  //  ① 判定把「内边距在滚动容器自己身上」当成前提（contentTop = scroller.top + paddingTop），
  //     宿主若把内边距放在里层 wrapper 上，该条件永不成立 ⇒ data-stuck 从不置位 ⇒ 缝永远露着；
  //  ② box-shadow 补缝高度受元素自身高度限制、偏移写死 24px，缝宽不是正好 24px 就漏。
  // 现在：判定改成「滚动位置在变、顶栏在视口里的位置不变 ⇒ 已吸住」（不依赖任何 padding 数值），
  //       补缝改用伪元素向上铺 200px（多出的部分被滚动容器裁掉，可见的正好是顶栏上方那段缝）。
  '.dlr-head::before{content:"";position:absolute;left:0;right:0;bottom:100%;height:200px;background:var(--dlr-bg);pointer-events:none;display:none}',
  '.dlr-head[data-stuck="1"]::before{display:block}',
  // 标题对齐开关，策略摘要对齐保存按钮。保存状态始终留在第二排。
  '.dlr-headTop{display:flex;gap:12px}',
  '.dlr-headText,.dlr-headCtl{display:grid;grid-template-rows:28px 30px;align-items:center;gap:4px}',
  '.dlr-headText{flex:1;min-width:0;grid-template-columns:minmax(0,1fr)}',
  '.dlr-headCtl{flex:none;justify-items:end}',
  '.dlr-headActions{display:flex;align-items:center;gap:6px}',
  '.dlr-title{display:flex;align-items:center;gap:9px;margin:0;color:var(--dlr-ink);font-size:18px;line-height:28px;font-weight:650}',
  '.dlr-title svg{color:var(--dlr-blue);flex:none}',
  '.dlr-statusRow{display:flex;align-items:center;gap:8px;min-width:0;font-size:13px;color:var(--dlr-sub)}',
  '.dlr-status{flex:1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}',
  '.dlr-saveMsg{flex:none;font-size:12px;white-space:nowrap}',
  '.dlr-switch{position:relative;width:36px;height:20px;flex:none;padding:2px;border:none;border-radius:999px;corner-shape:round;background:var(--dsw-alias-border-l3,#ddd);cursor:pointer}',
  '.dlr-switch[aria-checked=true]{background:var(--dlr-blue)}',
  '.dlr-switch:enabled:hover{box-shadow:0 0 0 3px var(--dlr-soft)}',
  '.dlr-switch:disabled{cursor:default}',
  '.dlr-knob{display:block;width:16px;height:16px;border-radius:50%;corner-shape:round;background:var(--dsw-alias-switch-thumb,#fff);transition:transform .12s ease}',
  '.dlr-switch[aria-checked=true] .dlr-knob{transform:translateX(16px);background:var(--dlr-inverse)}',
  '.dlr-body{display:flex;flex-direction:column}',
  // 将绘制限制在各分区，避免改变顶栏的吸顶参照物。
  '.dlr-block{display:flex;flex-direction:column;min-width:0;gap:12px;padding:18px 3px;contain:layout paint;border-top:1px solid var(--dlr-line)}',
  '.dlr-behavior{border-top:0}',
  '.dlr-blockHead{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
  '.dlr-blockBody{display:flex;flex-direction:column;gap:16px}',
  '.dlr-disabled{opacity:.56;pointer-events:none}',
  '.dlr-disabled .dlr-disabled{opacity:1}',
  '.dlr-switchRow{display:flex;align-items:center;flex-direction:row-reverse;gap:14px}',
  '.dlr-switchText{flex:1;min-width:0;display:flex;flex-direction:column;gap:2px}',
  '.dlr-note,.dlr-cellHint,.dlr-chipHint{color:var(--dlr-sub);font-size:12px;line-height:18px;overflow-wrap:anywhere}',
  '.dlr-groupTitle,.dlr-cellLabel{color:var(--dlr-ink);font-size:13px;line-height:20px;font-weight:500}',
  '.dlr-blockHead .dlr-groupTitle{margin:0;font-size:15px;font-weight:600}',
  '.dlr-cell{display:flex;flex-direction:column;min-width:0;gap:6px}',
  '.dlr-number{display:grid;grid-template-columns:minmax(0,1fr) 122px;align-items:center;gap:12px}',
  '.dlr-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:13px 18px}',
  '.dlr-grid .dlr-number{display:flex;align-items:stretch;gap:6px}',
  '.dlr-behavior .dlr-control{height:36px}',
  '.dlr-control,.dlr-input,.dlr-textarea{width:100%;border:.5px solid var(--dsw-alias-border-l4,var(--dlr-line));border-radius:var(--dsw-radius-md,9px);background:var(--dsw-alias-bg-layer-1,var(--dlr-bg));color:var(--dlr-ink);font-size:13px}',
  '.dlr-input{height:32px;min-width:0;padding:0 9px}',
  '.dlr-control{display:flex;align-items:center;gap:6px;min-width:0;height:34px;padding:0 10px;border:1px solid var(--dsw-alias-border-l3,var(--dlr-line));border-radius:8px}',
  '.dlr-control .dlr-input{border:0;padding:0;flex:1;background:transparent;border-radius:0;height:100%;font-size:14px;font-weight:550}',
  '.dlr-control .dlr-input:focus-visible{outline:none}',
  '.dlr-cellSuffix{font-size:12px;color:var(--dlr-sub);white-space:nowrap}',
  '.dlr-cell.dirty .dlr-control,.dlr-cell.dirty .dlr-textarea{border-color:var(--dlr-blue)}',
  '.dlr-control:hover{border-color:color-mix(in srgb,var(--dlr-sub) 48%,transparent)}',
  '.dlr-control:focus-within{border-color:var(--dlr-blue);box-shadow:0 0 0 3px var(--dlr-soft)}',
  '.dlr-promptHead{display:flex;align-items:center;justify-content:space-between;gap:8px}',
  '.dlr-promptHead select{width:auto;max-width:55%}',
  '.dlr-textarea{min-height:78px;line-height:20px;padding:8px 10px;resize:vertical}',
  '.dlr-chipsWrap,.dlr-chipOuter,.dlr-chipGroup{display:flex;flex-direction:column;gap:10px}',
  '.dlr-chipsWrap{gap:15px}',
  '.dlr-addRow{display:flex;gap:8px;align-items:center}',
  '.dlr-addRow .dlr-input{flex:1}',
  '.dlr-addBtn,.dlr-saveBtn,.dlr-revertBtn,.dlr-miniBtn,.dlr-ovDel{flex:none;display:inline-flex;align-items:center;justify-content:center;gap:5px;min-height:30px;padding:0 12px;border:1px solid var(--dlr-line);border-radius:8px;background:var(--dlr-bg);color:var(--dlr-ink);font-size:13px;cursor:pointer;white-space:nowrap}',
  '.dlr-saveBtn{min-width:74px;padding:0 10px}',
  '.dlr-saveBtn,.dlr-addRow .dlr-addBtn{background:var(--dlr-accent);border-color:transparent;color:var(--dlr-inverse);font-weight:500}',
  '.dlr-addRow .dlr-addBtn{height:34px}',
  '.dlr-addBtn:disabled,.dlr-saveBtn:disabled,.dlr-revertBtn:disabled{background:var(--dlr-fill);border-color:transparent;color:var(--dlr-sub);cursor:default}',
  '.dlr-headActions .dlr-saveBtn:disabled{color:var(--dlr-accent);background:var(--dlr-soft)}',
  '.dlr-saveBtn:enabled:hover,.dlr-addRow .dlr-addBtn:enabled:hover{background:color-mix(in srgb,var(--dlr-accent) 85%,var(--dlr-ink))}',
  '.dlr-addWarn,.dlr-fail{color:var(--dlr-error)}',
  '.dlr-chips{display:flex;flex-wrap:wrap;gap:6px}',
  '.dlr-chips:empty{display:none}',
  '.dlr-chipGroup{gap:7px}',
  '.dlr-chipGroupLabel{display:flex;align-items:baseline;flex-wrap:wrap;gap:3px 8px;font-size:13px;font-weight:550}',
  '.dlr-chipGroupLabel > span{color:var(--dlr-sub);font-size:12px;font-weight:400;margin-left:-4px}',
  '.dlr-chipGroupLabel em{color:var(--dlr-sub);font-size:12px;font-weight:400;font-style:normal}',
  '.dlr-chip{position:relative;display:inline-flex;align-items:center;gap:5px;min-width:0;max-width:100%;min-height:27px;padding:3px 8px;border:1px solid transparent;border-radius:6px;background:var(--dlr-fill);color:var(--dlr-sub);cursor:pointer}',
  '.dlr-chip input{position:absolute;inset:0;margin:0;width:100%;height:100%;opacity:0;cursor:inherit}',
  '.dlr-chip code{font-family:inherit;font-size:12px;line-height:18px;overflow-wrap:anywhere}',
  '.dlr-chip:has(:checked){color:var(--dlr-accent);background:var(--dlr-soft);border-color:color-mix(in srgb,var(--dlr-blue) 33%,transparent)}',
  '.dlr-chip:has(:checked)::before{content:"";flex:none;width:8px;height:4px;border:solid currentColor;border-width:0 0 1.6px 1.6px;transform:translateY(-1px) rotate(-45deg)}',
  '.dlr-chip.warn:has(:checked){color:var(--dlr-warn);border-color:currentColor;background:color-mix(in srgb,var(--dlr-warn) 7%,transparent)}',
  '.dlr-chip:hover{border-color:currentColor}',
  '.dlr-chip:has(:focus-visible){outline:2px solid var(--dlr-blue);outline-offset:1px}',
  '.dlr-chipMeta{display:flex;align-items:center;gap:10px;color:var(--dlr-sub);font-size:12px}',
  '.dlr-chipClear{padding:1px 2px;border:none;background:transparent;color:var(--dlr-accent);font-size:12px;cursor:pointer}',
  '.dlr-chipClear:hover{text-decoration:underline}',
  '.dlr-logPath{color:var(--dlr-sub);font-size:12px;line-height:18px;font-family:var(--ds-font-family-code,Consolas);overflow-wrap:anywhere}',
  '.dlr-vizBox{display:flex;flex-direction:column;gap:10px;margin:4px 0;padding:12px 14px;border-radius:10px;background:color-mix(in srgb,var(--dlr-blue) 4%,var(--dlr-bg))}',
  '.dlr-chartHead{display:flex;flex-wrap:wrap;align-items:baseline;justify-content:space-between;gap:4px 12px}',
  '.dlr-vizBox .dlr-groupTitle{font-weight:550}',
  '.dlr-preview{font-size:12px;font-weight:400;color:var(--dlr-sub);margin-left:8px}',
  '.dlr-budget{font-size:12px;font-weight:500;color:var(--dlr-accent)}',
  '.dlr-plot{display:flex;gap:10px;color:var(--dlr-sub);font-size:11px;line-height:14px;margin:10px 7px 17px 0}',
  '.dlr-y{display:flex;flex-direction:column;justify-content:space-between;text-align:right;margin:-7px 0}',
  '.dlr-graph{flex:1;min-width:0;height:69px;overflow:visible;fill:currentColor;text-anchor:middle}',
  '.dlr-graph path{stroke:var(--dlr-line);stroke-dasharray:3 3;vector-effect:non-scaling-stroke}',
  '.dlr-graph polyline{fill:none;stroke:var(--dlr-blue);stroke-width:2;stroke-linejoin:round;vector-effect:non-scaling-stroke}',
  '.dlr-graph circle{fill:var(--dlr-bg);stroke:var(--dlr-blue)}',
  '.dlr-graph g:hover circle{fill:var(--dlr-blue);r:4px}',
  '.dlr-ovBox{display:flex;flex-direction:column;gap:12px}',
  '.dlr-ovRow{display:grid;grid-template-columns:repeat(4,minmax(0,1fr)) auto;align-items:end;gap:8px}',
  '.dlr-ovRow + .dlr-ovRow{padding-top:12px;border-top:1px solid var(--dlr-line)}',
  '.dlr-ovRow label{display:flex;flex-direction:column;gap:4px;font-size:12px;line-height:17px;color:var(--dlr-sub)}',
  '.dlr-ovRow label:nth-child(-n+2){grid-column:span 2}',
  '.dlr-ovDel{grid-column:5;grid-row:1;min-height:34px;font-size:12px;color:var(--dlr-sub)}',
  '.dlr-ovDel:enabled:hover{border-color:var(--dlr-error);color:var(--dlr-error)}',
  '.dlr-ovAdd{display:flex;gap:12px;align-items:center;flex-wrap:wrap}',
  '.dlr-ovAdd .dlr-note{flex:1 1 220px}',
  '.dlr-miniBtn{font-size:12px;min-height:28px;padding:0 10px}',
  '.dlr-miniBtn:enabled:hover,.dlr-revertBtn:enabled:hover,.dlr-ovAdd .dlr-addBtn:enabled:hover{background:var(--dlr-fill);border-color:var(--dsw-alias-border-l4)}',
  '.dlr-statsGrid{width:100%;table-layout:fixed;border-collapse:collapse;text-align:center;font-size:13px;line-height:18px}',
  '.dlr-statsGrid th{color:var(--dlr-sub);font-size:12px;font-weight:400}',
  '.dlr-statsGrid :is(th,td){padding:7px 2px;overflow-wrap:anywhere}',
  '.dlr-statsGrid tr > :first-child{text-align:left;padding-left:0}',
  '.dlr-statsGrid tbody tr{border-top:1px solid var(--dlr-line)}',
  '.dlr-modelBox{display:flex;flex-direction:column;gap:5px}',
  '.dlr-modelChips{display:flex;flex-wrap:wrap;gap:4px 16px}',
  '.dlr-modelChip{max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-family:var(--ds-font-family-code,Consolas);font-size:12px;line-height:18px;user-select:all}',
  '.dlr-modelChip.more{color:var(--dlr-sub);font-family:inherit}',
  '.dlr-statsCols{display:flex;gap:18px;flex-wrap:wrap}',
  '.dlr-statsCols > .dlr-statsCol{display:flex;flex-direction:column;gap:3px;min-width:160px;flex:1 1 200px}',
  // 列标题：不加 text-transform:uppercase —— 该属性只对拉丁字母生效，于是中文列标题
  // 「按错误码」与拉丁列标题「按 provider」渲染成两种样子（用户实测反馈「字体样式不同步」）；
  // letter-spacing 同理（中文会被逐字撑开）。两种语言统一按原样显示。
  '.dlr-colTitle{color:var(--dlr-sub);font-size:12px;font-weight:550;line-height:18px;margin-bottom:4px}',
  // 占比条：行内绝对定位的浅色块，文字层压在它上面（各子元素 position:relative）
  '.dlr-barRow{position:relative;display:flex;align-items:center;gap:8px;padding:2px 6px;border-radius:4px;font-size:12px;line-height:18px;font-variant-numeric:tabular-nums}',
  '.dlr-barRow > *{position:relative}',
  '.dlr-bar{position:absolute;left:0;top:0;bottom:0;border-radius:3px;background:var(--dlr-fill);pointer-events:none}',
  '.dlr-barKey{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  // 机器串（错误码 / provider/model）统一用同一套等宽栈：此前错误码走 <code> 的浏览器默认等宽、
  // provider/model 走正文字体，同一行里两种字形（用户实测反馈「字体样式不同步」）。
  // 与 .dlr-modelChip 用的是同一套 ui-monospace,Consolas,monospace。
  '.dlr-barKey,.dlr-mono{font-family:var(--ds-font-family-code,Consolas)}',
  '.dlr-barVal{flex:none;color:var(--dsw-alias-label-secondary,#8a8a8a)}',
  // 最近记录：定宽网格对齐（时刻 | 类型 | 错误码 | provider/model | 退避），行间细分隔线。
  // 列宽必须**定宽**：每行是各自独立的 grid，用 auto/minmax 会因内容不同逐行错位
  // （实测「10-04 12:04」那行把后面所有列推右 40px）。时间列按跨天格式 MM-DD HH:MM 留宽。
  '.dlr-recent{display:flex;flex-direction:column;gap:1px}',
  '.dlr-recentRow{display:grid;grid-template-columns:74px 54px minmax(0,3fr) minmax(0,4fr) 45px;gap:8px;align-items:center;padding:6px 0;font-size:12px;line-height:18px}',
  '.dlr-recentRow + .dlr-recentRow{border-top:1px solid var(--dsw-alias-border-l2)}',
  '.dlr-recentRow > *{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
  '.dlr-recentRow > .dlr-time:last-child{text-align:right}',
  '.dlr-kind{color:var(--dlr-ink);font-size:12px;line-height:19px}',
  '.dlr-time{color:var(--dsw-alias-label-secondary,#8a8a8a)}',
  '.dlr-statsFoot{display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}',
  '.dlr-logTail{max-height:220px;overflow:auto;overscroll-behavior:contain;contain:content;margin:0;padding:8px;border-radius:6px;background:var(--dlr-fill);font-family:var(--ds-font-family-code,Consolas);font-size:11px;white-space:pre-wrap;word-break:break-all}',
  '@container retry (max-width:485px){',
    '.dlr-number{grid-template-columns:minmax(0,1fr) 110px;column-gap:10px}',
    '.dlr-recentRow{grid-template-columns:74px 54px minmax(0,1fr) 45px;gap:2px 7px}',
    '.dlr-recentRow>:nth-child(4){grid-column:1/-1;grid-row:2;color:var(--dlr-sub)}',
    '.dlr-recentRow>:last-child{grid-area:1/4}',
    '.dlr-ovRow{grid-template-columns:repeat(4,minmax(0,1fr))}',
    '.dlr-ovDel{grid-area:3/3/4/5;justify-self:end}',
    '.dlr-statusRow{font-size:12px}',
    '.dlr-title{font-size:16px;gap:6px}',
    '.dlr-title svg{width:17px;height:17px}',
    '.dlr-grid{column-gap:12px}',
    '.dlr-saveBtn,.dlr-revertBtn{min-width:0;padding-inline:9px}',
    '.dlr-saveBtn{min-width:68px}',
    '.dlr-headTop{gap:6px}',
  '}',
  '@container retry (max-width:380px){',
    '.dlr-number{grid-template-columns:minmax(0,1fr) 100px}',
    '.dlr-ovRow{grid-template-columns:repeat(2,minmax(0,1fr))}',
    '.dlr-ovDel{grid-area:auto;grid-column:2}',
    '.dlr-headActions{gap:4px}',
    '.dlr-title svg{display:none}',
    '.dlr-revertBtn[aria-hidden=true]{display:none}',
    '.dlr-headActions .dlr-saveBtn{min-width:64px}',
    '.dlr-revertBtn,.dlr-saveBtn{font-size:12px;padding-inline:7px}',
    '.dlr-statsGrid{table-layout:auto}',
    '.dlr-statsGrid th{font-size:11px}',
    '.dlr-statusRow:has(.dlr-saveMsg:not(:empty)) .dlr-status{display:none}',
  '}',
  '@media(prefers-reduced-motion:reduce){.dlr-knob{transition:none}}',
].join('')

function ensureCss() {
  if (typeof document === 'undefined') return
  const existing = document.querySelector('style[data-plugin-css=' + JSON.stringify(CSS_TAG) + ']')
  if (existing) {
    if (existing.textContent !== CSS) existing.textContent = CSS
    return
  }
  const tag = document.createElement('style')
  tag.dataset.plugin = PLUGIN_ID
  tag.dataset.pluginCss = CSS_TAG
  tag.textContent = CSS
  document.head.appendChild(tag)
}

function Switch({ checked, disabled, label, title, onClick }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      title={title}
      className="dlr-switch"
      disabled={disabled}
      onClick={onClick}
    >
      <span className="dlr-knob" />
    </button>
  )
}

const clampNum = (n, min, max) => (Number.isFinite(n) ? Math.min(max ?? Infinity, Math.max(min, n)) : min)
const clampInt = (n, min) => (Number.isFinite(n) ? Math.max(min, Math.floor(n)) : min)

function NumberField({ label, hint, value, min, max, step, disabled, dirty, onChange, onEnter, suffix, float }) {
  return (
    <label className={'dlr-cell dlr-number' + (dirty ? ' dirty' : '')} title={hint}>
      <span className="dlr-cellLabel">{label}</span>
      <span className="dlr-control">
        <input
          type="number"
          className="dlr-input"
          aria-label={label}
          aria-description={hint}
          min={min}
          max={float ? max : undefined}
          step={step}
          value={value}
          disabled={disabled}
          onChange={(e) => {
            const n = Number(e.target.value)
            // float=true 用于 jitterRatio 这类小数字段：保留小数并夹到 [min,max]；
            // 此前统一 floor 会把 0.1 变成 0（bug fix）
            onChange(float ? clampNum(n, min, max) : clampInt(n, min))
          }}
          onKeyDown={(e) => { if (e.key === 'Enter') onEnter() }}
        />
        {suffix && <span className="dlr-cellSuffix">{suffix}</span>}
      </span>
    </label>
  )
}

function Chip({ code, title, warn, unknown, on, disabled, onClick }) {
  return (
    <label className={'dlr-chip' + (warn ? ' warn' : '') + (unknown ? ' unknown' : '')} title={title}>
      <input type="checkbox" checked={on} disabled={disabled} onChange={onClick} />
      <code translate="no">{code}</code>
    </label>
  )
}

function CodeChips({ selected, disabled, onToggle, onAdd, addMsg }) {
  const [input, setInput] = useState('')
  const commit = () => {
    const value = input.trim()
    if (value === '') return
    // 只有真的加进去才清空输入框：被 CODE_RE 拒绝或与已有码重复时保留原文，
    // 用户不必照着提示重敲一遍（onAdd 明确返回 false 才算失败）
    if (onAdd(value) !== false) setInput('')
  }
  const selSet = new Set(selected)
  const custom = selected.filter((c) => !KNOWN_CODE_SET.has(c))
  const chip = ({ code, warn }) => (
    <Chip key={code} code={code} title={L.codeDesc[code] || code} warn={warn} on={selSet.has(code)}
      disabled={disabled} onClick={() => onToggle(code)} />
  )
  return (
    <div className="dlr-chipsWrap">
      {(onAdd || custom.length > 0) && (
        <div className="dlr-chipGroup">
          {custom.length > 0 && <span className="dlr-chipGroupLabel">{L.codesCustom}</span>}
          <div className="dlr-chips">
            {custom.map((code) => (
              <Chip key={code} code={code} title={L.codesCustomChip}
                unknown on disabled={disabled} onClick={() => onToggle(code)} />
            ))}
          </div>
          {onAdd && (
            <div className="dlr-addRow">
              <input
                className="dlr-input"
                value={input}
                aria-label={L.codesCustom}
                placeholder={L.codesAddPlaceholder}
                spellCheck={false}
                disabled={disabled}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault()
                    commit()
                  }
                }}
              />
              <button
                type="button"
                className="dlr-addBtn"
                disabled={disabled || input.trim() === ''}
                onClick={commit}
              >
                {L.codesAddBtn}
              </button>
            </div>
          )}
          {addMsg && (
            <span role="status" className={'dlr-chipHint' + (addMsg.kind === 'bad' ? ' dlr-addWarn' : '')}>
              {addMsg.kind === 'dup' ? L.codesAddDup(addMsg.code) : L.codesAddBad(addMsg.code)}
            </span>
          )}
        </div>
      )}
      {CODE_CATEGORIES.map((cat) => {
        const items = KNOWN_CODES.filter((k) => k.cat === cat)
        if (items.length === 0) return null
        // 组内仍是「已选靠前」+ 其余按 KNOWN_CODES 规范顺序（v0.1.5 行为），
        // 分组只决定行归属，勾选不会让 chip 跳到别的组去。
        const picked = items.filter((k) => selSet.has(k.code))
        const others = items.filter((k) => !selSet.has(k.code))
        return (
          <div className="dlr-chipGroup" key={cat}>
            <span className="dlr-chipGroupLabel">
              {L.catLabel[cat] || cat}
              {picked.length > 0 && <span>({picked.length})</span>}
              {L.catNote[cat] ? <em>{L.catNote[cat]}</em> : null}
            </span>
            <div className="dlr-chips">
              {picked.map(chip)}
              {others.map(chip)}
            </div>
          </div>
        )
      })}
    </div>
  )
}

/** 覆盖行：数值 -1 = 继承全局（与宿主 DEFAULT/coerce 的哨兵一致）。 */
const OVERRIDE_INHERIT = -1
const blankOverride = () => ({
  provider: '',
  model: '',
  maxRetries: OVERRIDE_INHERIT,
  initialDelayMs: OVERRIDE_INHERIT,
  maxDelayMs: OVERRIDE_INHERIT,
  jitterRatio: OVERRIDE_INHERIT,
})
const numKeep = (v) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : OVERRIDE_INHERIT)
/** 宿主来的覆盖行 → 草稿形状（缺字段一律按「继承」）。 */
const normOverrides = (v) =>
  (Array.isArray(v) ? v : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => ({
      provider: strOr(row.provider, '*'),
      model: strOr(row.model, '*'),
      maxRetries: numKeep(row.maxRetries),
      initialDelayMs: numKeep(row.initialDelayMs),
      maxDelayMs: numKeep(row.maxDelayMs),
      jitterRatio: numKeep(row.jitterRatio),
    }))

const strOr = (v, d) => (typeof v === 'string' ? v : d)
const numOr = (v, d) => (typeof v === 'number' ? v : d)
const normCodes = (v) => (Array.isArray(v) ? v : []).filter((c) => typeof c === 'string' && c.length > 0)

function projectValue(value) {
  return {
    // enabled 用严格真值判定，与宿主默认 false 对齐（旧写法 !== false 会把缺字段当开启）
    enabled: value.enabled === true,
    maxRetries: numOr(value.maxRetries, DEFAULTS.maxRetries),
    initialDelayMs: numOr(value.initialDelayMs, DEFAULTS.initialDelayMs),
    maxDelayMs: numOr(value.maxDelayMs, DEFAULTS.maxDelayMs),
    jitterRatio: numOr(value.jitterRatio, DEFAULTS.jitterRatio),
    retryableCodes: normCodes(value.retryableCodes),
    autoContinue: value.autoContinue === true,
    maxContinuations: numOr(value.maxContinuations, DEFAULTS.maxContinuations),
    continuationPrompt: strOr(value.continuationPrompt, DEFAULTS.continuationPrompt),
    continueOnError: value.continueOnError === true,
    // 缺字段按开启处理：与宿主默认 true 对齐（旧版本宿主没有这两个字段时不应显示成关闭）
    honorProviderRetryAfter: value.honorProviderRetryAfter !== false,
    maxProviderRetryAfterMs: numOr(value.maxProviderRetryAfterMs, DEFAULTS.maxProviderRetryAfterMs),
    overrides: normOverrides(value.overrides),
  }
}

/** 续写提示词模板：id 稳定，文案随语言；text 就是写进 continuationPrompt 的值。 */
const PROMPT_TEMPLATES = {
  zh: [
    { id: 'default', label: '内置默认', text: '' },
    { id: 'keep', label: '直接续写', text: '继续。从中断处往下写，不要重复已经输出的内容，也不要重新开头。' },
    { id: 'answer', label: '先给结论', text: '上一条回复被输出长度上限截断。请先直接给出最终答案，再补最关键的论证；不要重复已经输出的内容。' },
    { id: 'think', label: '压缩思考', text: '上一条回复在思考阶段就达到输出上限。请压缩推理：直接给出最终答案，只在必要处给一行理由，不要展开长篇思考。' },
  ],
  en: [
    { id: 'default', label: 'Built-in default', text: '' },
    { id: 'keep', label: 'Resume', text: 'Continue. Resume from where you stopped, without repeating what you already wrote or starting over.' },
    { id: 'answer', label: 'Answer first', text: 'The previous reply was cut off by the output length limit. Give the final answer first, then only the most essential argument; do not repeat what you already wrote.' },
    { id: 'think', label: 'Compress thinking', text: 'The previous reply hit the output limit while still thinking. Compress your reasoning: give the final answer directly, with at most one line of justification per step.' },
  ],
}
const templatesOf = (lang) => PROMPT_TEMPLATES[lang] || PROMPT_TEMPLATES.zh

/** 观测路由（宿主 webServer 注册，同源同路径）。 */
const STATS_ROUTE = '/dsh-llm-retry-settings/stats'
const LOG_ROUTE = '/dsh-llm-retry-settings/log'

const fmtMs = (ms) => (ms >= 1000 ? `${(ms / 1000).toFixed(ms % 1000 === 0 ? 0 : 1)}s` : `${Math.round(ms)}ms`)
/**
 * 时间格式化器只建一次（面板每次重渲染最多 8 行，别再逐行走 toLocaleTimeString）。
 * 必须显式给「时:分:秒」——`new Intl.DateTimeFormat()` 的默认选项只有年月日，
 * 最近记录里几行会显示成同一个日期，等于没有时间信息（2026-10-05 修）。
 */
const CLOCK_FMT = typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
  ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
  : null
const CLOCK_MIN_FMT = typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
  ? new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
  : null
const DAY_FMT = typeof Intl !== 'undefined' && typeof Intl.DateTimeFormat === 'function'
  ? new Intl.DateTimeFormat(undefined, { month: '2-digit', day: '2-digit' })
  : null
const fmtClock = (t) => {
  try {
    const date = new Date(t)
    if (!CLOCK_FMT) return date.toLocaleTimeString()
    const today = new Date()
    const sameDay = date.getFullYear() === today.getFullYear() && date.getMonth() === today.getMonth() && date.getDate() === today.getDate()
    // 当天只给「时:分:秒」；跨天的记录补「月-日 时:分」（列宽按这个更长的情况留）
    if (sameDay || !DAY_FMT) return CLOCK_FMT.format(date)
    return DAY_FMT.format(date) + ' ' + (CLOCK_MIN_FMT ? CLOCK_MIN_FMT.format(date) : '')
  } catch (error) {
    return '-'
  }
}
/**
 * 「按 provider」的显示名：某 provider 在最近记录里只出现过唯一 model 时显示
 * provider/model（否则只显示 provider，避免歧义）。
 */
const providerLabels = (recent) => {
  const map = new Map()
  for (const entry of Array.isArray(recent) ? recent : []) {
    if (!entry || typeof entry.provider !== 'string' || entry.provider === '') continue
    const models = map.get(entry.provider) || new Set()
    if (typeof entry.model === 'string' && entry.model !== '') models.add(entry.model)
    map.set(entry.provider, models)
  }
  const labels = new Map()
  for (const [provider, models] of map) {
    labels.set(provider, models.size === 1 ? provider + '/' + [...models][0] : provider)
  }
  return labels
}

/** 一条记录的 provider/model 标签（宿主旧版拿不到 model 时就只有 provider）。 */
const entryTarget = (entry) => {
  if (!entry || typeof entry.provider !== 'string' || entry.provider === '') return ''
  return typeof entry.model === 'string' && entry.model !== '' ? entry.provider + '/' + entry.model : entry.provider
}

const topEntries = (bag, n) =>
  Object.entries(bag && typeof bag === 'object' ? bag : {})
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)

/** 当前文案状态：内置默认 / 命中某个模板 / 自定义。 */
const promptStateLabel = (L, text) => {
  if (String(text || '').trim() === '') return L.fieldPromptDefault
  const hit = templatesOf(detectLang()).find((tpl) => tpl.text === text)
  return hit ? L.fieldPromptTemplateState(hit.label) : L.fieldPromptCustom
}

/**
 * 重试间隔和等待预算。每个点代表一次重试前的等待时长。
 * 口径与宿主/官方重试链一致：delay 从 initialDelayMs 起每次 ×2，到 maxDelayMs 封顶；
 * 折线按基础间隔绘制，预算包含抖动范围。
 */
function BackoffViz({ maxRetries, initialDelayMs, maxDelayMs, jitterRatio }) {
  const L = useL()
  const rounds = Math.max(0, Math.floor(Number(maxRetries) || 0))
  let delay = Math.max(1, Number(initialDelayMs) || 1)
  const capMs = Math.max(1, Number(maxDelayMs) || 1)
  const jitter = Math.max(0, Math.min(1, Number(jitterRatio) || 0))
  // 图表只画前 12 次，预算包含全部重试。封顶后的各档等待相同，合并计算。
  const steps = Array(Math.min(rounds, 12)).fill(capMs)
  let total = 0
  let upper = 0
  let i = 0
  for (; i < rounds && delay < capMs; i += 1) {
    if (i < steps.length) steps[i] = delay
    total += delay
    upper += Math.min(delay * (1 + jitter), capMs)
    delay *= 2
  }
  const capped = (rounds - i) * capMs
  if (steps.length === 0) {
    return (
      <div className="dlr-vizBox">
        <span className="dlr-groupTitle">{L.groupBackoff}</span>
        <span className="dlr-note">{L.backoffEmpty}</span>
      </div>
    )
  }
  const seq = L.backoffSeq(steps.map(fmtMs).join(' → '), steps.length)
  const low = fmtMs((total + capped) * (1 - jitter))
  const high = fmtMs(upper + capped)
  const points = steps.map((v, i) => [100 * (i + 1) / steps.length, 100 - 100 * v / capMs])
  return (
    <div className="dlr-vizBox">
      <div className="dlr-chartHead">
        <span className="dlr-groupTitle" title={L.backoffHint(Math.round(jitter * 100))}>
          {L.groupBackoff}
          {steps.length < rounds && <span className="dlr-preview">{L.previewCount(steps.length)}</span>}
        </span>
        <span className="dlr-budget">{L.backoffBudget(low === high ? low : low + ' – ' + high, rounds)}</span>
      </div>
      <div className="dlr-plot" role="img" aria-label={seq} title={seq}>
        <div className="dlr-y">
          <span>{fmtMs(capMs)}</span>
          <span>{fmtMs(capMs / 2)}</span>
          <span>0</span>
        </div>
        <svg className="dlr-graph">
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" overflow="visible">
            <path d="M0 0H100 M0 50H100 M0 100H100" />
            <polyline points={'0,100 ' + points.join(' ')} />
          </svg>
          {points.map(([x, y], i) => (
            <g key={i}>
              <title>{(i + 1) + ' · ' + fmtMs(steps[i])}</title>
              <circle cx={x + '%'} cy={y + '%'} r="2.5" />
              <text x={x + '%'} y="100%" dy="16">{i + 1}</text>
            </g>
          ))}
        </svg>
      </div>
    </div>
  )
}

/** provider/model 覆盖表：provider、model 文本框 + 四档数值（空 = 继承全局）。 */
function OverridesEditor({ rows, disabled, onChange }) {
  const L = useL()
  const setField = (i, key, v) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: v } : r)))
  const numText = (r, key) => (typeof r[key] === 'number' && r[key] >= 0 ? String(r[key]) : '')
  const numValue = (r, key, scale) => {
    const raw = r[key]
    if (typeof raw !== 'number' || raw < 0) return ''
    // 保留一位小数：抖动按 % 显示时，0.5% 直接 Math.round 会显示成 1（与实际存储值不符）
    return String(scale === undefined ? raw : Math.round(raw * scale * 10) / 10)
  }
  const input = (i, key, r, label, scale) => (
    <label>
      {label}
      <input
        className="dlr-input"
        value={scale === undefined ? numText(r, key) : numValue(r, key, scale)}
        placeholder="—"
        inputMode={scale ? 'decimal' : 'numeric'}
        spellCheck={false}
        disabled={disabled}
        onChange={(e) => {
          const text = e.target.value.trim()
          if (text === '') return setField(i, key, OVERRIDE_INHERIT)
          const parsed = Number(text)
          if (!Number.isFinite(parsed)) return
          setField(i, key, scale === undefined ? Math.max(0, Math.floor(parsed)) : Math.max(0, Math.min(1, parsed / scale)))
        }}
      />
    </label>
  )
  return (
    <div className="dlr-ovBox">
      {rows.length === 0 && <span className="dlr-note">{L.overridesNone}</span>}
      {rows.map((r, i) => (
        <div className="dlr-ovRow" key={i}>
          <label>
            {L.providerLabel}
            <input
              className="dlr-input"
              value={r.provider}
              placeholder={L.overrideProviderPlaceholder}
              spellCheck={false}
              disabled={disabled}
              onChange={(e) => setField(i, 'provider', e.target.value)}
            />
          </label>
          <label>
            {L.modelLabel}
            <input
              className="dlr-input"
              value={r.model}
              placeholder={L.overrideModelPlaceholder}
              spellCheck={false}
              disabled={disabled}
              onChange={(e) => setField(i, 'model', e.target.value)}
            />
          </label>
          {input(i, 'maxRetries', r, L.overrideShortRetries)}
          {input(i, 'initialDelayMs', r, L.overrideShortInitial)}
          {input(i, 'maxDelayMs', r, L.overrideShortMax)}
          {input(i, 'jitterRatio', r, L.overrideShortJitter, 100)}
          <button type="button" className="dlr-ovDel" disabled={disabled} onClick={() => onChange(rows.filter((row, j) => j !== i))}>
            {L.overrideRemove}
          </button>
        </div>
      ))}
      <div className="dlr-ovAdd">
        <button type="button" className="dlr-addBtn" disabled={disabled} onClick={() => onChange([...rows, blankOverride()])}>
          {L.overrideAdd}
        </button>
        <span className="dlr-note">{L.overridesHint}</span>
      </div>
    </div>
  )
}

/** 观测面板：只读路由 + 手动刷新（不轮询：慢变数据只在挂载/点击时拉一次）。 */
/**
 * 设置页导航图标：循环箭头 = 重试。
 * 形状按 16px 优化——单弧 + 箭头的回转箭头，笔画 1.7、圆头，缩小后仍能认出是「重试/重来」，
 * 与官方导航图标（outline、16px、currentColor）同一套视觉语言。颜色继承导航行，不写死。
 */
function RetryNavIcon({ size = 16 }) {
  // 实心标记（不是线性图标）：圆角方块描的是「一块」，中间用 evenodd 挖出回转箭头，
  // 挖空处透出导航行自身的底色 —— 所以选中态（浅蓝底）和普通态（白底）都正确，颜色只吃 currentColor。
  // 箭头是「环带在末端张开成箭头」的单条闭合路径，不是「环带 + 独立三角」：
  // 后者两段会重叠，evenodd 下重叠区会被重新填实，挖空里出现一块残渣。
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" aria-hidden="true" focusable="false">
      <path
        d="M4.69 0.50H11.31A4.19 4.19 0 0 1 15.50 4.69V11.31A4.19 4.19 0 0 1 11.31 15.50H4.69A4.19 4.19 0 0 1 0.50 11.31V4.69A4.19 4.19 0 0 1 4.69 0.50Z M12.11 10.37A4.74 4.74 0 1 1 11.52 4.83L12.39 4.05L13.74 7.29L9.35 6.78L10.21 6.01A2.98 2.98 0 1 0 10.58 9.49Z"
        fill="currentColor"
        fillRule="evenodd"
      />
    </svg>
  )
}

const StatsPanel = memo(function StatsPanel({ logPath, live, lang }) {
  // 语言走 prop 而不是内部 detectLang()：memo 只做浅比较，logPath/live 不变就不会重渲染，
  // 面板会停留在切换前的语言。lang 变化即重渲染。
  const L = STR[lang] || ZH
  const [state, setState] = useState({ status: live ? 'idle' : 'stale', data: null, error: '' })
  const [tail, setTail] = useState(null)
  const load = useCallback(async () => {
    // 宿主半边还没重载时路由根本不在：不白跑一次 404 请求
    if (!live) {
      setState({ status: 'stale', data: null, error: '' })
      return
    }
    setState((prev) => ({ ...prev, status: 'loading' }))
    try {
      const res = await fetch(STATS_ROUTE, { cache: 'no-store' })
      if (!res.ok) throw new Error('HTTP ' + res.status)
      const data = await res.json()
      setState({ status: 'ready', data, error: '' })
    } catch (error) {
      setState({ status: 'error', data: null, error: String((error && error.message) || error) })
    }
  }, [live])
  useEffect(() => {
    void load()
  }, [load])
  const toggleTail = () => {
    if (tail !== null) {
      setTail(null)
      return
    }
    void (async () => {
      try {
        const res = await fetch(LOG_ROUTE + '?tail=60', { cache: 'no-store' })
        const data = await res.json()
        setTail(Array.isArray(data.lines) ? data.lines.join('\n') : '')
      } catch (error) {
        setTail('')
      }
    })()
  }
  const stats = state.data && state.data.stats ? state.data.stats : null
  const kinds = { retry: L.statsKindRetry, continue: L.statsKindContinue, cap: L.statsKindCap, skip: L.statsKindSkip }
  // 累计（跨进程，来自 events.jsonl）：宿主半边未重载时没有该字段，退回本进程
  const life = state.data && state.data.lifetime ? state.data.lifetime : null
  const codes = topEntries(life ? life.byCode : stats ? stats.byCode : {}, 6)
  const providers = topEntries(life ? life.byProvider : stats ? stats.byProvider : {}, 6)
  const providerNames = stats ? providerLabels(stats.recent) : new Map()
  // 覆盖规则的 model 必须精确匹配：把宿主当前认识的 provider/model 直接列出来照抄
  const liveModels = (() => {
    const map = state.data && state.data.models
    if (!map || typeof map !== 'object') return []
    const seen = new Set()
    for (const value of Object.values(map)) {
      if (!value || typeof value.provider !== 'string' || typeof value.model !== 'string') continue
      if (value.model === '') continue
      seen.add((value.provider ? value.provider + '/' : '') + value.model)
    }
    return [...seen]
  })()
  // 一条事件都没有时不铺两列空表和空记录区，整个面板收成 4 个计数 + 一行提示
  const total = life
    ? life.retries + life.continues + life.capped + life.skipped
    : stats ? stats.retries + stats.continues + stats.capped + stats.skipped : 0
  const idle = !!stats && stats.recent.length === 0 && total === 0
  // 占比条：以本列最大值为满格；极小值也留 3% 宽度，避免「有 1 次却看不见条」
  const maxCode = codes.length > 0 ? codes[0][1] : 0
  const maxProvider = providers.length > 0 ? providers[0][1] : 0
  const pct = (value, max) => (max > 0 ? Math.max(3, Math.round((value / max) * 100)) + '%' : '0%')
  const recent = stats ? stats.recent.slice(-8).reverse() : []
  return (
    <div className="dlr-block">
      <div className="dlr-blockHead">
        <h3 className="dlr-groupTitle">{L.groupStats}</h3>
        <button type="button" className="dlr-miniBtn" onClick={() => void load()}>
          {state.status === 'loading' ? L.statsLoading : L.statsRefresh}
        </button>
      </div>
      {state.status === 'stale' && <span className="dlr-fail">{L.statsStale}</span>}
      {state.status === 'error' && <span className="dlr-fail">{L.statsUnavailable(state.error)}</span>}
      {stats && (
        <table className="dlr-statsGrid" aria-label={L.groupStats}>
          <thead>
            <tr>
              <th />
              <th scope="col">{L.statsRetries}</th>
              <th scope="col">{L.statsContinues}</th>
              <th scope="col">{L.statsCapped}</th>
              <th scope="col">{L.statsSkipped}</th>
            </tr>
          </thead>
          <tbody>
            {life && (
              <tr>
                <th scope="row" title={L.statsLifetimeNote}>{L.statsTotal}</th>
                <td>{life.retries}</td><td>{life.continues}</td><td>{life.capped}</td><td>{life.skipped}</td>
              </tr>
            )}
            <tr>
              <th scope="row">{L.statsInProcess}</th>
              <td>{stats.retries}</td><td>{stats.continues}</td><td>{stats.capped}</td><td>{stats.skipped}</td>
            </tr>
          </tbody>
        </table>
      )}
      {liveModels.length > 0 && (
        <div className="dlr-modelBox">
          <span className="dlr-note">{L.statsModels}</span>
          <div className="dlr-modelChips">
            {liveModels.slice(0, 6).map((model) => (
              <span className="dlr-modelChip" key={model} title={model}>{model}</span>
            ))}
            {liveModels.length > 6 && (
              <span className="dlr-modelChip more" title={liveModels.slice(6).join('、')}>+{liveModels.length - 6}</span>
            )}
          </div>
        </div>
      )}
      {idle && <span className="dlr-note">{L.statsEmpty}</span>}
      {stats && !idle && (
        <div className="dlr-statsCols">
          <div className="dlr-statsCol">
            <span className="dlr-colTitle">{L.statsByCode}</span>
            {codes.length === 0 && <span className="dlr-note">{L.statsEmpty}</span>}
            {codes.map(([key, count]) => (
              <span className="dlr-barRow" key={key}>
                <span className="dlr-bar" style={{ width: pct(count, maxCode) }} aria-hidden="true" />
                <code className="dlr-barKey" title={key}>{key}</code>
                <span className="dlr-barVal">{count}</span>
              </span>
            ))}
          </div>
          <div className="dlr-statsCol">
            <span className="dlr-colTitle">{L.statsByProvider}</span>
            {providers.length === 0 && <span className="dlr-note">{L.statsEmpty}</span>}
            {providers.map(([key, count]) => {
              const label = providerNames.get(key) || key
              return (
                <span className="dlr-barRow" key={key}>
                  <span className="dlr-bar" style={{ width: pct(count, maxProvider) }} aria-hidden="true" />
                  <span className="dlr-barKey" title={label}>{label}</span>
                  <span className="dlr-barVal">{count}</span>
                </span>
              )
            })}
          </div>
        </div>
      )}
      {stats && !idle && (
        <div className="dlr-recent">
          <span className="dlr-colTitle">{L.statsRecent}</span>
          {recent.length === 0 && <span className="dlr-note">{L.statsEmpty}</span>}
          {recent.map((entry, i) => (
            <span className="dlr-recentRow" key={i}>
              <span className="dlr-time">{fmtClock(entry.t)}</span>
              <span className="dlr-kind">{kinds[entry.kind] || entry.kind}</span>
              {entry.code ? <code className="dlr-mono" title={entry.code}>{entry.code}</code> : <span />}
              <span className="dlr-mono" title={entryTarget(entry)}>{entryTarget(entry)}</span>
              <span className="dlr-time">{typeof entry.delayMs === 'number' ? fmtMs(entry.delayMs) : ''}</span>
            </span>
          ))}
        </div>
      )}
      <div className="dlr-statsFoot">
        <span className="dlr-note">
          {state.data
            ? L.statsDiag(state.data.diagTag) + (stats ? ' · ' + L.statsUptime((state.data.now - stats.startedAt) / 60000) : '')
            : logPath || L.logFile}
        </span>
        <button type="button" className="dlr-miniBtn" onClick={toggleTail}>
          {tail !== null ? L.statsLogHide : L.statsLogTail}
        </button>
      </div>
      {tail !== null && <pre className="dlr-logTail">{tail === '' ? L.statsLogEmpty : tail}</pre>}
    </div>
  )
})

const sameJson = (a, b) => JSON.stringify(a) === JSON.stringify(b)

function RetrySettingsRow({ useScope, scope, hostHome }) {
  const snap = useScope((s) => s)
  useL()
  const ready = snap && snap.status === 'ready'
  // 宿主半边是否已重载：新版会在 settings base 层注入只读 logPath（旧版没有）。
  const hostFresh = !!(ready && snap.value && typeof snap.value.logPath === 'string' && snap.value.logPath !== '')
  const current = projectValue((ready && snap.value) || {})
  const writable = !!(ready && snap.writable)

  const [draft, setDraft] = useState(current)
  const [saveState, setSaveState] = useState(null) // null | 'saving' | 'ok' | 'fail'
  const [addMsg, setAddMsg] = useState(null) // 自定义码输入反馈 null | {kind:'dup'|'bad', code}
  const [logMsg, setLogMsg] = useState(null) // 打开日志失败提示 null | 'nobridge'
  /** 根节点引用：滚动优化要在挂载后沿祖先链找「真正在滚的那个容器」。 */
  const cardRef = useRef(null)

  // 外部变更跟随（渲染期调整，无 effect 竞态）：快照变化时，草稿若仍是旧快照的
  // 原样（用户没改过）就跟随更新；用户改过则保留草稿（dirty）
  const currentKey = JSON.stringify(current)
  const [prevKey, setPrevKey] = useState(currentKey)
  if (currentKey !== prevKey) {
    setPrevKey(currentKey)
    if (JSON.stringify(draft) === prevKey) setDraft(current)
  }

  const dirty = JSON.stringify(draft) !== currentKey
  // 与宿主 coerceConfig 的收尾夹取保持一致（src/index.ts: `if (cfg.initialDelayMs > cfg.maxDelayMs)`）：
  // 官方 localDelay 也以 maxDelayMs 封顶，所以初始退避大于最大退避时每档实际都等 maxDelayMs。
  const update = (field, v) => setDraft((d) => {
    const next = { ...d, [field]: v }
    if (next.initialDelayMs > next.maxDelayMs) next.initialDelayMs = next.maxDelayMs
    return next
  })
  const codesOf = (d) => (Array.isArray(d.retryableCodes) ? d.retryableCodes : [])
  const toggleCode = (code) => {
    const cur = codesOf(draft)
    update('retryableCodes', cur.includes(code) ? cur.filter((c) => c !== code) : [...cur, code])
  }
  // 自定义错误码：归一化为宿主风格（大写），只放行合理的标识符字符。
  // KNOWN 码也允许手输（等于勾选）；已存在时给一次性反馈，不重复追加。
  // 反馈写在 updater 外：updater 在并发渲染下可能被跑多次，不适合带副作用。
  const addCode = (raw) => {
    const code = String(raw ?? '').trim().toUpperCase()
    // 返回值 = 是否真的加入：CodeChips 只在成功时清空输入框（失败保留原文，不必重敲）
    if (code === '') return false
    if (!CODE_RE.test(code)) { setAddMsg({ kind: 'bad', code }); return false }
    const cur = codesOf(draft)
    if (cur.includes(code)) { setAddMsg({ kind: 'dup', code }); return false }
    setAddMsg(null)
    update('retryableCodes', [...cur, code])
    return true
  }

  const save = useCallback(async () => {
    setSaveState('saving')
    // 差集一次写入。逐字段 await 会变成 N 个串行往返，每个都走一遍 revision 校验 + 落盘 +
    // 广播；改成一条 mutate 带多个 op：一次往返、一次 revision。
    const ops = Object.entries(draft)
      .filter(([k, v]) => !sameJson(current[k], v))
      .map(([k, v]) => ({ op: 'set', path: [k], value: v }))
    try {
      if (ops.length > 0) {
        // 0.1.6 的 settingsScope 未必认同一套 op 形状：没有 mutate 就退回逐字段 set
        if (typeof scope.mutate === 'function') await scope.mutate(ops)
        else for (const op of ops) await scope.set(op.path[0], op.value)
      }
    } catch { setSaveState('fail'); return }
    // 写入成功时响应里的 view 已被 absorb 进快照 ⇒ 先立即对账（正常保存 0 等待）；
    // 只有快照还没跟上时才进入 200ms 重试。
    const matches = () => {
      try { return sameJson(projectValue(scope.getSnapshot().value || {}), draft) } catch { return false }
    }
    const done = () => {
      setSaveState('ok')
      setTimeout(() => setSaveState((s) => (s === 'ok' ? null : s)), 2500)
    }
    if (matches()) { done(); return }
    for (let i = 0; i < 10; i++) {
      await new Promise((r) => setTimeout(r, 200))
      if (matches()) { done(); return }
    }
    setSaveState('fail')
  }, [draft, current, scope])

  const revert = () => { setDraft(current); setSaveState(null) }

  // 宿主日志的绝对路径由宿主半边经 settings base 层注入（只读 logPath）。
  // 壳层桥 window.dshDesktop.openPath(绝对路径) 走 Rust file_open → explorer。
  // 注意不要用 bridge.recovery.openLogs()：那是「桌面壳自己的日志」
  // （%APPDATA%\DSH Desktop\logs），不是内核 home 下的 ~/.dsh/logs。
  // 绝对路径三级来源：① 宿主半边经 settings 注入的只读 logPath（权威，尊重 DSH_HOME）；
  // ② remote.$host.home + .dsh/logs/…（宿主半边未重载时也能用，无需重启内核）；③ 空 → 退化为复制路径。
  const logAbsolute = () => {
    for (const layer of [snap && snap.value, snap && snap.base]) {
      if (layer && typeof layer.logPath === 'string' && layer.logPath !== '') return layer.logPath
    }
    return logPathFromHome(hostHome ? hostHome() : '')
  }

  const copyLogPath = () => {
    const absolute = logAbsolute()
    const text = absolute !== '' ? absolute : L.logFile
    const bridge = typeof window === 'undefined' ? undefined : window.dshDesktop
    if (bridge && typeof bridge.copyText === 'function') {
      try { bridge.copyText(text); setLogMsg('copied'); return } catch (error) { /* 落到浏览器剪贴板 */ }
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      navigator.clipboard.writeText(text).then(
        () => setLogMsg('copied'),
        () => setLogMsg('manual'),
      )
      return
    }
    setLogMsg('manual')
  }

  // 宿主路径还没到位（宿主半边未重载 / 浏览器环境）时退化为复制路径，
  // 而不是跳到错误的目录去。
  const openLog = () => {
    const bridge = typeof window === 'undefined' ? undefined : window.dshDesktop
    const absolute = logAbsolute()
    if (bridge && absolute !== '' && typeof bridge.openPath === 'function') {
      try { bridge.openPath(absolute); setLogMsg(null); return } catch (error) { /* 落到复制兜底 */ }
    }
    copyLogPath()
  }
  const retryDisabled = !writable || !draft.enabled
  const retryStatus = draft.enabled ? L.statusOn(draft.maxRetries) : L.statusOff
  const continuation = draft.autoContinue && draft.maxContinuations > 0 ? L.continueOn(draft.maxContinuations) : L.continueOff
  const status = retryStatus + (detectLang() === 'zh' ? '，' : ', ') + continuation

  // ── 滚动流畅性（2026-10-04）────────────────────────────────────────────────
  // 症状：本分区高 ~1977px，DSH 设置面板的滚动容器（.VOzbGW_options，clientH 915 /
  //   scrollH 2026）**没有合成层提示** ⇒ 滚动时每帧都要重栅格化整块内容。
  // 量具：真窗口 1600×1000 + `--force_low_power_gpu` + CDP 真实滚轮事件（165Hz，帧预算
  //   6.06ms；无头走软渲染，数字不可信）。基线：静止 p50 6.1ms 满帧，滚动 p50 12.1~18.1ms /
  //   p95 24.3ms / p99 30ms / max 79~152ms、**11~13 帧超 16.7ms**；程序化跳滚更差
  //   （63/146 帧超预算，总时长 1866ms）。
  // 修法：给「真正在滚的那个祖先」加 `will-change:scroll-position`（语义即「此容器会滚」，
  //   不建无条件层、不改布局、视觉零差异）⇒ 实测 p50 6.1ms / p95 6.2ms / **0-of-410 帧
  //   超预算**，总时长 1866ms → 604ms。
  // 为什么用 JS 沿祖先找，而不是 CSS 结构选择器（如 `div:has(> div > .dlr-card)`）：
  //   宿主槽位结构在 0.1.6→0.2.1 之间变过，结构选择器会**静默失效**；沿祖先只认
  //   「overflow-y 可滚且内容溢出」这一事实，与层级、类名都无关。两种下发方式实测等价
  //   （各 4 轮：超标 4/1795 帧 vs 1/1649 帧）。
  // ★ 本分区已实测否掉、勿再加回来：
  //   · `content-visibility:auto` —— 本分区列表太短，行级 74~91 帧超标、子块级 85 帧；
  //   · 删掉 .dlr-card 的 `contain:layout paint` —— 15 → 47~58 帧超标，它在这里是**净收益**
  //     （与混元那边「contain 加在滚动容器上更差」不矛盾：那边加在滚动容器自身）；
  //   · 给 .dlr-card 加 will-change —— 它不是滚动容器，86/125 帧超标；
  //   · 把 .dlr-card 改成自带滚动容器 —— 有效（0~1/125）但改交互形态，不必要。
  useEffect(() => {
    const card = cardRef.current
    if (!card) return
    let target = null
    let prev = ''
    // —— 吸顶补缝（2026-10-05）——
    // 宿主滚动容器有 24px 内边距，sticky 的 top:0 相对内容盒 ⇒ 吸住时顶栏上方会留一条 24px 的缝，
    // 滚上去的内容从缝里露出来。这里在**真正吸住时**给顶栏加 data-stuck，由 CSS 补一块同色背景带。
    // 不用 `@container scroll-state(stuck: top)`：本机运行时不支持，实测缝照漏（用户截图）。
    const head = card.querySelector('.dlr-head')
    let scroller = null
    let ticking = false
    const syncStuck = () => {
      ticking = false
      if (!head || !card.isConnected) return
      const scrolled = scroller && scroller.isConnected ? scroller.scrollTop : 0
      const headTop = head.getBoundingClientRect().top
      const cardTop = card.getBoundingClientRect().top
      // 顶栏是卡片第一个子元素、卡片没有上内边距 ⇒ 未吸住时 headTop === cardTop；
      // 一旦吸住，卡片继续上滚而顶栏被钉住，headTop 就会明显大于 cardTop。
      // 这个判据不需要知道滚动容器的内边距，也不依赖「两次采样」，单帧即可判定。
      const stuck = scrolled > 0 && headTop > cardTop + 0.5
      if (stuck !== (head.dataset.stuck === '1')) head.dataset.stuck = stuck ? '1' : '0'
    }
    const onScroll = (event) => {
      // 页内其它区域的滚动（聊天、下拉、错误码列表）与本卡片无关，串进来会白白每帧读两次
      // rect。scroll 事件的 target 就是滚动元素：不含本卡片就跳过（contains 不触发布局）。
      const source = event && event.target
      if (source && source !== document && source !== scroller && !(source.contains && source.contains(card))) return
      // 挂载时还没找到滚动容器（面板尚未可滚 / 宿主换了元素）：第一次滚动时再找一次
      if (!scroller || !scroller.isConnected) apply()
      if (ticking) return
      ticking = true
      if (typeof requestAnimationFrame === 'function') requestAnimationFrame(syncStuck)
      else syncStuck()
    }
    const apply = () => {
      if (target && target.isConnected) return
      let el = card.parentElement
      // 不再设深度上限：宿主把可滚容器放得深一些也照样能找到
      while (el) {
        const cs = getComputedStyle(el)
        const scrolls =
          (cs.overflowY === 'auto' || cs.overflowY === 'scroll' || cs.overflowY === 'overlay') &&
          el.scrollHeight > el.clientHeight + 2
        if (scrolls) {
          // 宿主若已自行内联声明 will-change，就不覆盖它的选择
          if (el.style.willChange !== '') { scroller = el; return }
          prev = el.style.willChange
          el.style.willChange = 'scroll-position'
          target = el
          scroller = el
          return
        }
        el = el.parentElement
      }
    }
    apply()
    // 冒泡不到也要收到：scroll 事件不冒泡，但捕获阶段能在 document 上收到任意元素的滚动。
    // 这样即使挂载时还没找到滚动容器、或宿主换了滚动元素，也能在第一次滚动时补上。
    if (typeof document !== 'undefined') {
      document.addEventListener('scroll', onScroll, { passive: true, capture: true })
    }
    syncStuck()
    // 内容长高（加覆盖行 / 展开日志）之后才变成可滚的情况：尺寸变化时再找一次
    let ro = null
    try {
      if (typeof ResizeObserver !== 'undefined') {
        ro = new ResizeObserver(() => {
          apply()
          syncStuck()
        })
        ro.observe(card)
      }
    } catch { /* 无 ResizeObserver 的内核：只在挂载时应用一次 */ }
    return () => {
      try { if (ro) ro.disconnect() } catch { /* ignore */ }
      try { if (typeof document !== 'undefined') document.removeEventListener('scroll', onScroll, { capture: true }) } catch { /* ignore */ }
      try { if (target && target.isConnected) target.style.willChange = prev } catch { /* ignore */ }
    }
  }, [])

  return (
    <div className="dlr-card" ref={cardRef}>
      <div className="dlr-head">
        <div className="dlr-headTop">
          <div className="dlr-headText">
            <h2 className="dlr-title"><RetryNavIcon size={20} />{L.title}</h2>
            <div className="dlr-statusRow">
              <span className="dlr-status" title={status}>{status}</span>
              <span className="dlr-saveMsg" role="status">
                {dirty && saveState !== 'fail' && <span className="dlr-dirtyHint">{L.dirtyHint}</span>}
                {saveState === 'fail' && <span className="dlr-fail" title={L.saveFailedHint}>{L.saveFailed}</span>}
                {!dirty && saveState === 'ok' && <span className="dlr-ok">{L.saved}</span>}
              </span>
            </div>
            {ready && !hostFresh && <span className="dlr-fail">{L.hostStale}</span>}
          </div>
          {/* 右列两排：第一排总开关，第二排保存控件（撤销按钮常驻占位，只是不可见——
              这样「有改动/没改动」不会让按钮左右跳） */}
          <div className="dlr-headCtl">
            <Switch
              checked={draft.enabled}
              disabled={!writable}
              label={L.title}
              title={draft.enabled ? L.badgeOn : L.badgeOff}
              onClick={() => update('enabled', !draft.enabled)}
            />
            <div className="dlr-headActions">
              <button
                type="button"
                className="dlr-revertBtn"
                onClick={revert}
                disabled={saveState === 'saving'}
                tabIndex={dirty ? undefined : -1}
                aria-hidden={dirty ? undefined : true}
                style={dirty ? undefined : { visibility: 'hidden' }}
              >
                {L.revert}
              </button>
              <button type="button" className="dlr-saveBtn" disabled={!writable || !dirty || saveState === 'saving'} onClick={save}>
                {saveState === 'saving' ? L.saving : L.save}
              </button>
            </div>
          </div>
        </div>
      </div>

      <div className="dlr-body">
        {/* ① 重试参数与等待时间 */}
        <div role="group" aria-label={L.groupBehavior} className={'dlr-block dlr-behavior' + (draft.enabled ? '' : ' dlr-disabled')}>
          <div className="dlr-grid">
            <NumberField label={L.fieldRetries} hint={L.fieldRetriesHint} value={draft.maxRetries}
              min={0} step={1} suffix={L.suffixTimes}
              disabled={retryDisabled} dirty={draft.maxRetries !== current.maxRetries}
              onChange={(n) => update('maxRetries', n)} onEnter={save} />
            <NumberField label={L.fieldInitial} hint={L.fieldInitialHint} value={draft.initialDelayMs}
              min={1} step={100} suffix={L.suffixMs}
              disabled={retryDisabled} dirty={draft.initialDelayMs !== current.initialDelayMs}
              onChange={(n) => update('initialDelayMs', n)} onEnter={save} />
            <NumberField label={L.fieldMax} hint={L.fieldMaxHint} value={draft.maxDelayMs}
              min={1} step={500} suffix={L.suffixMs}
              disabled={retryDisabled} dirty={draft.maxDelayMs !== current.maxDelayMs}
              onChange={(n) => update('maxDelayMs', n)} onEnter={save} />
            {/* 输入值为 0~1，旁边标出对应的实际浮动范围。 */}
            <NumberField label={L.fieldJitter} hint={L.fieldJitterHint} value={draft.jitterRatio}
              min={0} max={1} step={0.05} float suffix={`±${Math.round(draft.jitterRatio * 100)}%`}
              disabled={retryDisabled} dirty={draft.jitterRatio !== current.jitterRatio}
              onChange={(n) => update('jitterRatio', n)} onEnter={save} />
          </div>
          <BackoffViz
            maxRetries={draft.maxRetries}
            initialDelayMs={draft.initialDelayMs}
            maxDelayMs={draft.maxDelayMs}
            jitterRatio={draft.jitterRatio}
          />
          {/* 上游 Retry-After 建议。内核规则（dsh-llm-retry/lib/index.js:168-172，逐行读过）：
              建议 ≤ maxDelayMs → delayMs = 建议（按建议等）；建议 > maxDelayMs → mode=normal 直接
              return next()（放弃重试），mode=always 则退回本地退避。本插件因此做两件事：
              ① 把 maxDelayMs 抬到装得下建议；② 建议超过用户上限时，把 failure.providerRetryAfterMs
              改写为上限——内核随后读到的是改写后的值，于是落回「按建议等」分支，等到的是上限。 */}
          <div className="dlr-switchRow">
            <Switch
              checked={draft.honorProviderRetryAfter}
              disabled={retryDisabled}
              label={L.honorRetryAfter}
              title={draft.honorProviderRetryAfter ? L.switchOn : L.switchOff}
              onClick={() => update('honorProviderRetryAfter', !draft.honorProviderRetryAfter)}
            />
            <div className="dlr-switchText">
              <span className="dlr-groupTitle">{L.honorRetryAfter}</span>
              <span className="dlr-note">{L.honorRetryAfterHint}</span>
            </div>
          </div>
          <div className={draft.honorProviderRetryAfter ? '' : 'dlr-disabled'}>
            <NumberField label={L.maxRetryAfter} hint={L.maxRetryAfterHint} value={draft.maxProviderRetryAfterMs}
              min={1000} step={1000} suffix={L.suffixMs}
              disabled={retryDisabled || !draft.honorProviderRetryAfter} dirty={draft.maxProviderRetryAfterMs !== current.maxProviderRetryAfterMs}
              onChange={(n) => update('maxProviderRetryAfterMs', n)} onEnter={save} />
          </div>
        </div>

        {/* ② 错误码：哪些错误值得重试 */}
        <div className={'dlr-block' + (draft.enabled ? '' : ' dlr-disabled')}>
          <div className="dlr-blockHead">
            <h3 className="dlr-groupTitle">{L.groupCodes}</h3>
            <div className="dlr-chipMeta">
              <span>{draft.retryableCodes.length ? L.codesCount(draft.retryableCodes.length) : L.codesNone}</span>
              {draft.retryableCodes.length > 0 && (
                <button type="button" className="dlr-chipClear" disabled={retryDisabled} onClick={() => update('retryableCodes', [])}>
                  {L.codesClear}
                </button>
              )}
            </div>
          </div>
          <div className="dlr-chipOuter">
            <span className="dlr-chipHint">{L.fieldCodesHint}</span>
            <CodeChips
              selected={draft.retryableCodes}
              disabled={retryDisabled}
              onToggle={toggleCode}
              onAdd={addCode}
              addMsg={addMsg}
            />
          </div>
        </div>

        {/* ③ 覆盖规则：按 provider/model 单独设策略 */}
        <div className={'dlr-block' + (draft.enabled ? '' : ' dlr-disabled')}>
          <div className="dlr-blockHead">
            <h3 className="dlr-groupTitle">{L.groupOverrides}</h3>
          </div>
          <OverridesEditor
            rows={draft.overrides}
            disabled={retryDisabled}
            onChange={(rows) => update('overrides', rows)}
          />
        </div>

        {/* ④ 自动续写：与重试是两条独立通路——max-tokens 不是错误，重试策略永远碰不到它，
            所以这里的开关不受上方 enabled 影响，也不随上方一起置灰。 */}
        <div className="dlr-block">
          <div className="dlr-blockHead">
            <h3 className="dlr-groupTitle">{L.groupContinue}</h3>
            <Switch
              checked={draft.autoContinue}
              disabled={!writable}
              label={L.groupContinue}
              title={draft.autoContinue ? L.switchOn : L.switchOff}
              onClick={() => update('autoContinue', !draft.autoContinue)}
            />
          </div>
          <span className="dlr-note">{L.continueHint}</span>
          <div className={'dlr-blockBody' + (draft.autoContinue ? '' : ' dlr-disabled')}>
            <div>
              <NumberField label={L.fieldMaxContinue} hint={L.fieldMaxContinueHint} value={draft.maxContinuations}
                min={0} step={1} suffix={L.suffixTimes}
                disabled={!writable || !draft.autoContinue} dirty={draft.maxContinuations !== current.maxContinuations}
                onChange={(n) => update('maxContinuations', n)} onEnter={save} />
            </div>
            {draft.autoContinue && draft.maxContinuations === 0 && (
              <span className="dlr-note">{L.continueZero}</span>
            )}
            <div className="dlr-switchRow">
              <Switch
                checked={draft.continueOnError}
                disabled={!writable || !draft.autoContinue}
                label={L.continueOnError}
                title={draft.continueOnError ? L.switchOn : L.switchOff}
                onClick={() => update('continueOnError', !draft.continueOnError)}
              />
              <div className="dlr-switchText">
                <span className="dlr-groupTitle">{L.continueOnError}</span>
                <span className="dlr-note">{L.continueOnErrorHint}</span>
              </div>
            </div>
            <div className={'dlr-cell' + (draft.continuationPrompt === current.continuationPrompt ? '' : ' dirty')}>
              <div className="dlr-promptHead">
                <label className="dlr-cellLabel" htmlFor="dlr-prompt">{L.fieldPrompt}</label>
                <select
                  className="dlr-input"
                  disabled={!writable || !draft.autoContinue}
                  aria-label={L.fieldPromptTemplate}
                  title={L.promptTemplateHint}
                  value="__pick"
                  onChange={(e) => {
                    const picked = e.target.value
                    const tpl = templatesOf(detectLang()).find((t) => t.id === picked)
                    if (tpl) update('continuationPrompt', tpl.text)
                    // 受控值恒为占位项：选同一个模板两次也要弹回去
                    e.target.value = '__pick'
                  }}
                >
                  <option value="__pick">{L.promptTemplatePick}</option>
                  {templatesOf(detectLang()).map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>{tpl.label}</option>
                  ))}
                </select>
              </div>
              <textarea
                id="dlr-prompt"
                className="dlr-textarea"
                value={draft.continuationPrompt}
                placeholder={L.fieldPromptPlaceholder}
                title={L.fieldPromptHint}
                disabled={!writable || !draft.autoContinue}
                onChange={(e) => update('continuationPrompt', e.target.value)}
              />
              <span className="dlr-cellHint">{promptStateLabel(L, draft.continuationPrompt)}</span>
            </div>
          </div>
        </div>

        {/* 观测面板：同源 fetch 只读路由；挂载与手动刷新各拉一次，不轮询。 */}
        <StatsPanel logPath={logAbsolute()} live={hostFresh} lang={detectLang()} />
      </div>

      {/* ⑥ 排错日志：按钮用宿主给出的绝对路径调壳层 openPath 打开日志目录；
          宿主路径未到位时退化为复制路径。 */}
      <div className="dlr-block">
        <div className="dlr-blockHead">
          <h3 className="dlr-groupTitle">{L.logTitle}</h3>
          <button type="button" className="dlr-miniBtn" onClick={openLog}>{L.logOpen}</button>
        </div>
        <code className="dlr-logPath">{logAbsolute() !== '' ? logAbsolute() : L.logFile}</code>
        {logMsg === 'copied' && <span className="dlr-note">{L.logCopied}</span>}
        {logMsg === 'manual' && <span className="dlr-fail">{L.logManual}</span>}
      </div>
    </div>
  )
}


// ── 双版本设置作用域适配器（2026-09-22 起）─────────────────────────────────────
// 0.1.6 及以前：ctx.settingsScope.bind({ namespace }) 提供同步快照 + 订阅 + set/mutate。
// 0.1.7 起：settingsScope 服务被整体移除（内核改为 @deepseek-ai/dsh-settings，服务名 settings），
//           客户端只能经 ctx.remote.settings 走 RPC：describe() / update() / mutate()。
// 本适配器用 remote 路径复刻老 scope 的对外形状（getSnapshot/subscribe/set/mutate）；
// ops 形状（{op:'set',path,value}）两版一致，故组件层与调用点均无需改动。
function makeRemoteSettingsScope(ctx, namespace) {
  let remote
  try {
    remote = ctx && ctx.remote ? ctx.remote.settings : undefined
  } catch (error) {
    remote = undefined
  }
  if (!remote || typeof remote.describe !== 'function') return undefined
  let snap = { value: {} }
  let revision
  /** 实际生效的命名空间键：describe() 命中哪一行就用哪一行的 ns（0.1.7 = entry id）。 */
  let target = namespace
  const subs = new Set()
  const emit = () => {
    for (const fn of Array.from(subs)) {
      try {
        fn()
      } catch (error) {
        /* 单个订阅者异常不影响其他订阅者 */
      }
    }
  }
  const absorb = (view, hostWritable) => {
    if (!view || typeof view !== 'object') return
    snap = { value: view.value || {}, revision: view.revision, schema: view.schema, status: 'ready', writable: hostWritable !== false && view.writable !== false, base: view.base, user: view.user }
    revision = view.revision
    emit()
  }
  // 0.1.7 remote RPC 统一返回 {ok:true,value}|{ok:false,error} 信封（dsh-client-connection parseConnectionResponse）
  const unwrap = (resp) => (resp && typeof resp === 'object' && 'ok' in resp ? (resp.ok ? resp.value : undefined) : resp)
  /** 被宿主拒绝的信封（写失败一律走这里，不再 throw）。 */
  const isRejected = (resp) => !!(resp && typeof resp === 'object' && 'ok' in resp && resp.ok === false)
  const absorbResp = (resp) => {
    const view = unwrap(resp)
    if (view) absorb(view)
  }
  /**
   * 写一次；被拒就重读最新 revision 再写一次（2026-10-12）。
   *
   * 证据（读的是宿主实际安装的那份）：`@deepseek-ai/dsh-settings` v0.2.1-alpha.2（package.json 实读）
   * 的 lib/index.js:511
   *   `if (expected !== void 0 && descriptor.revision !== expected) throw new SettingsConflictError(ns, expected, descriptor.revision)`
   * 而同一版本 `async update(ns, patch, expectedRevision)`（L470）**没有返回值** ⇒ 写入成功后我们拿不到新
   * revision，只能靠 describe 更新 ⇒ 第二次写入起就带着过期 revision，被拒。
   * 旧代码的 absorbResp 只做 `if (view) absorb(view)`，`{ok:false,error}` 信封被静默丢弃 ⇒
   * 界面只显示「保存失败」，真正原因看不到（用户实测）。
   * 这里重读一次再写一次（fn 体里读的是闭包中的最新 revision）；错误是「拒绝信封」还是
   * 「直接 reject」两种通道都覆盖（RPC 契约只保证前者，后者一并兜住，最多多写一次）。
   */
  const writeWithRetry = async (fn) => {
    let resp
    try {
      resp = await fn()
      if (!isRejected(resp)) {
        absorbResp(resp)
        return resp
      }
    } catch (error) {
      /* 走 reject 通道：下面统一重读再写 */
    }
    await refresh()
    resp = await fn()
    absorbResp(resp)
    return resp
  }
  const refresh = () =>
    Promise.resolve()
      .then(() => remote.describe())
      .then((all) => {
        const payload = unwrap(all)
        const list = payload && payload.namespaces
        if (!Array.isArray(list)) return
        // 双键匹配：0.1.6 命中 NS，0.1.7 命中 entry id。
        const row = list.find((r) => r && (r.ns === namespace || NS_KEYS.indexOf(r.ns) >= 0))
        if (row) target = row.ns
        absorb(row, payload && payload.writable)
      })
      .catch(() => {
        // 首次失败多半是连接/装载竞态：1.5s 后单次重试，失败不再重试（不轮询）
        if (!retried) {
          retried = true
          scheduleRefresh(1500)
        }
      })
      .then((all) => {
        // describe 成功但没找到本插件的行（装载竞态）：同样给一次单发重试
        if (!retried && snap.status !== 'ready') {
          retried = true
          scheduleRefresh(1500)
        }
      })
  void refresh()
  let primed = false
  let retried = false
  let pending = null
  const scheduleRefresh = (delay) => {
    if (pending) clearTimeout(pending)
    pending = setTimeout(() => {
      pending = null
      void refresh()
    }, delay)
  }
  try {
    if (ctx && ctx.remote && typeof ctx.remote.$on === 'function') {
      const off = ctx.remote.$on('settings/document-updated', (ns) => {
        if (NS_KEYS.indexOf(ns) >= 0) scheduleRefresh(200)
      })
      // $on 内部是 events.subscribe(this.ctx, …)：订阅挂在网关自己的 ctx 上，**不随本插件
      // fiber 释放**（官方写法即 ctx.effect(() => ctx.remote.$on(…))）。不回收的话每次热重载
      // 都累积一份监听，死 scope 每次设置变更都白跑一次 describe RPC；未触发的 200ms 定时器
      // 也会在卸载后继续跑。
      const dispose = () => {
        try {
          if (typeof off === 'function') off()
        } catch {
          /* 网关已释放 */
        }
        if (pending) {
          clearTimeout(pending)
          pending = null
        }
      }
      if (typeof ctx.effect === 'function') {
        ctx.effect(() => dispose, PLUGIN_ID + ': settings document subscription')
      }
    }
  } catch (error) {
    /* 事件通道不可用：退回手动刷新 */
  }
  return {
    getSnapshot: () => snap,
    subscribe: (fn) => {
      subs.add(fn)
      if (!primed) {
        primed = true
        void refresh()
      }
      return () => {
        subs.delete(fn)
      }
    },
    set: (key, value) =>
      writeWithRetry(() => remote.update(target, { [key]: value }, revision)).then(() => undefined),
    mutate: (ops) =>
      writeWithRetry(() => remote.mutate(target, ops, revision)).then(() => undefined),
    refresh,
  }
}

export function apply(ctx) {
  ensureCss()
  // 语言：优先跟内核 locale 设置的 language 字段（有订阅就跟随切换），
  // 拿不到就退到 <html lang> / navigator.language（见 detectLang）。
  ctx.inject(['settingsScope'], (sctx) => {
  try {
    const localeScope = sctx.settingsScope.bind({ namespace: 'locale' })
    const readLang = () => {
      try {
        const localeSnap = localeScope.getSnapshot()
        const value = localeSnap && localeSnap.value
        return value && typeof value.language === 'string' ? value.language : ''
      } catch (error) {
        return ''
      }
    }
    const syncLang = () => {
      const lang = readLang()
      if (lang !== '') setLangOf(lang)
    }
    syncLang()
    try {
      localeScope.subscribe(syncLang)
    } catch (error) {
      /* 订阅不了就只读这一次 */
    }
  } catch (error) {
    /* locale 命名空间不存在：靠 html/浏览器语言 */
  }
  })
  // ctx.remote.$host.home = 宿主 OS 用户目录（dsh-api-remotes 传的 homedir()），
  // 用于在宿主半边还没重载时也能拼出 ~/.dsh/logs/... 的绝对路径。
  const hostHome = () => {
    try {
      const home = ctx.remote && ctx.remote.$host ? ctx.remote.$host.home : undefined
      return typeof home === 'string' ? home : ''
    } catch (error) {
      return ''
    }
  }

  let registered = false
  const registerSection = (scope) => {
    if (!scope || registered) return
    registered = true
    const useScope = bindSnapshotSelector(scope)
    ctx.slots.inject('settings.section', () => ctx.slots.register({
      name: 'settings.section',
      id: 'llm-retry-settings',
      order: 15,
      // 语言必须在这里现算，不能读模块级 L：设置页只渲染当前分区（宿主 `renderSlot(…, {only: active})`），
      // 本卡片没渲染过时 L 还是模块初值 ZH ⇒ 英文界面里导航项恒为中文；而宿主会把 thunk 结果缓存进
      // 导航行（仅在 slots 版本 / locale 变化时重算），卡片渲染本身不触发重算。
      label: () => (STR[detectLang()] || ZH).title,
      inject: () => ({ useScope, scope, hostHome })
    }, RetrySettingsRow), PLUGIN_ID + ': settings section')
    // 导航图标：id 必须与 section 的 id 一致（内核按 id 匹配，未注册就退回默认字形）。
    try {
      ctx.slots.inject('settings.section.icon', () => ctx.slots.register({
        name: 'settings.section.icon',
        id: 'llm-retry-settings',
        order: 15,
      }, RetryNavIcon), PLUGIN_ID + ': settings section icon')
    } catch (error) {
      /* 0.1.6 无此槽位：忽略，导航项用默认字形 */
    }
  }
  // 0.1.6 路径：settingsScope（软注入 ⇒ 服务不存在也不会让 entry 卡 pending）
  ctx.inject(['settingsScope'], (sctx) => {
    try {
      registerSection(sctx.settingsScope.bind({ namespace: NS }))
    } catch (error) {
      /* 落到新路径 */
    }
  })
  // 0.1.7 路径：ctx.remote.settings
  ctx.inject(['remote.settings'], (sctx) => {
    try {
      registerSection(makeRemoteSettingsScope(sctx, NS))
    } catch (error) {
      /* 无设置服务：不注册分区，其余功能不受影响 */
    }
  })
}

export const inject = ['slots', 'remote']
