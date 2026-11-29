// Build supplemental line-level zh translations for strings added/changed in 19.3.0
// Usage: bun make-supplemental.mjs [help-gap.json] [supplemental.json]
// (help surface only). Env-var names, flag names, code examples and proper nouns stay as-is.
import fs from "node:fs";

const env = {
  ABLITERATION_API_KEY: "Abliteration 无审查 GLM 模型",
  AI_GATEWAY_API_KEY: "Vercel AI 网关",
  ANTHROPIC_API_KEY: "Anthropic Claude 模型",
  ANTHROPIC_CUSTOM_HEADERS:
    'Foundry 或任意自定义 ANTHROPIC_BASE_URL 网关的额外请求头（例如 "user-id: USERNAME"）',
  ANTHROPIC_FOUNDRY_API_KEY: "Foundry 模式下用作 Authorization: Bearer <token> 的 Anthropic 令牌",
  ANTHROPIC_OAUTH_TOKEN: "Anthropic OAuth（优先于 API key）",
  ANTHROPIC_SEARCH_API_KEY: "Anthropic 网页搜索（覆盖项；与主 ANTHROPIC_API_KEY 隔离）",
  ARKANECLOUD_API_KEY: "ArkaneCloud 推理模型",
  AWS_PROFILE: "AWS Bedrock（或 AWS_ACCESS_KEY_ID + AWS_SECRET_ACCESS_KEY）",
  AZURE_OPENAI_API_KEY: "Azure OpenAI 模型",
  BRAVE_API_KEY: "Brave 网页搜索",
  CEREBRAS_API_KEY: "Cerebras 模型",
  CHARM_HYPER_API_KEY: "Charm Hyper 推理网关模型",
  CLAUDE_CODE_CLIENT_CERT: "mTLS 用客户端证书（PEM 路径或内联 PEM）",
  CLAUDE_CODE_CLIENT_KEY: "mTLS 用客户端私钥（PEM 路径或内联 PEM）",
  CLAUDE_CODE_DISABLE_EXPERIMENTAL_BETAS:
    "对拒绝预发布字段的网关省略 Anthropic 预发布字段（context_management、beta 工具字段、任务预算、thinking.block_binding）",
  CLAUDE_CODE_USE_FOUNDRY: "启用 Anthropic Foundry 模式（使用 Foundry 端点 + mTLS）",
  CLINE_API_KEY: "ClinePass 订阅模型",
  COMMAND_CODE_API_KEY: "Command Code Provider API 模型",
  COPILOT_GITHUB_TOKEN: "GitHub Copilot",
  CURSOR_ACCESS_TOKEN: "Cursor AI 模型",
  EXA_API_KEY: "Exa 网页搜索",
  FIRECRAWL_API_KEY: "Firecrawl 网页搜索 + 抓取阅读后端",
  FOUNDRY_BASE_URL: "Anthropic Foundry 基础 URL（例如 https://<foundry-host>）",
  GEMINI_API_KEY: "Google Gemini 模型",
  GOOGLE_APPLICATION_CREDENTIALS: "Vertex AI 服务账号",
  GOOGLE_CLOUD_PROJECT: "Google Vertex AI（需要 GOOGLE_CLOUD_LOCATION）",
  GROQ_API_KEY: "Groq 模型",
  HELMCODE_API_KEY: "Helmcode 欧盟私有推理",
  KEENABLE_API_KEY: "Keenable 网页搜索（可选；keyless 公共回退）",
  KILO_API_KEY: "Kilo Gateway 模型",
  KIRO_API_KEY: "Kiro 智能体 IDE 模型",
  MINIMAX_API_KEY: "MiniMax 模型",
  MISTRAL_API_KEY: "Mistral 模型",
  NODE_EXTRA_CA_CERTS: "服务器证书校验用 CA 包路径（或内联 PEM）",
  OMP_PROFILE: "用于隔离智能体状态的命名配置档（等同 --profile）",
  OPENAI_API_KEY: "OpenAI GPT 模型",
  OPENCODE_API_KEY: "OpenCode Zen/OpenCode Go 模型",
  OPENROUTER_API_KEY: "OpenRouter 聚合模型",
  OTARI_API_KEY: "Otari AI 网关（工作区模型）",
  OTARI_BASE_URL: "Otari API 根地址（欧盟或自建，例如 https://host/api/v1）",
  PERPLEXITY_API_KEY: "Perplexity 网页搜索 API key（可选；匿名回退）",
  PERPLEXITY_COOKIES: "Perplexity 网页搜索（会话 cookie）",
  PI_CODING_AGENT_DIR: "会话存储目录（默认：~/",
  PI_NO_PTY: "禁用基于 PTY 的交互式 bash 执行",
  PI_PACKAGE_DIR: "覆盖包目录（用于 Nix/Guix store 路径）",
  PI_PLAN_MODEL: "覆盖规划模型（见 --plan）",
  PI_SLOW_MODEL: "覆盖慢速/推理模型（见 --slow）",
  PI_SMOL_MODEL: "覆盖轻量/快速模型（见 --smol）",
  SCW_SECRET_KEY: "Scaleway 生成式 API 模型",
  SINGULARITYAPI_DEV_API_KEY: "SingularityAPI 通用网关（300+ 模型）",
  SINGULARITYAPI_TECH_API_KEY: "SingularityAPI 预留 DeepSeek 通道",
  SOFYA_API_KEY: "Sofya 网页搜索",
  STEPFUN_API_KEY: "StepFun Step 模型",
  TAVILY_API_KEY: "Tavily 网页搜索",
  TINYFISH_API_KEY: "TinyFish 网页搜索",
  TYPESAFE_API_KEY: "TypeSafe System One 判定（自动思考、意外停止、AI 预演、eval judge()）",
  UMANS_AI_CODING_PLAN_API_KEY: "Umans AI Coding Plan 模型",
  UMANS_WEBSEARCH_PROVIDER: "Umans 网关网页搜索后端（native 或 exa）",
  WAFER_SERVERLESS_API_KEY: "Wafer Serverless（按量付费）",
  XAI_API_KEY: "xAI Grok 模型",
  YOLO_AUTO_API_KEY: "Yolo-Auto \u5305\u6708 Qwen \u6a21\u578b",
  ZAI_API_KEY: "z.ai 模型（ZhipuAI/GLM）",
};

