export const EFFORT_COLORS = {
  minimal: '#38bdf8',
  low: '#34d399',
  medium: '#60a5fa',
  high: '#a78bfa',
  xhigh: '#f59e0b',
  max: '#f43f5e',
};

const CSS = `
:root {
  color-scheme: dark;
  --bg: #0b0f19;
  --bg-grad-a: rgba(56, 189, 248, 0.08);
  --bg-grad-b: rgba(167, 139, 250, 0.08);
  --card: rgba(20, 27, 43, 0.86);
  --card-solid: #141b2b;
  --card-hover: rgba(29, 39, 60, 0.92);
  --border: rgba(148, 163, 184, 0.14);
  --border-strong: rgba(148, 163, 184, 0.26);
  --text: #e2e8f0;
  --text-strong: #f8fafc;
  --muted: #94a3b8;
  --muted-2: #64748b;
  --accent: #38bdf8;
  --green: #34d399;
  --amber: #fbbf24;
  --red: #fb7185;
  --violet: #a78bfa;
  --track: rgba(148, 163, 184, 0.12);
  --chip: rgba(148, 163, 184, 0.1);
  --shadow: 0 12px 32px rgba(2, 6, 23, 0.35);
}
html[data-theme="light"] {
  color-scheme: light;
  --bg: #f4f7fb;
  --bg-grad-a: rgba(14, 165, 233, 0.08);
  --bg-grad-b: rgba(139, 92, 246, 0.07);
  --card: rgba(255, 255, 255, 0.92);
  --card-solid: #ffffff;
  --card-hover: #f8fafc;
  --border: rgba(15, 23, 42, 0.09);
  --border-strong: rgba(15, 23, 42, 0.18);
  --text: #1e293b;
  --text-strong: #0f172a;
  --muted: #64748b;
  --muted-2: #94a3b8;
  --accent: #0284c7;
  --green: #059669;
  --amber: #d97706;
  --red: #e11d48;
  --violet: #7c3aed;
  --track: rgba(15, 23, 42, 0.07);
  --chip: rgba(15, 23, 42, 0.06);
  --shadow: 0 8px 24px rgba(15, 23, 42, 0.06);
}
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: var(--bg); color: var(--text); font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", sans-serif; font-size: 13px; line-height: 1.5; }
body { min-height: 100vh; background-image: radial-gradient(circle at 15% 0%, var(--bg-grad-a), transparent 45%), radial-gradient(circle at 85% 0%, var(--bg-grad-b), transparent 45%); background-attachment: fixed; }
a { color: var(--accent); text-decoration: none; }
button, select { font: inherit; color: inherit; }
.page { max-width: 1480px; margin: 0 auto; padding: 24px 28px 48px; }
.topbar { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 16px; margin-bottom: 20px; }
.brand { display: flex; align-items: center; gap: 12px; }
.brand-logo { width: 40px; height: 40px; border-radius: 12px; background: linear-gradient(135deg, #38bdf8, #818cf8 55%, #a78bfa); display: flex; align-items: center; justify-content: center; font-weight: 800; color: #06121f; font-size: 15px; letter-spacing: -0.5px; box-shadow: 0 6px 20px rgba(56, 189, 248, 0.3); }
.brand h1 { margin: 0; font-size: 20px; font-weight: 700; color: var(--text-strong); letter-spacing: -0.2px; }
.brand p { margin: 2px 0 0; font-size: 12px; color: var(--muted); }
.status-row { display: flex; flex-wrap: wrap; align-items: center; gap: 10px; }
.pill { display: inline-flex; align-items: center; gap: 6px; padding: 4px 10px; border-radius: 999px; font-size: 11.5px; background: var(--chip); border: 1px solid var(--border); color: var(--muted); white-space: nowrap; }
.dot { width: 7px; height: 7px; border-radius: 50%; background: var(--muted-2); flex-shrink: 0; }
.dot.ok { background: var(--green); box-shadow: 0 0 8px rgba(52, 211, 153, 0.6); }
.dot.warn { background: var(--amber); box-shadow: 0 0 8px rgba(251, 191, 36, 0.5); }
.dot.err { background: var(--red); box-shadow: 0 0 8px rgba(251, 113, 133, 0.5); }
.controls { display: flex; flex-wrap: wrap; align-items: center; gap: 8px; margin-bottom: 20px; padding: 12px 14px; background: var(--card); border: 1px solid var(--border); border-radius: 14px; box-shadow: var(--shadow); }
.ctrl-group { display: inline-flex; align-items: center; gap: 6px; margin-right: 8px; }
.ctrl-label { font-size: 12px; color: var(--muted); margin-right: 2px; }
.seg { display: inline-flex; background: var(--track); border-radius: 9px; padding: 2px; gap: 2px; }
.seg button { border: 0; background: transparent; padding: 4px 10px; border-radius: 7px; cursor: pointer; font-size: 12px; color: var(--muted); transition: background 0.15s, color 0.15s; }
.seg button:hover { color: var(--text); }
.seg button.active { background: var(--card-solid); color: var(--text-strong); font-weight: 600; box-shadow: 0 1px 4px rgba(0,0,0,0.18); }
.btn { border: 1px solid var(--border-strong); background: var(--chip); padding: 5px 11px; border-radius: 8px; cursor: pointer; font-size: 12px; color: var(--text); transition: background 0.15s, border-color 0.15s; }
.btn:hover { background: var(--track); border-color: var(--accent); }
.btn.primary { background: rgba(56, 189, 248, 0.15); border-color: rgba(56, 189, 248, 0.45); color: var(--accent); }
select.select { background: var(--track); border: 1px solid var(--border); border-radius: 8px; padding: 4px 8px; font-size: 12px; outline: none; cursor: pointer; }
select.select option { background: var(--card-solid); color: var(--text); }
.spacer { flex: 1; }
.banner { display: none; margin-bottom: 16px; padding: 10px 14px; border-radius: 10px; background: rgba(251, 113, 133, 0.12); border: 1px solid rgba(251, 113, 133, 0.35); color: var(--red); font-size: 12.5px; }
.banner.show { display: block; }
.kpis { display: grid; grid-template-columns: repeat(5, minmax(0, 1fr)); gap: 12px; margin-bottom: 16px; }
.kpi { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 13px 14px; box-shadow: var(--shadow); position: relative; overflow: hidden; display: flex; flex-direction: column; min-width: 0; }
.kpi::before { content: ""; position: absolute; left: 0; top: 0; bottom: 0; width: 3px; background: var(--kpi-color, var(--accent)); opacity: 0.85; }
.kpi-label { font-size: 11.5px; color: var(--muted); display: flex; justify-content: space-between; align-items: center; gap: 4px; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-value { font-size: 23px; font-weight: 750; color: var(--text-strong); margin: 4px 0 3px; letter-spacing: -0.6px; font-variant-numeric: tabular-nums; line-height: 1.3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.kpi-sub { font-size: 11px; color: var(--muted); line-height: 1.4; margin-top: auto; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; overflow: hidden; }
.kpi-sub b { color: var(--text); font-weight: 600; }
.grid-2 { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
.grid-3 { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 16px; margin-bottom: 16px; }
.card { background: var(--card); border: 1px solid var(--border); border-radius: 16px; padding: 18px 20px; box-shadow: var(--shadow); min-width: 0; }
.card-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 12px; margin-bottom: 14px; }
.card-title { margin: 0; font-size: 15px; font-weight: 700; color: var(--text-strong); display: flex; align-items: center; gap: 8px; }
.card-desc { margin: 3px 0 0; font-size: 11.5px; color: var(--muted); }
.badge { display: inline-block; padding: 2px 7px; border-radius: 6px; font-size: 10.5px; font-weight: 600; background: var(--chip); color: var(--muted); vertical-align: middle; }
.badge.green { background: rgba(52, 211, 153, 0.14); color: var(--green); }
.badge.amber { background: rgba(251, 191, 36, 0.14); color: var(--amber); }
.badge.blue { background: rgba(56, 189, 248, 0.14); color: var(--accent); }
.badge.violet { background: rgba(167, 139, 250, 0.15); color: var(--violet); }
.badge.red { background: rgba(251, 113, 133, 0.14); color: var(--red); }
.eff-row { display: grid; grid-template-columns: 72px 1fr 128px; align-items: center; gap: 12px; padding: 7px 0; border-bottom: 1px dashed var(--border); }
.eff-row:last-child { border-bottom: 0; }
.eff-name { font-weight: 600; font-size: 12.5px; display: flex; align-items: center; gap: 7px; color: var(--text-strong); }
.eff-dot { width: 8px; height: 8px; border-radius: 3px; flex-shrink: 0; }
.bar-track { height: 22px; background: var(--track); border-radius: 6px; overflow: hidden; position: relative; }
.bar-fill { height: 100%; border-radius: 6px; transition: width 0.35s ease; min-width: 0; }
.bar-marker { position: absolute; top: 0; bottom: 0; width: 2px; background: var(--text); opacity: 0.45; }
.eff-num { text-align: right; font-variant-numeric: tabular-nums; font-size: 12px; color: var(--text); }
.eff-num b { font-size: 13px; color: var(--text-strong); }
.eff-num span { color: var(--muted); margin-left: 6px; font-size: 11.5px; }
.chips { display: flex; flex-wrap: wrap; gap: 7px; margin-top: 12px; }
.table { width: 100%; border-collapse: collapse; font-size: 12px; font-variant-numeric: tabular-nums; }
.table th { text-align: left; font-weight: 500; color: var(--muted); font-size: 11px; padding: 6px 8px; border-bottom: 1px solid var(--border-strong); white-space: nowrap; }
.table td { padding: 7px 8px; border-bottom: 1px solid var(--border); color: var(--text); }
.table tr:last-child td { border-bottom: 0; }
.table th.num, .table td.num { text-align: right; }
.mini-bar { height: 6px; border-radius: 4px; background: var(--track); overflow: hidden; min-width: 48px; }
.mini-bar > div { height: 100%; background: var(--green); border-radius: 4px; }
.hbar-row { display: flex; align-items: center; gap: 8px; margin: 7px 0; font-size: 11.5px; }
.hbar-label { width: 140px; flex-shrink: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; color: var(--text); }
.hbar-track { flex: 1; height: 8px; background: var(--track); border-radius: 4px; overflow: hidden; }
.hbar-fill { height: 100%; border-radius: 4px; background: var(--accent); }
.hbar-val { width: 90px; text-align: right; color: var(--muted); font-variant-numeric: tabular-nums; flex-shrink: 0; }
.split-title { font-size: 12px; font-weight: 600; color: var(--text); margin: 14px 0 6px; }
.muted { color: var(--muted); }
.small { font-size: 11px; }
.mono { font-family: ui-monospace, "SF Mono", Menlo, Consolas, monospace; }
.modules-grid { display: grid; grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 12px; }
.mod-card { background: var(--card); border: 1px solid var(--border); border-radius: 14px; padding: 14px 15px; box-shadow: var(--shadow); display: flex; flex-direction: column; gap: 10px; transition: border-color 0.15s, opacity 0.15s; }
.mod-card.off { opacity: 0.62; }
.mod-card:hover { border-color: var(--border-strong); }
.mod-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
.mod-name { font-weight: 700; font-size: 13.5px; color: var(--text-strong); }
.mod-id { font-size: 10.5px; color: var(--muted); font-weight: 400; margin-left: 5px; }
.switch { position: relative; width: 32px; height: 18px; border-radius: 999px; border: 1px solid var(--border-strong); background: var(--track); cursor: pointer; padding: 0; flex-shrink: 0; transition: background 0.15s; }
.switch::after { content: ""; position: absolute; top: 2px; left: 2px; width: 12px; height: 12px; border-radius: 50%; background: var(--muted); transition: transform 0.15s, background 0.15s; }
.switch.on { background: rgba(52, 211, 153, 0.28); border-color: rgba(52, 211, 153, 0.5); }
.switch.on::after { transform: translateX(14px); background: var(--green); }
.mod-stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
.mstat { background: var(--chip); border-radius: 7px; padding: 5px 7px; }
.mstat .v { font-size: 13px; font-weight: 700; color: var(--text-strong); font-variant-numeric: tabular-nums; }
.mstat .k { font-size: 10px; color: var(--muted); }
.mod-hl { font-size: 11.5px; color: var(--text); display: flex; flex-wrap: wrap; gap: 5px 10px; line-height: 1.5; }
.mod-mem { font-size: 10.5px; color: var(--muted-2); border-top: 1px dashed var(--border); padding-top: 7px; }
.feed { max-height: 380px; overflow-y: auto; padding-right: 4px; }
.feed-item { display: flex; gap: 10px; padding: 8px 4px; border-bottom: 1px solid var(--border); align-items: flex-start; }
.feed-item:last-child { border-bottom: 0; }
.feed-time { font-size: 11px; color: var(--muted); font-variant-numeric: tabular-nums; flex-shrink: 0; padding-top: 1px; }
.feed-body { min-width: 0; flex: 1; }
.feed-title { font-size: 12px; font-weight: 600; color: var(--text-strong); display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.feed-detail { font-size: 11px; color: var(--muted); word-break: break-all; margin-top: 2px; }
.footer { margin-top: 18px; padding: 14px 18px; border-radius: 12px; background: var(--card); border: 1px solid var(--border); font-size: 11.5px; color: var(--muted); line-height: 1.7; }
.svg-wrap { width: 100%; overflow-x: auto; }
.empty { padding: 26px 10px; text-align: center; color: var(--muted); font-size: 12px; }
.modal-backdrop { position: fixed; inset: 0; background: rgba(2, 6, 23, 0.68); display: none; align-items: center; justify-content: center; z-index: 999; padding: 18px; }
.modal-backdrop.open { display: flex; }
.modal { width: 100%; max-width: 860px; max-height: 90vh; overflow-y: auto; background: var(--card-solid); border: 1px solid var(--border-strong); border-radius: 16px; padding: 20px 22px; box-shadow: 0 24px 64px rgba(0, 0, 0, 0.55); }
.modal-head { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding-bottom: 12px; border-bottom: 1px solid var(--border); margin-bottom: 14px; }
.modal-head h2 { margin: 0; font-size: 16px; color: var(--text-strong); }
.set-sec { border: 1px solid var(--border); border-radius: 12px; padding: 14px; margin-bottom: 14px; background: var(--card); }
.set-sec h3 { margin: 0 0 4px; font-size: 13.5px; color: var(--text-strong); }
.set-sec p { margin: 0 0 10px; font-size: 11.5px; color: var(--muted); }
.field-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(170px, 1fr)); gap: 8px; }
.input { width: 100%; background: var(--track); border: 1px solid var(--border); border-radius: 8px; padding: 6px 9px; font-size: 12px; color: var(--text); outline: none; }
.input:focus { border-color: var(--accent); }
.judge-item { border: 1px solid var(--border); border-radius: 10px; padding: 10px; margin-bottom: 8px; display: flex; flex-direction: column; gap: 8px; }
.judge-row-top { display: flex; align-items: center; gap: 7px; flex-wrap: wrap; }
.price-row { display: grid; grid-template-columns: 2fr 74px repeat(4, 1fr) auto; gap: 6px; margin-bottom: 6px; align-items: center; }
.btn.danger { border-color: rgba(251, 113, 133, 0.45); color: var(--red); }
@media (max-width: 1200px) {
  .kpis { grid-template-columns: repeat(3, minmax(0, 1fr)); }
  .modules-grid { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .grid-3 { grid-template-columns: 1fr; }
}
@media (max-width: 820px) {
  .page { padding: 16px 14px 32px; }
  .kpis { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .grid-2 { grid-template-columns: 1fr; }
  .modules-grid { grid-template-columns: 1fr; }
  .eff-row { grid-template-columns: 62px 1fr 104px; }
}
`;

