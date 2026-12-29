<p align="center">
  <img src="assets/icon-180.png" width="84" alt="dsh-jev-suite icon">
</p>

# dsh-jev-suite

[English](#english) | [中文说明](#中文说明)

---

<a name="english"></a>
## English

**Zero-dependency, pure-ESM Cordis plugin suite for DeepSeek Harness (`dsh`)** that adds fast, fail-open decision intelligence to your coding agent:

- **Dynamic Reasoning Effort (`jev-auto-effort`)**: Native `Auto` effort option in the model picker; routes each prompt across `minimal → max` using a 6-axis complexity matrix (skips trivial acks like "ok / continue").
- **Tool Output Spotlight (`jev-spotlight`)**: Trims noisy long tool outputs (`bash`, `grep`, `web_fetch`, etc.) before they pollute context, while preserving errors and key spans.
- **Guardrails & Quality Gates**:
  - `jev-turn-gate`: Pre-stop verification gate (`agent/turn-stopping`).
  - `jev-retry-guard`: Stops futile permanent errors locally; lets the judge veto hopeless retries.
  - `jev-resume-guard`: Injects concise recovery context after abnormal turn endings.
  - `jev-compaction-guard`: Preserves key constraints, files, and errors across context compaction.
  - `jev-pre-guard`: Optional regex + judge safety / anti-pattern filter (disabled by default).
- **Productivity**:
  - `jev-parallel-guide`: 6-axis parallel subagent delegation hint.
  - `jev-semantic-find`: Two-stage natural-language file finder with local TF-IDF fallback.
  - `jev-title-drift`: Drift-checked automatic session title updater.
- **Bilingual Gain Dashboard (`jev-dashboard`)**:
  - Native in-app tab (`conversation.view` & `settings.section`) + standalone web UI at `/jev-suite`.
  - **One-click EN / 中文 toggle** and **CNY (¥) / USD ($)** currency display.
  - **Visual Settings UI** (saved to `~/.dsh/jev/settings.json`): add/reorder/test any **OpenAI-compatible** judge model (DeepSeek, OpenRouter, SiliconFlow, Groq, Ollama, LM Studio, etc.) or **SystemOne Relay**, configure failover chains, and customize per-model token pricing.

### Quick Start

1. Link or install `dsh-jev-suite` into your DSH profile (e.g., `~/.dsh/local-plugins/dsh-jev-suite`) and restart DeepSeek Harness.
2. Open the **JEV Dashboard** tab inside DSH (or visit `http://127.0.0.1:<dsh-web-port>/jev-suite`).
3. Click **Settings (⚙ 设置)**:
   - Switch **Language** (`English` / `中文`) and **Currency** (`USD` / `CNY` + FX rate).
   - Under **JEV Judge Models**, click a preset (**OpenRouter**, **DeepSeek**, **Ollama**, or **Local Relay**) or enter any OpenAI-compatible `Base URL`, `Model ID`, and `API Key` (supports `env:YOUR_ENV_VAR` so plaintext keys never touch disk).
   - Click **Test** to verify connectivity, then **Save & Apply**.
   - Under **Model Pricing**, add per-1M-token rates (`Input`, `Cache Read`, `Cache Write`, `Output`) in `USD` or `CNY` for accurate savings and daily cost estimates.

### Commands
- `/jev` or `/jev status`
- `/jev recent [n]`
- `/jev stats [1h|24h|7d|30d|all] [baseline]`
- `/jev dashboard`
- `/jev toggle <module> [on|off]` (persisted to `~/.dsh/jev/settings.json`)
- `/jev effort <auto|off>`

### Development & Tests
```sh
node --test test/*.test.mjs
```

---

<a name="中文说明"></a>
## 中文说明

**零外部依赖、纯 ESM 的 DeepSeek Harness (`dsh`) Cordis 插件套件**，为 Agent 提供低延迟、全链路 fail-open 的决策增益能力：

- **思考档位智能路由 (`jev-auto-effort`)**：在模型选择器中原生注入 `Auto（智能）` 档位，按 6 维复杂度矩阵动态选择 `minimal → max`（对“继续/好的/ok”自动 0ms 复用上轮档位）。
- **工具输出裁剪 (`jev-spotlight`)**：在长命令/检索输出进入上下文前智能裁剪噪音片段，显著节省 Token。
- **稳定性与质量护栏**：`jev-turn-gate`（轮末验收门禁）、`jev-retry-guard`（永久错拦截与无效重试否决）、`jev-resume-guard`（断线/异常续跑提示）、`jev-compaction-guard`（上下文压缩关键事实保真）、`jev-pre-guard`（可选执行前高危/低效命令护栏）。
- **效率增强**：`jev-parallel-guide`（并行拆解提示）、`jev-semantic-find`（双阶段语义找文件 + 离线回退）、`jev-title-drift`（会话标题漂移检测）。
- **双语增益看板与可视化设置 (`jev-dashboard`)**：
  - 同时提供 DSH 原生内嵌「JEV 看板」标签页与独立网页 `/jev-suite`。
  - 支持 **中文 / English 一键切换** 与 **CNY (¥) / USD ($) 币种换算**。
  - 内置 **可视化设置面板**（原子持久化至 `~/.dsh/jev/settings.json`）：
    - **自由添加 JEV 判题模型**：支持任意 **OpenAI 兼容接口**（DeepSeek、OpenRouter、硅基流动、Ollama 等）以及 **SystemOne Relay**，支持主备链自动降级、API Key 使用 `env:变量名` 引用，以及**一键测通**。
    - **自由配置计费单价**：支持按 `CNY` 或 `USD` 录入任意模型的 `Input / Cache Read / Cache Write / Output` 每 1M tokens 单价与汇率，保存后立即生效。

### 快速上手

1. 将插件放入 DSH 插件目录（如 `~/.dsh/local-plugins/dsh-jev-suite`）并完全重启 DSH。
2. 在 DSH 内打开 **JEV 看板**（或浏览器访问 `/jev-suite`），点击右上角 **设置 / Settings**。
3. 在「JEV 判题模型」中点击快捷预设（OpenRouter / DeepSeek / Ollama / 本地 Relay）或填入你自己的接口，点击 **测试** 确认连通后点击 **保存并生效** 即可。

### License
MIT