const prose = {
  "  --plugin-dir <path>        Load plugin from directory (repeatable)":
    "  --plugin-dir <path>        从目录加载插件（可重复）",
  "  (default on) and computer.enabled (default off) settings.":
    "  （默认开启）与 computer.enabled（默认关闭）设置。",
  "  Browser and computer use run inside eval: toggle with the browser.enabled":
    "  浏览器与计算机操作在 eval 内运行：用 browser.enabled 切换",
  "  For complete environment variable reference, see:": "  完整环境变量参考见：",
  "  omp agents unpack           - Export bundled subagents to ~/.omp/agent/agents (default)":
    "  omp agents unpack           - 导出内置子代理到 ~/.omp/agent/agents（默认）",
  "  omp agents unpack --project - Export bundled subagents to ./.omp/agents":
    "  omp agents unpack --project - 导出内置子代理到 ./.omp/agents",
  "  Use `omp --profile <name> --alias <command>` to create a shell shortcut for a profile":
    "  用 `omp --profile <name> --alias <command>` 为配置档创建 shell 快捷方式",
  "Draw the composer before startup finishes: on (default; skipped when other flags or a --config overlay would change that frame), off, or force":
    "在启动完成前绘制输入框：on（默认；当其他参数或 --config 覆盖会改变该帧时跳过）、off 或 force",
  "Export or import stored provider credentials (API keys and OAuth logins) as JSON, or show or set the key that encrypts them":
    "把已保存的服务商凭据（API key 与 OAuth 登录）导入或导出为 JSON，或显示/设置加密它们所用的密钥",
  "Print mode: before exiting, wait for this run's background jobs and wake the session with each result, even when async.printWake is off; no time limit unless --max-time is set":
    "打印模式：退出前等待本次运行的后台任务，并在每个结果到达时唤醒会话，即使 async.printWake 关闭；除非设置 --max-time 否则不限时",
  "Query and act on GitLab projects, issues, MRs, and CI pipelines":
    "查询并操作 GitLab 项目、issue、MR 与 CI 流水线",
  "Start on a saved model preset (its role models and default thinking level)":
    "从已保存的模型预置启动（其各角色模型与默认思考等级）",
  "Load an extra config.yml-style overlay for this run (repeatable)":
    "为此运行额外加载一个 config.yml 风格覆盖（可重复）",
  "Disable extension discovery (explicit -e paths still work)":
    "禁用扩展发现（显式 -e 路径仍然有效）",
};

// Paths are relative to the CWD (the instance dir holding help-gap.json), not to this file:
// the pipeline scripts live in the omp-bundle repo, the per-version inputs live elsewhere.
const [gapPath, outPath] = [process.argv[2] || "help-gap.json", process.argv[3] || "supplemental.json"];
const gap = JSON.parse(fs.readFileSync(gapPath, "utf8"));
const out = {};
let missing = [];
for (const { en } of gap) {
  const m = /^(\s+)([A-Z0-9_]{3,})(\s+)- (.*)$/.exec(en);
  if (m && env[m[2]]) {
    out[en] = m[1] + m[2] + m[3] + "- " + env[m[2]];
    continue;
  }
  if (prose[en]) {
    out[en] = prose[en];
    continue;
  }
  if (m) {
    // generic fallback for "NAME - <desc> models" style rows
    const MODELS = "\u6a21\u578b";
    const FLAT = "\u5305\u6708";
    const desc = m[4]
      .replace(/\bflat-rate\b/g, FLAT)
      .replace(/\bmodels\b/g, MODELS);
    if (desc !== m[4]) {
      out[en] = m[1] + m[2] + m[3] + "- " + desc;
      continue;
    }
    missing.push(en);
  }
}
// hand-authored prose applies unconditionally (help wraps long lines, so gap detection can miss them)
for (const [en, zh] of Object.entries(prose)) out[en] = zh;

const unknownEnv = [...new Set(missing.map((l) => /^(\s+)([A-Z0-9_]{3,})/.exec(l)[2]))];
if (unknownEnv.length) console.error("UNTRANSLATED ENV VARS:", unknownEnv.join(" "));
fs.writeFileSync(outPath, JSON.stringify(out, null, 1));
console.log("supplemental entries:", Object.keys(out).length);