// Browser script deliberately uses no backticks or ${ sequences so it can be
// embedded verbatim inside a JS template literal.
const CLIENT_JS = `
(function () {
  var ROUTE = window.__JEV_ROUTE__ || '/jev-suite';
  var EFFORT_COLORS = window.__JEV_COLORS__ || {};
  var MODULE_LABELS_MAP = {
    zh: {
      'spotlight': '输出裁剪',
      'pre-guard': '执行前护栏',
      'turn-gate': '轮末门禁',
      'parallel-guide': '并行引导',
      'semantic-find': '语义检索',
      'title-drift': '标题漂移',
      'auto-effort': '思考档位路由',
      'retry-guard': '重试护栏',
      'resume-guard': '断线续跑',
      'compaction-guard': '压缩保真'
    },
    en: {
      'spotlight': 'Output Spotlight',
      'pre-guard': 'Pre-Exec Guard',
      'turn-gate': 'Turn Gate',
      'parallel-guide': 'Parallel Guide',
      'semantic-find': 'Semantic Find',
      'title-drift': 'Title Drift',
      'auto-effort': 'Auto Effort Router',
      'retry-guard': 'Retry Guard',
      'resume-guard': 'Resume Guard',
      'compaction-guard': 'Compaction Guard'
    }
  };
  var MODULE_ORDER = ['auto-effort', 'spotlight', 'pre-guard', 'turn-gate', 'parallel-guide', 'semantic-find', 'title-drift', 'retry-guard', 'resume-guard', 'compaction-guard'];
  var I18N = {
    zh: {
      brandTitle: 'JEV 智能增益看板',
      brandSub: 'dsh-jev-suite · 思考档位路由 & 工具输出裁剪 & 决策健康度（纯本地统计 · 零额外调用）',
      lblWin: '时间窗',
      lblScope: '档位范围',
      lblBase: '权重基线',
      w1h: '1 小时', w24h: '24 小时', w7d: '7 天', w30d: '30 天', wall: '全部',
      sAuto: '仅 auto 自动选择', sAll: '全部路由',
      btnRefresh: '立即刷新', btnSettings: '⚙ 设置',
      arOn: '自动刷新: 开', arOff: '自动刷新: 关',
      thLight: '浅色模式', thDark: '深色模式',
      secEffort: 'Auto 思考等级分布', secEffortDesc: 'auto-effort 自动选择了哪些思考等级、各自次数与占比',
      secSpot: '工具输出裁剪节省（Spotlight）', secSpotDesc: '工具长输出经决策裁剪前后的 Token 与字符对比',
      secTrend: '时间趋势 · Token 节省与裁判调用', secTrendDesc: '绿色柱：每桶节省 Token（左轴）；蓝色线：非缓存裁判调用次数（右轴）',
      secMods: '模块状态与专属增益', secModsDesc: '开关即时生效并持久化至 settings.json；历史指标来自审计日志',
      secJudge: '裁判后端与路由健康', secJudgeDesc: '多后端主备链路表现与冷却状态',
      secRecent: '最近动作流', secRecentDesc: '时间窗口内最近 30 条路由、裁剪、搜索与门禁动作',
      kpiMoney: '工具裁剪节省 ≈', kpiTok: '工具裁剪节省 Token',
      kpiAuto: 'Auto 档位决策', kpiWeight: '思考权重变化', kpiJudge: '裁判模型调用', kpiLat: '裁判延迟 P50 / P95',
      judgeOk: '判题后端正常', judgeErr: '判题后端异常', backupLbl: '备援', updatedAt: '更新于',
      setTitle: 'JEV 套件设置（模型 · 计费 · 语言）',
      setGen: '通用设置', setGenDesc: '保存到 ~/.dsh/jev/settings.json，重启后持久生效。',
      setLang: '界面语言', setCurr: '展示货币', setFx: '汇率 (1 USD = ? CNY)',
      setJudges: 'JEV 判题模型（主备链）', setJudgesDesc: '支持任意 OpenAI 兼容接口（DeepSeek / OpenRouter / 硅基流动 / Ollama）或 SystemOne Relay，按顺序自动降级。',
      setPrice: '自定义模型计费（每 1M tokens）', setPriceDesc: '添加或覆盖你所用模型的单价，支持按 CNY 或 USD 录入，保存后立即重算节省金额与今日花费。',
      btnSave: '保存并生效', btnClose: '关闭', btnTest: '测试', btnDel: '删除', btnAddPrice: '+ 添加单价',
      savedOk: '设置已保存并立即生效', saveErr: '保存失败：'
    },
    en: {
      brandTitle: 'JEV Intelligence Dashboard',
      brandSub: 'dsh-jev-suite · Dynamic Effort Router, Output Spotlight & Judge Health (100% Local Stats)',
      lblWin: 'Window',
      lblScope: 'Scope',
      lblBase: 'Baseline',
      w1h: '1h', w24h: '24h', w7d: '7d', w30d: '30d', wall: 'All',
      sAuto: 'Auto Only', sAll: 'All Routes',
      btnRefresh: 'Refresh', btnSettings: '⚙ Settings',
      arOn: 'Auto: ON', arOff: 'Auto: OFF',
      thLight: 'Light Mode', thDark: 'Dark Mode',
      secEffort: 'Auto Reasoning Effort Distribution', secEffortDesc: 'How auto-effort distributed thinking levels across decisions',
      secSpot: 'Tool Output Trimming (Spotlight)', secSpotDesc: 'Estimated token & character savings on long tool outputs',
      secTrend: 'Timeline · Token Savings & Judge Calls', secTrendDesc: 'Green bars: saved tokens (left axis); Blue line: judge calls (right axis)',
      secMods: 'Modules & Runtime Controls', secModsDesc: 'Toggles take effect immediately and persist to settings.json',
      secJudge: 'Judge Backends & Routing Health', secJudgeDesc: 'Failover chain distribution, latency, and cooldown status',
      secRecent: 'Recent Activity Feed', secRecentDesc: 'Latest 30 routing, trimming, search, and guard actions',
      kpiMoney: 'Trim Savings ≈', kpiTok: 'Trimmed Tokens',
      kpiAuto: 'Auto Decisions', kpiWeight: 'Thinking Weight Δ', kpiJudge: 'Judge Calls', kpiLat: 'Judge Latency P50 / P95',
      judgeOk: 'Judge Healthy', judgeErr: 'Judge Offline', backupLbl: 'Fallback', updatedAt: 'Updated',
      setTitle: 'JEV Suite Settings (Models · Pricing · Language)',
      setGen: 'General', setGenDesc: 'Persisted to ~/.dsh/jev/settings.json across restarts.',
      setLang: 'Language', setCurr: 'Display Currency', setFx: 'FX Rate (1 USD = ? CNY)',
      setJudges: 'JEV Judge Models (Failover Chain)', setJudgesDesc: 'Use any OpenAI-compatible API (DeepSeek, OpenRouter, Ollama, etc.) or SystemOne Relay. Tried in order with automatic failover.',
      setPrice: 'Custom Model Pricing (per 1M tokens)', setPriceDesc: 'Add or override token prices in CNY or USD. Applied immediately to savings and today usage.',
      btnSave: 'Save & Apply', btnClose: 'Close', btnTest: 'Test', btnDel: 'Delete', btnAddPrice: '+ Add Price',
      savedOk: 'Settings saved and applied', saveErr: 'Save failed: '
    }
  };
  var REASON_LABELS = {
    'score': '6-axis score',
    'fallback-middle': 'middle fallback',
    'single-level': 'single level',
    'keyword:ultrathink': 'keyword: ultrathink',
    'keyword:chillax': 'keyword: chillax',
    'trivial-ack': 'trivial ack reuse'
  };
  var SKIP_LABELS = {
    'lines-below-threshold': 'lines < threshold',
    'chars-below-threshold': 'chars < threshold',
    'protected-tool': 'protected tool',
    'not-enough-savings': 'low savings',
    'judge-skip': 'judge kept',
    'too-small': 'too small',
    'already-trimmed': 'already trimmed',
    'disabled': 'disabled',
    'cooldown': 'cooldown',
    'unknown': 'other'
  };

  var state = {
    window: '24h',
    baseline: 'high',
    effortScope: 'auto',
    autoRefresh: true,
    timer: null,
    loading: false,
    lastSnap: null,
    theme: 'dark',
    lang: 'zh',
    currency: 'CNY',
    usdToCny: 7.2,
    settingsDraft: null,
    builtinPricing: {}
  };
  try {
    var savedTheme = localStorage.getItem('jev-suite-theme');
    if (savedTheme === 'light' || savedTheme === 'dark') state.theme = savedTheme;
    var savedLang = localStorage.getItem('jev-suite-lang');
    if (savedLang === 'zh' || savedLang === 'en') state.lang = savedLang;
  } catch (e) {}

  function tr(k) { return (I18N[state.lang] || I18N.zh)[k] || k; }
  function modLabel(m) { return ((MODULE_LABELS_MAP[state.lang] || MODULE_LABELS_MAP.zh)[m]) || m; }

  function applyStaticI18n() {
    document.documentElement.lang = state.lang === 'en' ? 'en' : 'zh-CN';
    var nodes = document.querySelectorAll('[data-i18n]');
    for (var i = 0; i < nodes.length; i++) {
      var key = nodes[i].getAttribute('data-i18n');
      if (key) nodes[i].textContent = tr(key);
    }
    var langBtn = document.getElementById('langBtn');
    if (langBtn) langBtn.textContent = state.lang === 'en' ? '中文' : 'EN';
    applyTheme();
    syncSegUI();
  }

  function applyTheme() {
    document.documentElement.setAttribute('data-theme', state.theme);
    var btn = document.getElementById('themeBtn');
    if (btn) btn.textContent = state.theme === 'dark' ? tr('thLight') : tr('thDark');
  }

  function esc(v) {
    return String(v == null ? '' : v)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }
  function fmtNum(n) {
    if (!Number.isFinite(n)) return '0';
    return Math.round(n).toLocaleString('en-US');
  }
  function fmtCompact(n) {
    if (!Number.isFinite(n)) return '0';
    if (Math.abs(n) >= 1e6) return (n / 1e6).toFixed(2) + 'M';
    if (Math.abs(n) >= 1e4) return (n / 1e3).toFixed(1) + 'K';
    return Math.round(n).toLocaleString('en-US');
  }
  function pct(x, digits) {
    if (!Number.isFinite(x)) return '0%';
    var d = digits == null ? 1 : digits;
    return (x * 100).toFixed(d) + '%';
  }
  function fmtCny(v) {
    if (v == null || !Number.isFinite(v)) return '—';
    var isUsd = state.currency === 'USD';
    var fx = state.usdToCny > 0 ? state.usdToCny : 7.2;
    var val = isUsd ? (v / fx) : v;
    var sym = isUsd ? '$' : '¥';
    if (val === 0) return sym + '0';
    if (val < 0.01) return sym + val.toFixed(6);
    if (val < 1) return sym + val.toFixed(4);
    return sym + val.toFixed(2);
  }
  function timeHM(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d.getTime())) return String(iso);
    function pad(x) { return x < 10 ? '0' + x : '' + x; }
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function timeMD(ts) {
    var d = new Date(ts);
    function pad(x) { return x < 10 ? '0' + x : '' + x; }
    return pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes());
  }
  function levelBadge(lvl) {
    var c = EFFORT_COLORS[lvl] || '#94a3b8';
    return '<span class="badge" style="color:' + c + ';background:' + c + '22">' + esc(lvl) + '</span>';
  }

  function bindSeg(id, key, after) {
    var el = document.getElementById(id);
    if (!el) return;
    el.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-val]') : null;
      if (!btn) return;
      state[key] = btn.getAttribute('data-val');
      var btns = el.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) btns[i].classList.toggle('active', btns[i] === btn);
      if (after) after();
      load();
    });
  }

  function syncSegUI() {
    var map = { winSeg: state.window, scopeSeg: state.effortScope };
    for (var id in map) {
      if (!Object.prototype.hasOwnProperty.call(map, id)) continue;
      var el = document.getElementById(id);
      if (!el) continue;
      var btns = el.querySelectorAll('button');
      for (var i = 0; i < btns.length; i++) {
        btns[i].classList.toggle('active', btns[i].getAttribute('data-val') === map[id]);
      }
    }
    var baseSel = document.getElementById('baselineSel');
    if (baseSel) baseSel.value = state.baseline;
    var arBtn = document.getElementById('autoRefreshBtn');
    if (arBtn) {
      arBtn.textContent = state.autoRefresh ? tr('arOn') + ' (' + Math.round((window.__JEV_REFRESH_MS__ || 5000) / 1000) + 's)' : tr('arOff');
      arBtn.className = state.autoRefresh ? 'btn primary' : 'btn';
    }
  }

  function resetTimer() {
    if (state.timer) clearInterval(state.timer);
    state.timer = null;
    if (state.autoRefresh) {
      state.timer = setInterval(function () {
        if (!document.hidden && !state.loading) load(true);
      }, window.__JEV_REFRESH_MS__ || 5000);
    }
  }

  function renderStatus(snap) {
    var relay = snap.relay || {};
    var h = relay.data || {};
    var ok = relay.ok === true;
    var cd = Number(h.gemini_cooldown_remaining_s || 0);
    var relayDot = ok ? (cd > 0 ? 'warn' : 'ok') : 'err';
    var relayText = ok
      ? (tr('judgeOk') + ' · ' + (h.model || '?') + (cd > 0 ? ' · cooldown ' + Math.round(cd) + 's' : ''))
      : (tr('judgeErr') + ' · ' + (relay.error || 'offline'));
    var html = '';
    html += '<span class="pill"><span class="dot ' + relayDot + '"></span>' + esc(relayText) + '</span>';
    if (h.fallback_model) html += '<span class="pill">' + esc(tr('backupLbl')) + ' ' + esc(h.fallback_model) + '</span>';
    html += '<span class="pill">' + esc(tr('updatedAt')) + ' ' + esc(timeHM(snap.generatedAt).slice(6)) + '</span>';
    document.getElementById('statusRow').innerHTML = html;
  }

  function renderKpis(snap) {
    var s = snap.summary || {};
    var sp = snap.spotlight || {};
    var ef = snap.effort || {};
    var delta = Number(s.relativeThinkingDeltaPct || 0);
    var deltaText = (delta >= 0 ? '+' : '') + pct(delta, 1);
    var deltaDesc = state.lang === 'en'
      ? ('vs fixed ' + esc(s.baseline) + ': <b>' + deltaText + '</b>')
      : (delta <= 0
        ? ('比固定 ' + esc(s.baseline) + ' 权重 <b>降低 ' + pct(Math.abs(delta), 1) + '</b>')
        : ('比固定 ' + esc(s.baseline) + ' 权重 <b>增加 ' + pct(delta, 1) + '</b>'));
    var topLvl = s.topEffortLevel || '—';
    var html = '';
    var moneyKnown = (s.pricedTokens || 0) > 0 && sp.savedCny != null;
    var moneyValue = moneyKnown ? '≈ ' + fmtCny(sp.savedCny) : '~' + fmtCompact(sp.savedTokensEst || 0) + ' tok';
    html += kpi('#34d399', moneyKnown ? (tr('kpiMoney') + ' ' + state.currency) : tr('kpiTok'), moneyValue,
      moneyKnown
        ? fmtNum(s.spotlightApplied) + 'x · ~' + fmtCompact(s.savedTokensEst) + ' tok · ' + pct(s.tokenSavingsRate)
        : (state.lang === 'en' ? 'Unpriced models · tokens only' : '暂无可定价模型 · 仅统计 Token'),
      '');
    html += kpi('#60a5fa', tr('kpiAuto'), fmtNum(ef.total != null ? ef.total : s.autoRoutedTotal),
      (state.lang === 'en' ? 'Calls ' : '调用 ') + '<b>' + fmtNum(ef.callTotal || 0) + '</b> · Top <b>' + esc(topLvl) + '</b> (' + pct(s.topEffortShare) + ')', '');
    html += kpi('#a78bfa', tr('kpiWeight'), deltaText, deltaDesc, '');
    html += kpi('#f59e0b', tr('kpiJudge'), fmtNum(s.judgeCalls),
      (state.lang === 'en' ? 'Cache ' : '缓存 ') + '<b>' + pct(s.cacheHitRate) + '</b> · ' + (state.lang === 'en' ? 'Fallback ' : '备援 ') + pct(s.fallbackRate), '');
    html += kpi('#38bdf8', tr('kpiLat'), fmtNum(s.p50LatencyMs) + '<span style="font-size:14px;color:var(--muted)"> / ' + fmtNum(s.p95LatencyMs) + 'ms</span>',
      (state.lang === 'en' ? 'Error rate ' : '错误率 ') + '<b>' + pct(s.errorRate) + '</b>', '');
    document.getElementById('kpis').innerHTML = html;
  }

  function kpi(color, label, value, sub, title) {
    return '<div class="kpi" style="--kpi-color:' + color + '" title="' + esc(title) + '">' +
      '<div class="kpi-label">' + esc(label) + '</div>' +
      '<div class="kpi-value">' + value + '</div>' +
      '<div class="kpi-sub">' + sub + '</div></div>';
  }

  function renderEffort(snap) {
    var ef = snap.effort || {};
    var levels = ef.levels || [];
    var maxCount = 1;
    for (var i = 0; i < levels.length; i++) maxCount = Math.max(maxCount, levels[i].count);
    var html = '';
    for (var j = 0; j < levels.length; j++) {
      var l = levels[j];
      var w = (l.count / maxCount) * 100;
      var c = EFFORT_COLORS[l.level] || '#94a3b8';
      html += '<div class="eff-row">' +
        '<div class="eff-name"><span class="eff-dot" style="background:' + c + '"></span>' + esc(l.level) + '</div>' +
        '<div class="bar-track"><div class="bar-fill" style="width:' + w.toFixed(1) + '%;background:linear-gradient(90deg,' + c + 'cc,' + c + ')"></div></div>' +
        '<div class="eff-num"><b>' + fmtNum(l.count) + '</b><span>' + pct(l.share, 1) + '</span></div></div>';
    }
    if (ef.total === 0) {
      html += '<div class="empty">' + (state.lang === 'en' ? 'No routing decisions in this window' : '当前时间窗口内暂无该范围的思考档位路由记录') + '</div>';
    }
    var isEn = state.lang === 'en';
    html += '<div class="chips">' +
      '<span class="pill">' + (isEn ? 'Light (minimal+low): ' : '轻档 minimal+low：') + '<b style="color:var(--green)">' + pct(ef.lightShare) + '</b></span>' +
      '<span class="pill">' + (isEn ? 'Medium: ' : '中档 medium：') + '<b style="color:var(--accent)">' + pct(ef.mediumShare) + '</b></span>' +
      '<span class="pill">' + (isEn ? 'High: ' : '高档 high：') + '<b style="color:var(--violet)">' + pct(ef.highShare || 0) + '</b></span>' +
      '<span class="pill">' + (isEn ? 'Heavy (xhigh+max): ' : '重档 xhigh+max：') + '<b style="color:var(--amber)">' + pct(ef.heavyShare) + '</b></span>' +
      '<span class="pill">' + (isEn ? 'Avg net score: ' : '平均净分 net：') + '<b>' + (ef.avgNetScore == null ? '—' : ef.avgNetScore) + '</b></span>' +
      '<span class="pill">' + (isEn ? ('Fallbacks: ' + fmtNum(ef.fallbackCount) + (ef.fallbackAttempts ? ' (' + fmtNum(ef.fallbackAttempts) + ' timeouts)' : '')) : ('回退 ' + fmtNum(ef.fallbackCount) + ' 个决策' + (ef.fallbackAttempts ? '（超时 ' + fmtNum(ef.fallbackAttempts) + ' 次）' : ''))) + '</span>' +
      '</div>';

    var reasons = (ef.reasons || []).slice(0, 5);
    if (reasons.length > 0) {
      html += '<div class="split-title">' + (isEn ? 'Routing Triggers' : '路由触发原因') + '</div>';
      for (var r = 0; r < reasons.length; r++) {
        var it = reasons[r];
        html += '<div class="hbar-row"><div class="hbar-label">' + esc(REASON_LABELS[it.reason] || it.reason) + '</div>' +
          '<div class="hbar-track"><div class="hbar-fill" style="width:' + (it.share * 100).toFixed(1) + '%"></div></div>' +
          '<div class="hbar-val">' + it.count + ' · ' + pct(it.share, 0) + '</div></div>';
      }
    }

    var models = (ef.models || []).slice(0, 5);
    if (models.length > 0) {
      html += '<div class="split-title">' + (isEn ? 'By Model <span class="muted small">(left → right: minimal → max)</span>' : '按模型分布 <span class="muted small">（左→右按 minimal→max 排列）</span>') + '</div>';
      for (var m = 0; m < models.length; m++) {
        var mo = models[m];
        var stack = '';
        var lvls = mo.levels || [];
        for (var k = 0; k < lvls.length; k++) {
          var lv = lvls[k];
          stack += '<div style="width:' + (lv.share * 100).toFixed(2) + '%;background:' + (EFFORT_COLORS[lv.level] || '#94a3b8') + ';height:100%" title="' + esc(lv.level + ': ' + lv.count + ' (' + pct(lv.share) + ')') + '"></div>';
        }
        html += '<div class="hbar-row"><div class="hbar-label mono" title="' + esc(mo.model) + '">' + esc(mo.model) + '</div>' +
          '<div style="flex:1;display:flex;height:10px;border-radius:5px;overflow:hidden;background:var(--track)">' + stack + '</div>' +
          '<div class="hbar-val">' + fmtNum(mo.total) + (isEn ? 'x' : ' 次') + '</div></div>';
      }
    }
    html += '<div class="small muted" style="margin-top:12px">' + (isEn
      ? ('Scope: ' + fmtNum(ef.autoOnlyDecisionTotal != null ? ef.autoOnlyDecisionTotal : ef.autoOnlyTotal) + ' auto decisions / ' + fmtNum(ef.autoOnlyTotal) + ' calls; non-auto: ' + fmtNum(ef.nonAutoTotal) + '. One decision = one user message.')
      : ('范围说明：from=auto 共 ' + fmtNum(ef.autoOnlyDecisionTotal != null ? ef.autoOnlyDecisionTotal : ef.autoOnlyTotal) + ' 个决策 / ' + fmtNum(ef.autoOnlyTotal) + ' 次调用，非 auto 起始 ' + fmtNum(ef.nonAutoTotal) + ' 条。决策 = 一条用户消息。')) + '</div>';
    document.getElementById('effortBody').innerHTML = html;
    document.getElementById('effortTotalBadge').innerHTML = '<span class="badge blue">' + (isEn
      ? (fmtNum(ef.total) + ' decisions' + (ef.callTotal > ef.total ? ' · ' + fmtNum(ef.callTotal) + ' calls' : ''))
      : ('共 ' + fmtNum(ef.total) + ' 个决策' + (ef.callTotal > ef.total ? ' · ' + fmtNum(ef.callTotal) + ' 次调用' : ''))) + '</span>';
  }

  function renderSpotlight(snap) {
    var sp = snap.spotlight || {};
    var isEn = state.lang === 'en';
    var oTok = sp.originalTokensEst || 0;
    var tTok = sp.trimmedTokensEst || 0;
    var sTok = sp.savedTokensEst || 0;
    var oPct = oTok > 0 ? 100 : 0;
    var tPct = oTok > 0 ? (tTok / oTok) * 100 : 0;
    var sPct = oTok > 0 ? (sTok / oTok) * 100 : 0;
    var html = '';
    html += '<div style="display:flex;flex-direction:column;gap:9px;margin-bottom:14px">' +
      funnelRow(isEn ? 'Original Output Tokens' : '原始输出 Token', fmtCompact(oTok), oPct, 'rgba(148,163,184,0.55)', isEn ? '100% raw' : '占原始 100%') +
      funnelRow(isEn ? 'Kept After Trimming' : '裁剪后保留 Token', fmtCompact(tTok), tPct, '#60a5fa', (isEn ? 'Kept ' : '占原始 ') + pct(oTok > 0 ? tTok / oTok : 0)) +
      funnelRow(isEn ? 'Saved Tokens' : '成功节省 Token', fmtCompact(sTok), sPct, '#34d399', (isEn ? 'Saved ' : '节省率 ') + pct(sp.tokenSavingsRate)) +
      '</div>';
    html += '<div class="chips" style="margin-top:0;margin-bottom:8px">' +
      '<span class="pill">' + (isEn ? 'Median savings ' : '中位单次节省率 ') + '<b>' + pct(sp.medianTokenSavingsRate) + '</b></span>' +
      '<span class="pill">' + (isEn ? 'Max single save ' : '单次最高省 ') + '<b>' + fmtNum(sp.maxSingleSavedTokens) + '</b> tok</span>' +
      '<span class="pill">' + (isEn ? 'Chars saved ' : '约省 ') + '<b>' + fmtNum(sp.savedChars) + '</b>' + (isEn ? '' : ' 字符') + '</span>' +
      '</div>';

    var tools = sp.byTool || [];
    if (tools.length > 0) {
      html += '<div class="split-title">' + (isEn ? 'By Tool' : '按工具拆分') + '</div><table class="table"><thead><tr><th>' + (isEn ? 'Tool' : '工具') + '</th><th class="num">' + (isEn ? 'Trims' : '次数') + '</th><th class="num">' + (isEn ? 'Raw tok' : '原始 tok') + '</th><th class="num">' + (isEn ? 'Saved tok' : '节省 tok') + '</th><th style="width:30%">' + (isEn ? 'Savings' : '节省率') + '</th></tr></thead><tbody>';
      for (var i = 0; i < tools.length; i++) {
        var t = tools[i];
        html += '<tr><td class="mono">' + esc(t.toolName) + '</td><td class="num">' + t.count + '</td><td class="num">' + fmtCompact(t.originalTokensEst) + '</td><td class="num" style="color:var(--green);font-weight:600">' + fmtCompact(t.savedTokensEst) + '</td>' +
          '<td><div style="display:flex;align-items:center;gap:8px"><div class="mini-bar" style="flex:1"><div style="width:' + (t.tokenSavingsRate * 100).toFixed(1) + '%"></div></div><span class="small">' + pct(t.tokenSavingsRate, 0) + '</span></div></td></tr>';
      }
      html += '</tbody></table>';
    }

    var skips = sp.skipReasons || [];
    if (skips.length > 0) {
      html += '<div class="split-title">' + (isEn ? ('Skip Reasons (' + fmtNum(sp.skippedLoggedCount) + ' logged)') : ('跳过原因（已记录跳过 ' + fmtNum(sp.skippedLoggedCount) + ' 次）')) + '</div><div class="chips" style="margin-top:4px">';
      for (var j = 0; j < skips.slice(0, 8).length; j++) {
        var sk = skips[j];
        html += '<span class="pill">' + esc(SKIP_LABELS[sk.reason] || sk.reason) + ' · <b>' + sk.count + '</b></span>';
      }
      html += '</div>';
    }

    var cal = sp.calibration || {};
    html += '<div class="small muted" style="margin-top:12px">' + (isEn
      ? ('Precision: <b style="color:var(--green)">' + (sp.exactCount || 0) + '</b> exact · <b style="color:var(--accent)">' + (sp.inferredCount || 0) + '</b> inferred · <b style="color:var(--amber)">' + (sp.estimatedCount || 0) + '</b> estimated (' + (cal.charsPerLine || 56) + ' chars/line, ' + (cal.tokenPerChar || 0.26) + ' tok/char).')
      : ('数据精度：精确记录 <b style="color:var(--green)">' + (sp.exactCount || 0) + '</b> 条 · 配对推算 <b style="color:var(--accent)">' + (sp.inferredCount || 0) + '</b> 条 · 历史行数估算 <b style="color:var(--amber)">' + (sp.estimatedCount || 0) + '</b> 条（' + (cal.charsPerLine || 56) + ' 字符/行，' + (cal.tokenPerChar || 0.26) + ' token/字符）。')) + '</div>';
    document.getElementById('spotBody').innerHTML = html;
    document.getElementById('spotBadge').innerHTML = sp.hasEstimates
      ? '<span class="badge amber">' + (isEn ? 'Estimated' : '含估算') + '</span>'
      : '<span class="badge green">' + (isEn ? 'Exact' : '精确统计') + '</span>';
  }

  function funnelRow(label, val, widthPct, color, rightText) {
    return '<div>' +
      '<div style="display:flex;justify-content:space-between;font-size:12px;margin-bottom:4px"><span class="muted">' + esc(label) + '</span><b style="color:var(--text-strong)">' + esc(val) + '</b></div>' +
      '<div style="display:flex;align-items:center;gap:10px"><div class="bar-track" style="flex:1;height:12px"><div class="bar-fill" style="width:' + Math.max(0, Math.min(100, widthPct)).toFixed(2) + '%;background:' + color + '"></div></div><span class="small muted" style="width:88px;text-align:right">' + esc(rightText) + '</span></div>' +
      '</div>';
  }

  function renderTrends(snap) {
    var tr = snap.trends || {};
    var buckets = tr.buckets || [];
    var W = 1200, H = 230, padL = 56, padR = 52, padT = 22, padB = 36;
    var iw = W - padL - padR, ih = H - padT - padB;
    var maxSaved = 1, maxCalls = 1, sumSaved = 0, sumCalls = 0;
    for (var i = 0; i < buckets.length; i++) {
      maxSaved = Math.max(maxSaved, buckets[i].savedTokensEst || 0);
      maxCalls = Math.max(maxCalls, buckets[i].judgeCalls || 0);
      sumSaved += buckets[i].savedTokensEst || 0;
      sumCalls += buckets[i].judgeCalls || 0;
    }
    var isEn = state.lang === 'en';
    document.getElementById('trendSummary').innerHTML =
      '<span class="pill">' + (isEn ? 'Saved ~' : '区间节省 ~') + '<b style="color:var(--green)">' + fmtNum(sumSaved) + '</b> tok</span>' +
      '<span class="pill">' + (isEn ? 'Judge calls ' : '裁判调用 ') + '<b>' + fmtNum(sumCalls) + '</b>' + (isEn ? '' : ' 次') + '</span>' +
      '<span class="pill">' + (isEn ? 'Bucket ' : '粒度 ') + (tr.bucketMs >= 3600000 ? (tr.bucketMs / 3600000) + (isEn ? 'h' : ' 小时') : (tr.bucketMs / 60000) + (isEn ? 'm' : ' 分钟')) + '</span>';
    if (buckets.length === 0) {
      document.getElementById('trendSvg').innerHTML = '<div class="empty">' + (isEn ? 'No trend data in this window' : '暂无趋势数据') + '</div>';
      return;
    }
    var bw = iw / buckets.length;
    var out = '<svg viewBox="0 0 ' + W + ' ' + H + '" style="width:100%;min-width:640px;height:auto;display:block" role="img" aria-label="时间与增益趋势图">';
    for (var g = 0; g <= 4; g++) {
      var y = padT + ih - (ih * g / 4);
      out += '<line x1="' + padL + '" y1="' + y + '" x2="' + (W - padR) + '" y2="' + y + '" stroke="currentColor" stroke-opacity="0.09" stroke-width="1"/>';
      out += '<text x="' + (padL - 8) + '" y="' + (y + 4) + '" text-anchor="end" fill="#94a3b8" font-size="10">' + fmtCompact(maxSaved * g / 4) + '</text>';
      out += '<text x="' + (W - padR + 8) + '" y="' + (y + 4) + '" text-anchor="start" fill="#60a5fa" font-size="10">' + fmtCompact(maxCalls * g / 4) + '</text>';
    }
    var pts = [];
    for (var j = 0; j < buckets.length; j++) {
      var b = buckets[j];
      var bh = maxSaved > 0 ? (b.savedTokensEst / maxSaved) * ih : 0;
      var x = padL + j * bw + Math.max(1, bw * 0.12);
      var w = Math.max(2, bw * 0.76);
      var yb = padT + ih - bh;
      out += '<rect x="' + x.toFixed(1) + '" y="' + yb.toFixed(1) + '" width="' + w.toFixed(1) + '" height="' + Math.max(b.savedTokensEst > 0 ? 2 : 0, bh).toFixed(1) + '" rx="3" fill="#34d399" fill-opacity="0.75"><title>' + timeMD(b.ts) + ' | Saved ~' + fmtNum(b.savedTokensEst) + ' tok (' + b.trims + ' trims) | Judge ' + b.judgeCalls + '</title></rect>';
      var cx = padL + j * bw + bw / 2;
      var cy = padT + ih - (maxCalls > 0 ? (b.judgeCalls / maxCalls) * ih : 0);
      pts.push(cx.toFixed(1) + ',' + cy.toFixed(1));
    }
    out += '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#60a5fa" stroke-width="2" stroke-linejoin="round"/>';
    for (var k = 0; k < buckets.length; k += Math.max(1, Math.ceil(buckets.length / 8))) {
      var tx = padL + k * bw + bw / 2;
      out += '<text x="' + tx.toFixed(1) + '" y="' + (H - 12) + '" text-anchor="middle" fill="#94a3b8" font-size="10">' + timeMD(buckets[k].ts) + '</text>';
    }
    out += '</svg>';
    document.getElementById('trendSvg').innerHTML = out;
  }

  function highlightHtml(mod, h) {
    if (!h) return '';
    var parts = [];
    function add(label, val) { parts.push('<span>' + esc(label) + ' <b>' + val + '</b></span>'); }
    if (mod === 'pre-guard') {
      add('审查', h.reviewChecks || 0);
      add('安全放行率', pct(h.safeAllowRate || 0, 0));
      add('风险询问/拦截', h.riskAskOrBlock || 0);
      add('反模式拦截', (h.destructiveFlagged || 0) + (h.wastefulDenied || 0));
      if (h.derived) parts.push('<span class="muted">（按阈值推算）</span>');
    } else if (mod === 'turn-gate') {
      add('检查', h.checks || 0);
      add('纠偏', h.steers || 0);
      add('纠偏率', pct(h.steerRate || 0, 0));
      if (h.topRules && h.topRules.length) {
        add('常见规则', h.topRules.slice(0, 2).map(function (r) { return r.rule; }).join(', '));
      }
    } else if (mod === 'parallel-guide') {
      add('评估', h.evaluations || 0);
      add('并行建议', h.hints || 0);
      add('建议率', pct(h.hintRate || 0, 0));
    } else if (mod === 'semantic-find') {
      add('搜索', h.searches || 0);
      add('平均扫描→返回', (h.avgScanned || 0) + '→' + (h.avgReturned || 0));
      add('文件过滤率', pct(h.fileFilterRate || 0, 0));
    } else if (mod === 'title-drift') {
      add('检查', h.checks || 0);
      add('保持率', pct(h.keepRate || 0, 0));
      add('初始/改名', (h.initialTitles || 0) + '/' + (h.renames || 0));
    }
    return parts.join('');
  }

  function renderModules(snap) {
    var mods = snap.modules || {};
    var order = MODULE_ORDER.slice();
    for (var k in mods) {
      if (Object.prototype.hasOwnProperty.call(mods, k) && order.indexOf(k) < 0) order.push(k);
    }
    var html = '';
    for (var i = 0; i < order.length; i++) {
      var m = order[i];
      var d = mods[m] || {};
      var on = d.enabled !== false;
      html += '<div class="mod-card' + (on ? '' : ' off') + '" data-mod="' + esc(m) + '">' +
        '<div class="mod-head"><div class="mod-name">' + esc(modLabel(m)) + '<span class="mod-id mono">' + esc(m) + '</span></div>' +
        '<button class="switch' + (on ? ' on' : '') + '" data-toggle="' + esc(m) + '" title="Toggle ' + esc(m) + '" aria-label="Toggle ' + esc(m) + '"></button></div>' +
        '<div class="mod-stats">' +
          statCell(fmtNum(d.judgeCalls || 0), state.lang === 'en' ? 'Judge Calls' : '裁判调用') +
          statCell(fmtNum(d.actions || 0), state.lang === 'en' ? 'Actions' : '动作记录') +
          statCell(fmtNum(d.cacheHits || 0), state.lang === 'en' ? 'Cache Hits' : '缓存命中') +
          statCell(pct(d.errors && d.judgeCalls ? d.errors / d.judgeCalls : 0, 0), state.lang === 'en' ? 'Error Rate' : '错误率') +
          statCell((d.p50LatencyMs || 0) + 'ms', 'P50') +
          statCell((d.p95LatencyMs || 0) + 'ms', 'P95') +
        '</div>';
      var hl = highlightHtml(m, d.highlights);
      if (hl) html += '<div class="mod-hl">' + hl + '</div>';
      var mem = d.memory;
      if (mem) {
        html += '<div class="mod-mem">' + (state.lang === 'en'
          ? ('In-process live counters: calls ' + (mem.calls || 0) + ' · actions ' + (mem.actions || 0) + ' · fallbacks ' + (mem.fallbacks || 0) + ' · errors ' + (mem.errors || 0))
          : ('本进程实时计数（重启清零）：调用 ' + (mem.calls || 0) + ' · 动作 ' + (mem.actions || 0) + ' · 降级 ' + (mem.fallbacks || 0) + ' · 错误 ' + (mem.errors || 0))) + '</div>';
      }
      html += '</div>';
    }
    document.getElementById('modulesGrid').innerHTML = html;
  }

  function statCell(v, k) {
    return '<div class="mstat"><div class="v">' + esc(v) + '</div><div class="k">' + esc(k) + '</div></div>';
  }

  function renderJudgeAndRelay(snap) {
    var j = snap.judge || {};
    var r = snap.relay || {};
    var isEn = state.lang === 'en';
    var html = '<div class="small muted" style="margin-bottom:8px">' + (isEn ? 'Actual backend distribution (non-cached requests):' : '实际后端分布（非缓存请求，按 backend 记录）：') + '</div>';
    var bs = j.backends || [];
    if (bs.length === 0) html += '<div class="muted small">' + (isEn ? 'No backend records in this window' : '暂无后端分布记录') + '</div>';
    for (var i = 0; i < bs.length; i++) {
      var b = bs[i];
      html += '<div class="hbar-row"><div class="hbar-label mono">' + esc(b.backend) + '</div>' +
        '<div class="hbar-track"><div class="hbar-fill" style="width:' + (b.share * 100).toFixed(1) + '%;background:#a78bfa"></div></div>' +
        '<div class="hbar-val">' + b.count + ' · ' + pct(b.share, 0) + '</div></div>';
    }
    html += '<div class="chips">' +
      '<span class="pill">' + (isEn ? 'Avg latency ' : '平均延迟 ') + '<b>' + (j.avgLatencyMs || 0) + 'ms</b></span>' +
      '<span class="pill">' + (isEn ? 'Max latency ' : '最大延迟 ') + '<b>' + (j.maxLatencyMs || 0) + 'ms</b></span>' +
      '<span class="pill">' + (isEn ? 'Fallbacks ' : '降级调用 ') + '<b>' + (j.fallbacks || 0) + '</b> (' + pct(j.fallbackRate || 0) + ')</span>' +
      '<span class="pill">' + (isEn ? 'Errors ' : '错误 ') + '<b>' + (j.errors || 0) + '</b> (' + pct(j.errorRate || 0) + ')</span>' +
      '</div>';
    var d = r.data || {};
    var judges = (snap.settings && snap.settings.judges) || d.judges || [];
    var modeLabel = d.mode === 'direct' ? 'Direct OpenAI-Compatible' : (d.mode || 'SystemOne Relay');
    html += '<div class="split-title">' + (state.lang === 'en' ? 'Active Judge Chain' : '当前判题后端链') + ' (' + esc(modeLabel) + ')</div>' +
      '<div class="small muted" style="line-height:1.8">' + (state.lang === 'en' ? 'Status: ' : '状态：') + '<b style="color:' + (r.ok ? 'var(--green)' : 'var(--red)') + '">' + (r.ok ? (state.lang === 'en' ? 'Online' : '在线') : (state.lang === 'en' ? 'Offline' : '离线')) + '</b> · Primary <span class="mono">' + esc(d.model || '?') + '</span>' +
      (d.fallback_model ? ' · Fallback <span class="mono">' + esc(d.fallback_model) + '</span>' : '') +
      '<br>Configured judges: ' + esc(String(judges.length)) + ' · Cooldown: <b>' + (d.gemini_cooldown_remaining_s || 0) + 's</b></div>';
    document.getElementById('judgeBody').innerHTML = html;
  }

  function renderRecent(snap) {
    var list = snap.recent || [];
    if (list.length === 0) {
      document.getElementById('recentBody').innerHTML = '<div class="empty">' + (state.lang === 'en' ? 'No recent actions in this window' : '当前窗口内暂无动作记录') + '</div>';
      return;
    }
    var html = '';
    for (var i = 0; i < list.length; i++) {
      var it = list[i];
      html += '<div class="feed-item">' +
        '<div class="feed-time mono">' + esc(timeHM(it.ts).slice(6, 11)) + '</div>' +
        '<div class="feed-body"><div class="feed-title"><span class="badge blue">' + esc(modLabel(it.module)) + '</span>' + esc(it.title) + '</div>' +
        (it.detail ? '<div class="feed-detail">' + esc(it.detail) + '</div>' : '') +
        '</div></div>';
    }
    document.getElementById('recentBody').innerHTML = html;
  }

  function renderFooter(snap) {
    var a = snap.audit || {};
    var isEn = state.lang === 'en';
    var sizeMB = ((a.sizeBytes || 0) / (1024 * 1024)).toFixed(2);
    document.getElementById('footer').innerHTML = isEn
      ? ('<div><b>Audit log:</b> <span class="mono">' + esc(a.path || '—') + '</span> · ' + sizeMB + ' MB · loaded ' + fmtNum(a.loadedRecords) + ' · in window ' + fmtNum(a.inWindowRecords) + '</div>' +
        '<div><b>Methodology:</b> 100% local stats read from your audit log with zero extra model calls. Token counts are heuristic estimates; prices use your configured model rates or built-in defaults.</div>')
      : ('<div><b>审计日志：</b><span class="mono">' + esc(a.path || '—') + '</span> · 文件 ' + sizeMB + ' MB · 内存已加载 ' + fmtNum(a.loadedRecords) + ' 条 · 窗口内 ' + fmtNum(a.inWindowRecords) + ' 条</div>' +
        '<div><b>统计口径：</b>本看板只读取本地审计日志与内存状态，<b>自身不发起任何模型调用、零额外费用</b>。Token 数为本地启发式估算，金额按模型单价折算，仅供量级参考。</div>');
  }

  function renderAll(snap) {
    state.lastSnap = snap;
    if (snap && snap.settings) {
      if (snap.settings.language === 'zh' || snap.settings.language === 'en') state.lang = snap.settings.language;
      if (snap.settings.currency === 'CNY' || snap.settings.currency === 'USD') state.currency = snap.settings.currency;
      if (Number.isFinite(snap.settings.usdToCny) && snap.settings.usdToCny > 0) state.usdToCny = snap.settings.usdToCny;
    }
    applyStaticI18n();
    renderStatus(snap);
    renderKpis(snap);
    renderEffort(snap);
    renderSpotlight(snap);
    renderTrends(snap);
    renderModules(snap);
    renderJudgeAndRelay(snap);
    renderRecent(snap);
    renderFooter(snap);
  }

  function renderSettingsModal() {
    var d = state.settingsDraft;
    var body = document.getElementById('settingsBody');
    if (!d || !body) return;
    var h = '';
    h += '<div class="set-sec"><h3>' + esc(tr('setGen')) + '</h3><p>' + esc(tr('setGenDesc')) + '</p><div class="field-grid">' +
      '<div><div class="small muted" style="margin-bottom:4px">' + esc(tr('setLang')) + '</div><select class="input" id="setLangSel"><option value="zh"' + (d.language === 'zh' ? ' selected' : '') + '>中文</option><option value="en"' + (d.language === 'en' ? ' selected' : '') + '>English</option></select></div>' +
      '<div><div class="small muted" style="margin-bottom:4px">' + esc(tr('setCurr')) + '</div><select class="input" id="setCurrSel"><option value="CNY"' + (d.currency === 'CNY' ? ' selected' : '') + '>CNY (¥)</option><option value="USD"' + (d.currency === 'USD' ? ' selected' : '') + '>USD ($)</option></select></div>' +
      '<div><div class="small muted" style="margin-bottom:4px">' + esc(tr('setFx')) + '</div><input class="input" id="setFxInput" type="number" step="0.01" value="' + esc(d.usdToCny) + '"></div>' +
      '</div></div>';

    h += '<div class="set-sec"><div style="display:flex;justify-content:space-between;align-items:flex-start;gap:8px;flex-wrap:wrap"><div><h3>' + esc(tr('setJudges')) + '</h3><p>' + esc(tr('setJudgesDesc')) + '</p></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap">' +
      '<button type="button" class="btn" data-add-preset="openrouter">+ OpenRouter</button>' +
      '<button type="button" class="btn" data-add-preset="deepseek">+ DeepSeek</button>' +
      '<button type="button" class="btn" data-add-preset="ollama">+ Ollama</button>' +
      '<button type="button" class="btn" data-add-preset="relay">+ Relay</button></div></div>';
    for (var i = 0; i < d.judges.length; i++) {
      var j = d.judges[i];
      h += '<div class="judge-item" data-jidx="' + i + '">' +
        '<div class="judge-row-top">' +
        '<input type="checkbox" data-jf="enabled"' + (j.enabled !== false ? ' checked' : '') + '>' +
        '<b>#' + (i + 1) + '</b>' +
        '<select class="input" style="width:auto" data-jf="type"><option value="openai"' + (j.type === 'openai' ? ' selected' : '') + '>OpenAI Compatible</option><option value="systemone"' + (j.type === 'systemone' ? ' selected' : '') + '>SystemOne Relay</option></select>' +
        '<input class="input" style="flex:1;min-width:120px" placeholder="Name" data-jf="name" value="' + esc(j.name) + '">' +
        '<button type="button" class="btn" data-jact="up">↑</button>' +
        '<button type="button" class="btn" data-jact="down">↓</button>' +
        '<button type="button" class="btn primary" data-jact="test">' + esc(tr('btnTest')) + '</button>' +
        '<button type="button" class="btn danger" data-jact="del">' + esc(tr('btnDel')) + '</button>' +
        '</div>' +
        '<div class="field-grid">' +
        '<input class="input" placeholder="Base URL (e.g. https://api.deepseek.com/v1)" data-jf="baseUrl" value="' + esc(j.baseUrl) + '">' +
        '<input class="input" placeholder="Model ID (e.g. deepseek-chat)" data-jf="model" value="' + esc(j.model) + '">' +
        '<input class="input" placeholder="API Key or env:VAR_NAME" data-jf="apiKey" value="' + esc(j.apiKey) + '">' +
        '<input class="input" type="number" placeholder="Timeout ms" data-jf="timeoutMs" value="' + esc(j.timeoutMs) + '">' +
        '</div><div class="small" id="jtest-' + i + '"></div></div>';
    }
    h += '</div>';

    h += '<div class="set-sec"><div style="display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:8px"><div><h3>' + esc(tr('setPrice')) + '</h3><p style="margin-bottom:0">' + esc(tr('setPriceDesc')) + '</p></div>' +
      '<button type="button" class="btn" id="addPriceBtn">' + esc(tr('btnAddPrice')) + '</button></div>';
    for (var p = 0; p < d.pricingRows.length; p++) {
      var pr = d.pricingRows[p];
      h += '<div class="price-row" data-pidx="' + p + '">' +
        '<input class="input" placeholder="model or provider/model" data-pf="key" value="' + esc(pr.key) + '">' +
        '<select class="input" data-pf="currency"><option value="CNY"' + (pr.currency === 'CNY' ? ' selected' : '') + '>CNY</option><option value="USD"' + (pr.currency === 'USD' ? ' selected' : '') + '>USD</option></select>' +
        '<input class="input" type="number" step="any" placeholder="Input" data-pf="input" value="' + esc(pr.input) + '">' +
        '<input class="input" type="number" step="any" placeholder="Cache Read" data-pf="cachedInput" value="' + esc(pr.cachedInput) + '">' +
        '<input class="input" type="number" step="any" placeholder="Cache Write" data-pf="cacheWrite" value="' + esc(pr.cacheWrite) + '">' +
        '<input class="input" type="number" step="any" placeholder="Output" data-pf="output" value="' + esc(pr.output) + '">' +
        '<button type="button" class="btn danger" data-pact="del">×</button></div>';
    }
    h += '</div>';
    body.innerHTML = h;
  }

  function syncDraftFromDom() {
    var d = state.settingsDraft;
    if (!d) return;
    var langSel = document.getElementById('setLangSel');
    var currSel = document.getElementById('setCurrSel');
    var fxIn = document.getElementById('setFxInput');
    if (langSel) d.language = langSel.value;
    if (currSel) d.currency = currSel.value;
    if (fxIn) d.usdToCny = fxIn.value;
    var jEls = document.querySelectorAll('.judge-item[data-jidx]');
    for (var i = 0; i < jEls.length; i++) {
      var idx = Number(jEls[i].getAttribute('data-jidx'));
      var j = d.judges[idx];
      if (!j) continue;
      var inputs = jEls[i].querySelectorAll('[data-jf]');
      for (var k = 0; k < inputs.length; k++) {
        var f = inputs[k].getAttribute('data-jf');
        j[f] = inputs[k].type === 'checkbox' ? inputs[k].checked : inputs[k].value;
      }
    }
    var pEls = document.querySelectorAll('.price-row[data-pidx]');
    for (var p = 0; p < pEls.length; p++) {
      var pidx = Number(pEls[p].getAttribute('data-pidx'));
      var row = d.pricingRows[pidx];
      if (!row) continue;
      var pIns = pEls[p].querySelectorAll('[data-pf]');
      for (var m = 0; m < pIns.length; m++) {
        row[pIns[m].getAttribute('data-pf')] = pIns[m].value;
      }
    }
  }

  async function openSettingsModal() {
    var modal = document.getElementById('settingsModal');
    var msg = document.getElementById('settingsMsg');
    if (msg) msg.textContent = '';
    if (modal) modal.classList.add('open');
    try {
      var res = await fetch(ROUTE + '/api/settings', { credentials: 'same-origin', cache: 'no-store' });
      var data = await res.json();
      var s = (data && data.settings) || {};
      state.builtinPricing = (data && data.builtinPricing) || {};
      var pRows = [];
      var mp = s.modelPricing || {};
      for (var k in mp) {
        if (!Object.prototype.hasOwnProperty.call(mp, k)) continue;
        var v = mp[k] || {};
        pRows.push({
          key: k,
          currency: v.currency || 'CNY',
          input: v.input != null ? String(v.input) : '',
          cachedInput: v.cachedInput != null ? String(v.cachedInput) : '',
          cacheWrite: v.cacheWrite != null ? String(v.cacheWrite) : '',
          output: v.output != null ? String(v.output) : ''
        });
      }
      state.settingsDraft = {
        language: s.language || state.lang || 'zh',
        currency: s.currency || 'CNY',
        usdToCny: String(s.usdToCny || 7.2),
        judges: (s.judges || []).map(function (j) {
          return {
            id: j.id, name: j.name || '', type: j.type || 'openai', enabled: j.enabled !== false,
            baseUrl: j.baseUrl || '', model: j.model || '', apiKey: j.apiKeyMasked || '', timeoutMs: String(j.timeoutMs || 8000)
          };
        }),
        pricingRows: pRows
      };
      renderSettingsModal();
    } catch (e) {
      if (msg) msg.textContent = tr('saveErr') + (e && e.message ? e.message : String(e));
    }
  }

  async function saveSettingsModal() {
    syncDraftFromDom();
    var d = state.settingsDraft;
    var msg = document.getElementById('settingsMsg');
    if (!d) return;
    try {
      var pricingObj = {};
      for (var i = 0; i < d.pricingRows.length; i++) {
        var r = d.pricingRows[i];
        var key = String(r.key || '').trim().toLowerCase();
        if (!key || r.input === '') continue;
        var entry = { input: Number(r.input), currency: r.currency || 'CNY' };
        if (r.cachedInput !== '') entry.cachedInput = Number(r.cachedInput);
        if (r.cacheWrite !== '') entry.cacheWrite = Number(r.cacheWrite);
        if (r.output !== '') entry.output = Number(r.output);
        pricingObj[key] = entry;
      }
      var payload = {
        language: d.language,
        currency: d.currency,
        usdToCny: Number(d.usdToCny) || 7.2,
        judges: d.judges.map(function (j) {
          return {
            id: j.id, name: j.name, type: j.type, enabled: j.enabled !== false,
            baseUrl: j.baseUrl, model: j.model, apiKey: j.apiKey, clearApiKey: j.apiKey === '',
            timeoutMs: Number(j.timeoutMs) || 8000
          };
        }),
        modelPricing: pricingObj
      };
      var res = await fetch(ROUTE + '/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload)
      });
      var data = await res.json();
      if (!res.ok || !data.ok) throw new Error((data && data.error) || ('HTTP ' + res.status));
      try { localStorage.setItem('jev-suite-lang', payload.language); } catch (e) {}
      if (data.snapshot) renderAll(data.snapshot);
      if (msg) { msg.style.color = 'var(--green)'; msg.textContent = tr('savedOk'); }
    } catch (e) {
      if (msg) { msg.style.color = 'var(--red)'; msg.textContent = tr('saveErr') + (e && e.message ? e.message : String(e)); }
    }
  }

  async function load(quiet) {
    if (state.loading) return;
    state.loading = true;
    var banner = document.getElementById('banner');
    try {
      var url = ROUTE + '/api/stats?window=' + encodeURIComponent(state.window) +
        '&baseline=' + encodeURIComponent(state.baseline) +
        '&effortScope=' + encodeURIComponent(state.effortScope);
      var res = await fetch(url, { credentials: 'same-origin', cache: 'no-store' });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      var data = await res.json();
      renderAll(data);
      if (banner) banner.classList.remove('show');
    } catch (err) {
      if (banner) {
        banner.textContent = '获取看板数据失败：' + (err && err.message ? err.message : String(err)) + '（' + ROUTE + '/api/stats）';
        banner.classList.add('show');
      }
    } finally {
      state.loading = false;
    }
  }

  async function toggleModule(mod, btn) {
    if (btn) btn.disabled = true;
    try {
      var res = await fetch(ROUTE + '/api/toggle?window=' + encodeURIComponent(state.window) + '&baseline=' + encodeURIComponent(state.baseline) + '&effortScope=' + encodeURIComponent(state.effortScope), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ module: mod })
      });
      var data = await res.json();
      if (data && data.snapshot) renderAll(data.snapshot);
      else await load(true);
    } catch (err) {
      alert('切换模块失败：' + (err && err.message ? err.message : String(err)));
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function init() {
    applyStaticI18n();
    bindSeg('winSeg', 'window');
    bindSeg('scopeSeg', 'effortScope');
    var sel = document.getElementById('baselineSel');
    if (sel) sel.addEventListener('change', function () { state.baseline = sel.value; load(); });
    var arBtn = document.getElementById('autoRefreshBtn');
    if (arBtn) arBtn.addEventListener('click', function () { state.autoRefresh = !state.autoRefresh; syncSegUI(); resetTimer(); });
    var rfBtn = document.getElementById('refreshNowBtn');
    if (rfBtn) rfBtn.addEventListener('click', function () { load(); });
    var thBtn = document.getElementById('themeBtn');
    if (thBtn) thBtn.addEventListener('click', function () {
      state.theme = state.theme === 'dark' ? 'light' : 'dark';
      try { localStorage.setItem('jev-suite-theme', state.theme); } catch (e) {}
      applyTheme();
    });
    var langBtn = document.getElementById('langBtn');
    if (langBtn) langBtn.addEventListener('click', function () {
      state.lang = state.lang === 'en' ? 'zh' : 'en';
      try { localStorage.setItem('jev-suite-lang', state.lang); } catch (e) {}
      applyStaticI18n();
      if (state.lastSnap) renderAll(state.lastSnap);
      fetch(ROUTE + '/api/settings', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
        body: JSON.stringify({ language: state.lang })
      }).catch(function () {});
    });
    var setBtn = document.getElementById('settingsBtn');
    if (setBtn) setBtn.addEventListener('click', function () { openSettingsModal(); });
    var closeBtn = document.getElementById('closeSettingsBtn');
    if (closeBtn) closeBtn.addEventListener('click', function () {
      var m = document.getElementById('settingsModal');
      if (m) m.classList.remove('open');
    });
    var saveBtn = document.getElementById('saveSettingsBtn');
    if (saveBtn) saveBtn.addEventListener('click', function () { saveSettingsModal(); });
    var settingsBody = document.getElementById('settingsBody');
    if (settingsBody) settingsBody.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button') : null;
      if (!btn || !state.settingsDraft) return;
      syncDraftFromDom();
      var preset = btn.getAttribute('data-add-preset');
      if (preset) {
        var presets = {
          openrouter: { name: 'OpenRouter', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.0-flash-exp:free', apiKey: 'env:OPENROUTER_API_KEY' },
          deepseek: { name: 'DeepSeek', type: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'env:DEEPSEEK_API_KEY' },
          ollama: { name: 'Ollama', type: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', apiKey: '' },
          relay: { name: 'Local Relay', type: 'systemone', baseUrl: 'http://127.0.0.1:3777', model: '', apiKey: '' }
        };
        var p = presets[preset];
        if (p) {
          state.settingsDraft.judges.push(Object.assign({ id: 'judge-' + Date.now().toString(36), enabled: true, timeoutMs: '8000' }, p));
          renderSettingsModal();
        }
        return;
      }
      if (btn.id === 'addPriceBtn') {
        state.settingsDraft.pricingRows.push({ key: '', currency: state.settingsDraft.currency || 'CNY', input: '', cachedInput: '', cacheWrite: '', output: '' });
        renderSettingsModal();
        return;
      }
      var jact = btn.getAttribute('data-jact');
      if (jact) {
        var jWrap = btn.closest('.judge-item[data-jidx]');
        var idx = jWrap ? Number(jWrap.getAttribute('data-jidx')) : -1;
        if (idx < 0) return;
        if (jact === 'del') { state.settingsDraft.judges.splice(idx, 1); renderSettingsModal(); }
        else if (jact === 'up' && idx > 0) { var t1 = state.settingsDraft.judges[idx]; state.settingsDraft.judges[idx] = state.settingsDraft.judges[idx - 1]; state.settingsDraft.judges[idx - 1] = t1; renderSettingsModal(); }
        else if (jact === 'down' && idx < state.settingsDraft.judges.length - 1) { var t2 = state.settingsDraft.judges[idx]; state.settingsDraft.judges[idx] = state.settingsDraft.judges[idx + 1]; state.settingsDraft.judges[idx + 1] = t2; renderSettingsModal(); }
        else if (jact === 'test') {
          var outEl = document.getElementById('jtest-' + idx);
          if (outEl) { outEl.style.color = 'var(--muted)'; outEl.textContent = 'Testing...'; }
          fetch(ROUTE + '/api/test-judge', {
            method: 'POST', headers: { 'Content-Type': 'application/json' }, credentials: 'same-origin',
            body: JSON.stringify({ judge: state.settingsDraft.judges[idx] })
          }).then(function (r) { return r.json(); }).then(function (res) {
            if (!outEl) return;
            if (res && res.ok) { outEl.style.color = 'var(--green)'; outEl.textContent = 'OK · ' + (res.backend || '') + ' (' + (res.latencyMs || 0) + 'ms)'; }
            else { outEl.style.color = 'var(--red)'; outEl.textContent = 'FAIL · ' + ((res && res.error) || 'error'); }
          }).catch(function (e) {
            if (outEl) { outEl.style.color = 'var(--red)'; outEl.textContent = 'FAIL · ' + (e && e.message ? e.message : String(e)); }
          });
        }
        return;
      }
      var pact = btn.getAttribute('data-pact');
      if (pact === 'del') {
        var pWrap = btn.closest('.price-row[data-pidx]');
        var pidx = pWrap ? Number(pWrap.getAttribute('data-pidx')) : -1;
        if (pidx >= 0) { state.settingsDraft.pricingRows.splice(pidx, 1); renderSettingsModal(); }
      }
    });
    var grid = document.getElementById('modulesGrid');
    if (grid) grid.addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('button[data-toggle]') : null;
      if (btn) toggleModule(btn.getAttribute('data-toggle'), btn);
    });
    syncSegUI();
    resetTimer();
    load();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
`;

export function renderDashboardHtml(options = {}) {
  const routePath = typeof options.routePath === 'string' && options.routePath ? options.routePath : '/jev-suite';
  const refreshMs = Number.isFinite(options.refreshMs) && options.refreshMs >= 1000 ? options.refreshMs : 5000;
  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="dark">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>JEV 智能增益看板 · dsh-jev-suite</title>
<style>${CSS}</style>
</head>
<body>
<div class="page">
  <header class="topbar">
    <div class="brand">
      <div class="brand-logo">JEV</div>
      <div>
        <h1 data-i18n="brandTitle">JEV 智能增益看板</h1>
        <p data-i18n="brandSub">dsh-jev-suite · 思考档位路由 &amp; 工具输出裁剪 &amp; 决策健康度（纯本地统计 · 零额外调用）</p>
      </div>
    </div>
    <div class="status-row" id="statusRow">
      <span class="pill"><span class="dot"></span>Connecting…</span>
    </div>
  </header>

  <section class="controls" aria-label="Dashboard controls">
    <div class="ctrl-group">
      <span class="ctrl-label" data-i18n="lblWin">时间窗</span>
      <div class="seg" id="winSeg">
        <button type="button" data-val="1h" data-i18n="w1h">1 小时</button>
        <button type="button" data-val="24h" class="active" data-i18n="w24h">24 小时</button>
        <button type="button" data-val="7d" data-i18n="w7d">7 天</button>
        <button type="button" data-val="30d" data-i18n="w30d">30 天</button>
        <button type="button" data-val="all" data-i18n="wall">全部</button>
      </div>
    </div>
    <div class="ctrl-group">
      <span class="ctrl-label" data-i18n="lblScope">档位范围</span>
      <div class="seg" id="scopeSeg">
        <button type="button" data-val="auto" class="active" data-i18n="sAuto">仅 auto 自动选择</button>
        <button type="button" data-val="all" data-i18n="sAll">全部路由</button>
      </div>
    </div>
    <div class="ctrl-group">
      <label class="ctrl-label" for="baselineSel" data-i18n="lblBase">权重基线</label>
      <select class="select" id="baselineSel">
        <option value="medium">medium</option>
        <option value="high" selected>high</option>
        <option value="xhigh">xhigh</option>
        <option value="max">max</option>
      </select>
    </div>
    <div class="spacer"></div>
    <button type="button" class="btn primary" id="autoRefreshBtn">自动刷新: 开 (${Math.round(refreshMs / 1000)}s)</button>
    <button type="button" class="btn" id="refreshNowBtn" data-i18n="btnRefresh">立即刷新</button>
    <button type="button" class="btn" id="langBtn">EN</button>
    <button type="button" class="btn primary" id="settingsBtn" data-i18n="btnSettings">⚙ 设置</button>
    <button type="button" class="btn" id="themeBtn">浅色模式</button>
  </section>

  <div class="modal-backdrop" id="settingsModal" role="dialog" aria-modal="true">
    <div class="modal">
      <div class="modal-head">
        <h2 data-i18n="setTitle">JEV 套件设置（模型 · 计费 · 语言）</h2>
        <div style="display:flex;gap:8px;align-items:center">
          <span class="small" id="settingsMsg"></span>
          <button type="button" class="btn primary" id="saveSettingsBtn" data-i18n="btnSave">保存并生效</button>
          <button type="button" class="btn" id="closeSettingsBtn" data-i18n="btnClose">关闭</button>
        </div>
      </div>
      <div id="settingsBody"></div>
    </div>
  </div>

  <div class="banner" id="banner" role="alert"></div>

  <section class="kpis" id="kpis" aria-label="核心指标卡片"></section>

  <div class="grid-2">
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title" data-i18n="secEffort">Auto 思考等级分布</h2>
          <p class="card-desc" data-i18n="secEffortDesc">auto-effort 自动选择了哪些思考等级、各自次数与占比</p>
        </div>
        <div id="effortTotalBadge"></div>
      </div>
      <div id="effortBody"><div class="empty">Loading…</div></div>
    </section>

    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title" data-i18n="secSpot">工具输出裁剪节省（Spotlight）</h2>
          <p class="card-desc" data-i18n="secSpotDesc">工具长输出经决策裁剪前后的 Token 与字符对比</p>
        </div>
        <div id="spotBadge"></div>
      </div>
      <div id="spotBody"><div class="empty">Loading…</div></div>
    </section>
  </div>

  <section class="card" style="margin-bottom:16px">
    <div class="card-head">
      <div>
        <h2 class="card-title" data-i18n="secTrend">时间趋势 · Token 节省与裁判调用</h2>
        <p class="card-desc" data-i18n="secTrendDesc">绿色柱：每桶节省 Token（左轴）；蓝色线：非缓存裁判调用次数（右轴）</p>
      </div>
      <div class="status-row" id="trendSummary"></div>
    </div>
    <div class="svg-wrap" id="trendSvg"></div>
  </section>

  <section style="margin-bottom:16px">
    <div class="card-head" style="margin-bottom:10px">
      <div>
        <h2 class="card-title" data-i18n="secMods">模块状态与专属增益</h2>
        <p class="card-desc" data-i18n="secModsDesc">开关即时生效并持久化至 settings.json；历史指标来自审计日志</p>
      </div>
    </div>
    <div class="modules-grid" id="modulesGrid"></div>
  </section>

  <div class="grid-2">
    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title" data-i18n="secJudge">裁判后端与路由健康</h2>
          <p class="card-desc" data-i18n="secJudgeDesc">多后端主备链路表现与冷却状态</p>
        </div>
      </div>
      <div id="judgeBody"><div class="empty">Loading…</div></div>
    </section>

    <section class="card">
      <div class="card-head">
        <div>
          <h2 class="card-title" data-i18n="secRecent">最近动作流</h2>
          <p class="card-desc" data-i18n="secRecentDesc">时间窗口内最近 30 条路由、裁剪、搜索与门禁动作</p>
        </div>
      </div>
      <div class="feed" id="recentBody"><div class="empty">Loading…</div></div>
    </section>
  </div>

  <footer class="footer" id="footer">加载审计元信息…</footer>
</div>
<script>window.__JEV_ROUTE__ = ${JSON.stringify(routePath)}; window.__JEV_REFRESH_MS__ = ${refreshMs}; window.__JEV_COLORS__ = ${JSON.stringify(EFFORT_COLORS)};\n${CLIENT_JS}</script>
</body>
</html>`;
}
