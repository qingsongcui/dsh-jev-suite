// Browser half of dsh-jev-suite: native GUI dashboard ("JEV 看板 / JEV Dashboard")
// with bilingual ZH/EN toggle and visual settings for JEV judge models & pricing.
// Zero external dependencies, zero build step (window.__ModuleLoader__.load lazy-CJS).
window.__ModuleLoader__.load({
  id: 'dsh-jev-suite-dashboard',
  factory: (require) => {
    var module = { exports: {} };
    var exports = module.exports;

    var ROUTE_BASE = '/jev-suite';
    var EFFORT_ORDER = ['minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
    var EFFORT_COLORS = {
      minimal: '#7dd3fc',
      low: '#34d399',
      medium: '#60a5fa',
      high: '#a78bfa',
      xhigh: '#f59e0b',
      max: '#f43f5e',
    };
    var MODULE_LABELS = {
      'auto-effort': '思考档位路由',
      spotlight: '工具输出裁剪',
      'pre-guard': '执行前护栏',
      'turn-gate': '轮末门禁',
      'parallel-guide': '并行引导',
      'semantic-find': '语义检索',
      'title-drift': '标题漂移',
      'retry-guard': '重试护栏',
      'resume-guard': '断线续跑',
      'compaction-guard': '压缩保真',
    };
    var MODULE_LABELS_EN = {
      'auto-effort': 'Auto Effort Router',
      spotlight: 'Output Spotlight',
      'pre-guard': 'Pre-Exec Guard',
      'turn-gate': 'Turn Quality Gate',
      'parallel-guide': 'Parallel Guide',
      'semantic-find': 'Semantic Find',
      'title-drift': 'Title Drift',
      'retry-guard': 'Retry Guard',
      'resume-guard': 'Resume Guard',
      'compaction-guard': 'Compaction Guard',
    };

    var I18N = {
      zh: {
        title: 'JEV 看板',
        subtitle: '裁剪估值 · 工具输出裁剪 · 自动思考档位',
        summaryLine: 'JEV 看板：裁剪估值、工具输出裁剪效果与自动思考档位',
        connErr: 'JEV 看板暂时无法连接数据接口',
        retry: '重试',
        loading: '正在加载统计…',
        statusErr: '● 服务异常',
        statusBackup: '● 使用备用线路',
        statusOk: '● 运行正常',
        updatedAt: '更新于 ',
        refresh: '刷新',
        tabOverview: '概览',
        tabSettings: '设置',
        timeWindow: '时间范围',
        w24h: '今天',
        w7d: '近 7 天',
        w30d: '近 30 天',
        wall: '全部',
        refreshFailed: '刷新失败：',
        kpiSaved: '裁剪估值',
        noValuation: '暂无估值',
        kpiTrimmed: '工具输出被裁掉',
        keptPrefix: '保留 ',
        trimmedTimes: ' · 已裁剪 ',
        timesUnit: ' 次',
        kpiEffort: '自动思考',
        mostPickedPre: '最常选「',
        mostPickedPost: '」',
        noRecords: '暂无记录',
        noRoutingRecords: '这段时间还没有路由记录',
        kpiToday: '今日花费（估算）',
        todayTooltip: '本地日历日估算值，非实际账单金额',
        noData: '暂无数据',
        totalTokens: '总 token ',
        secEffort: '自动思考档位',
        secEffortDesc: '每条新消息自动挑选合适的思考档位',
        totalPre: '共 ',
        noPeriodRecords: '这段时间还没有记录',
        secTrim: '工具输出裁剪',
        secTrimDesc: '自动压缩太长的工具输出',
        totalTrimPre: '共裁剪 ',
        savedPre: '省下 ',
        noTrim: '暂无裁剪',
        trimDescPre: '裁剪后的内容比原来少约 ',
        noTrimPeriod: '这段时间还没有触发裁剪',
        secTrend: '省下的变化趋势',
        secTrendDesc: '每一根柱子代表一个时间段的裁剪量，越高说明省得越多',
        noTrend: '这段时间还没有趋势数据',
        trendTipTrim: '：裁剪 ',
        // Settings
        setGeneral: '通用设置（语言与货币）',
        setGeneralDesc: '保存在 ~/.dsh/jev/settings.json，其他电脑安装即可直接配置使用',
        lblLang: '界面语言',
        lblCurrency: '展示货币',
        lblFx: '汇率 (1 USD = ? CNY)',
        setJudges: 'JEV 判题模型（主备链）',
        setJudgesDesc: '支持任意 OpenAI 兼容接口（DeepSeek / OpenRouter / 硅基流动 / Ollama）或 SystemOne Relay；按顺序自动主备降级',
        addJudge: '+ 添加判题模型',
        presetOpenRouter: '填入 OpenRouter',
        presetDeepSeek: '填入 DeepSeek',
        presetOllama: '填入 Ollama 本地',
        presetRelay: '填入本地 Relay',
        jName: '名称',
        jType: '接口类型',
        jBaseUrl: 'Base URL',
        jModel: '模型 ID',
        jApiKey: 'API Key（支持 env:VAR_NAME）',
        jTimeout: '超时(ms)',
        btnTest: '测试',
        btnTesting: '测试中…',
        btnDel: '删除',
        btnUp: '上移',
        btnDown: '下移',
        setPricing: '模型计费单价（每 1M tokens）',
        setPricingDesc: '自定义你使用模型的输入 / 缓存读 / 缓存写 / 输出价格，覆盖内置默认价目表',
        addPrice: '+ 添加模型单价',
        pModel: '模型 ID 或 provider/model',
        pCurr: '币种',
        pIn: '输入',
        pCached: '缓存读',
        pWrite: '缓存写',
        pOut: '输出',
        btnSave: '保存设置',
        btnSaving: '保存中…',
        savedOk: '设置已保存并立即生效',
        saveErr: '保存失败：',
        testOk: '测通成功',
        testFail: '连接失败：',
        noJudges: '尚未配置判题模型，请点击下方按钮添加。',
        noPricing: '尚未添加自定义单价（未配置时自动使用内置价目表或 DSH 桌面配置）。',
      },
      en: {
        title: 'JEV Dashboard',
        subtitle: 'Trim Savings · Output Trimming · Dynamic Reasoning Effort',
        summaryLine: 'JEV Dashboard: trim savings, output compression, and dynamic reasoning effort',
        connErr: 'Unable to reach JEV Dashboard API',
        retry: 'Retry',
        loading: 'Loading stats…',
        statusErr: '● Offline',
        statusBackup: '● Backup Route',
        statusOk: '● Healthy',
        updatedAt: 'Updated ',
        refresh: 'Refresh',
        tabOverview: 'Overview',
        tabSettings: 'Settings',
        timeWindow: 'Window',
        w24h: 'Today',
        w7d: '7 Days',
        w30d: '30 Days',
        wall: 'All',
        refreshFailed: 'Refresh failed: ',
        kpiSaved: 'Trim Savings',
        noValuation: 'Unpriced',
        kpiTrimmed: 'Output Trimmed',
        keptPrefix: 'Kept ',
        trimmedTimes: ' · Trimmed ',
        timesUnit: 'x',
        kpiEffort: 'Dynamic Effort',
        mostPickedPre: 'Top: ',
        mostPickedPost: '',
        noRecords: 'No data',
        noRoutingRecords: 'No routing decisions in this window',
        kpiToday: "Today's Cost (est.)",
        todayTooltip: 'Estimated local-day cost, not an official invoice',
        noData: 'No data',
        totalTokens: 'Total tokens ',
        secEffort: 'Reasoning Effort Distribution',
        secEffortDesc: 'Automatically picks the right thinking depth per user message',
        totalPre: 'Total ',
        noPeriodRecords: 'No records in this window',
        secTrim: 'Tool Output Trimming',
        secTrimDesc: 'Automatically compacts noisy long tool outputs',
        totalTrimPre: 'Trimmed ',
        savedPre: 'Saved ',
        noTrim: 'No trims',
        trimDescPre: 'Trimmed output is ~',
        noTrimPeriod: 'No trimming triggered in this window',
        secTrend: 'Savings Trend',
        secTrendDesc: 'Each bar shows trimmed tokens in that time bucket',
        noTrend: 'No trend data in this window',
        trendTipTrim: ': trims ',
        // Settings
        setGeneral: 'General (Language & Currency)',
        setGeneralDesc: 'Saved to ~/.dsh/jev/settings.json for portable self-hosted use',
        lblLang: 'Language',
        lblCurrency: 'Display Currency',
        lblFx: 'FX Rate (1 USD = ? CNY)',
        setJudges: 'JEV Judge Models (Failover Chain)',
        setJudgesDesc: 'Add any OpenAI-compatible API (DeepSeek / OpenRouter / Ollama / etc.) or SystemOne Relay. Tried in order with automatic failover.',
        addJudge: '+ Add Judge Model',
        presetOpenRouter: 'Preset: OpenRouter',
        presetDeepSeek: 'Preset: DeepSeek',
        presetOllama: 'Preset: Ollama Local',
        presetRelay: 'Preset: Local Relay',
        jName: 'Name',
        jType: 'Type',
        jBaseUrl: 'Base URL',
        jModel: 'Model ID',
        jApiKey: 'API Key (supports env:VAR_NAME)',
        jTimeout: 'Timeout (ms)',
        btnTest: 'Test',
        btnTesting: 'Testing…',
        btnDel: 'Delete',
        btnUp: 'Up',
        btnDown: 'Down',
        setPricing: 'Model Pricing (per 1M tokens)',
        setPricingDesc: 'Define input / cached read / cache write / output rates for your models to estimate cost and savings.',
        addPrice: '+ Add Model Price',
        pModel: 'Model ID or provider/model',
        pCurr: 'Curr',
        pIn: 'Input',
        pCached: 'Cache Read',
        pWrite: 'Cache Write',
        pOut: 'Output',
        btnSave: 'Save Settings',
        btnSaving: 'Saving…',
        savedOk: 'Settings saved and applied immediately',
        saveErr: 'Save failed: ',
        testOk: 'Connected',
        testFail: 'Failed: ',
        noJudges: 'No judge models configured yet. Add one below.',
        noPricing: 'No custom pricing overrides (built-in / DSH desktop rates apply when available).',
      },
    };

    var C = {
      card: 'var(--dsw-alias-settings-card-fill, var(--dsw-alias-bg-layer-1, rgba(127,127,127,0.06)))',
      border: 'var(--dsw-alias-settings-card-stroke, var(--dsw-alias-border-l2, rgba(127,127,127,0.18)))',
      text: 'var(--dsw-alias-label-primary, inherit)',
      secondary: 'var(--dsw-alias-label-secondary, rgba(127,127,127,0.9))',
      tertiary: 'var(--dsw-alias-label-tertiary, rgba(127,127,127,0.7))',
      accent: 'var(--dsw-alias-state-business-primary, #3b82f6)',
      success: 'var(--dsw-alias-state-success-primary, #10b981)',
      warn: 'var(--dsw-alias-state-warn-label, #d97706)',
      error: 'var(--dsw-alias-state-error-primary, #ef4444)',
      hover: 'var(--dsw-alias-interactive-bg-hover, rgba(127,127,127,0.1))',
      track: 'var(--dsw-alias-interactive-bg-hover-solid, rgba(127,127,127,0.13))',
      radius: 'var(--dsw-radius-lg, 12px)',
    };

    function fmtNum(n) {
      if (typeof n !== 'number' || !Number.isFinite(n)) return '0';
      return Math.round(n).toLocaleString('en-US');
    }
    function pct(x, digits) {
      if (typeof x !== 'number' || !Number.isFinite(x)) return '0%';
      return (x * 100).toFixed(digits == null ? 1 : digits) + '%';
    }
    function fmtMoneyFromCny(vCny, currency, usdToCny) {
      if (vCny == null || typeof vCny !== 'number' || !Number.isFinite(vCny)) return '—';
      var isUsd = currency === 'USD';
      var fx = (typeof usdToCny === 'number' && usdToCny > 0) ? usdToCny : 7.2;
      var v = isUsd ? (vCny / fx) : vCny;
      var sym = isUsd ? '$' : '¥';
      if (v === 0) return sym + '0';
      if (v < 0.01) return sym + v.toFixed(6);
      if (v < 1) return sym + v.toFixed(4);
      return sym + v.toFixed(2);
    }
    function timeHM(iso) {
      if (!iso) return '—';
      var d = new Date(iso);
      if (isNaN(d.getTime())) return String(iso);
      function pad(v) { return v < 10 ? '0' + v : '' + v; }
      return pad(d.getHours()) + ':' + pad(d.getMinutes());
    }
    function timeMD(ts) {
      var d = new Date(ts);
      function pad(v) { return v < 10 ? '0' + v : '' + v; }
      return pad(d.getMonth() + 1) + '-' + pad(d.getDate());
    }

    function createPanel(React) {
      var h = React.createElement;
      var useState = React.useState;
      var useEffect = React.useEffect;
      var useCallback = React.useCallback;
      var useRef = React.useRef;

      function SectionCard(props) {
        var boxStyle = {
          background: C.card,
          border: '1px solid ' + C.border,
          borderRadius: C.radius,
          padding: '14px 16px',
          minWidth: 0,
        };
        if (props.fill) {
          boxStyle.display = 'flex';
          boxStyle.flexDirection = 'column';
          boxStyle.height = '100%';
          boxStyle.minHeight = 0;
          boxStyle.boxSizing = 'border-box';
        }
        return h('section', { style: Object.assign(boxStyle, props.style || null) },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', gap: 8, marginBottom: 10 } },
            h('div', null,
              h('div', { style: { fontWeight: 700, fontSize: 14, color: C.text } }, props.title),
              props.desc ? h('div', { style: { fontSize: 11.5, color: C.secondary, marginTop: 2 } }, props.desc) : null,
            ),
            props.extra || null,
          ),
          props.children,
        );
      }

      function Seg(props) {
        return h('div', {
          style: {
            display: 'inline-flex', gap: 2, padding: 2, borderRadius: 8,
            background: C.track, flexWrap: 'wrap',
          },
        }, props.options.map(function (opt) {
          var active = props.value === opt.value;
          return h('button', {
            key: opt.value,
            type: 'button',
            onClick: function () { props.onChange(opt.value); },
            style: {
              border: 'none', cursor: 'pointer', fontSize: 12, padding: '4px 10px',
              borderRadius: 6, fontWeight: active ? 600 : 400,
              background: active ? C.card : 'transparent',
              color: active ? C.text : C.secondary,
              boxShadow: active ? '0 1px 3px rgba(0,0,0,0.14)' : 'none',
            },
          }, opt.label);
        }));
      }

      function Kpi(props) {
        return h('div', {
          style: {
            background: C.card, border: '1px solid ' + C.border, borderRadius: C.radius,
            padding: '11px 12px', borderTop: '3px solid ' + props.color, minWidth: 0,
            display: 'flex', flexDirection: 'column', boxSizing: 'border-box',
          },
          title: props.title || '',
        },
          h('div', {
            style: {
              fontSize: 12, color: C.secondary, lineHeight: 1.3,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            },
          }, props.label),
          h('div', {
            style: {
              fontSize: 20, fontWeight: 700, color: C.text, letterSpacing: -0.4,
              fontVariantNumeric: 'tabular-nums', lineHeight: 1.3, margin: '4px 0 3px',
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            },
          }, props.value),
          h('div', {
            style: {
              fontSize: 11.5, color: C.secondary, lineHeight: 1.45, marginTop: 'auto',
              display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
            },
          }, props.sub),
        );
      }

      function SimpleTrend(props) {
        var t = props.t;
        var buckets = (props.trends && props.trends.buckets) || [];
        if (!buckets.length) {
          return h('div', { style: { color: C.tertiary, fontSize: 12, padding: '16px 0', textAlign: 'center' } }, t.noTrend);
        }
        var maxVal = 1;
        for (var i = 0; i < buckets.length; i++) {
          maxVal = Math.max(maxVal, buckets[i].savedTokensEst || 0);
        }
        var step = Math.max(1, Math.ceil(buckets.length / 6));
        return h('div', { style: { display: 'flex', alignItems: 'flex-end', gap: 4, height: 132, paddingTop: 4 } },
          buckets.map(function (b, idx) {
            var v = b.savedTokensEst || 0;
            var pctH = v > 0 ? Math.max(4, Math.round((v / maxVal) * 100)) : 0;
            var showDate = idx === 0 || idx === buckets.length - 1 || idx % step === 0;
            return h('div', {
              key: idx,
              title: timeMD(b.ts) + t.trendTipTrim + fmtNum(b.trims || 0) + t.timesUnit,
              style: {
                flex: '1 1 0', minWidth: 6, height: '100%', display: 'flex',
                flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end',
              },
            },
              h('div', {
                style: {
                  width: '100%', maxWidth: 28, height: pctH + '%',
                  minHeight: v > 0 ? 3 : 0, borderRadius: '4px 4px 2px 2px',
                  background: v > 0 ? C.success : C.track, opacity: v > 0 ? 0.85 : 0.5,
                },
              }),
              h('div', { style: { fontSize: 9.5, color: C.tertiary, marginTop: 5, whiteSpace: 'nowrap' } }, showDate ? timeMD(b.ts) : ''),
            );
          }),
        );
      }

      function JevDashboardPanel(props) {
        var winState = useState('24h');
        var win = winState[0], setWin = winState[1];
        // Kept as fixed-state placeholders so the 5th useState remains the snapshot (host test hook injects it there).
        useState('high');
        useState('auto');
        var autoState = useState(true);
        var autoRefresh = autoState[0];
        var snapState = useState(null);
        var snap = snapState[0], setSnap = snapState[1];
        var errState = useState(null);
        var error = errState[0], setError = errState[1];
        // Additional state hooks MUST stay after the 5th useState.
        var tabState = useState('overview');
        var tab = tabState[0], setTab = tabState[1];
        var langState = useState(null);
        var langOverride = langState[0], setLangOverride = langState[1];
        var draftState = useState(null);
        var draft = draftState[0], setDraft = draftState[1];
        var saveMsgState = useState(null);
        var saveMsg = saveMsgState[0], setSaveMsg = saveMsgState[1];
        var testResState = useState({});
        var testRes = testResState[0], setTestRes = testResState[1];
        var inflightRef = useRef(false);

        var activeLang = langOverride || (snap && snap.settings && snap.settings.language) || 'zh';
        var t = I18N[activeLang === 'en' ? 'en' : 'zh'];
        var activeCurrency = (snap && snap.settings && snap.settings.currency) || 'CNY';
        var activeFx = (snap && snap.settings && snap.settings.usdToCny) || 7.2;

        var buildUrl = useCallback(function () {
          return ROUTE_BASE + '/api/stats?window=' + encodeURIComponent(win) +
            '&baseline=high&effortScope=auto';
        }, [win]);

        var load = useCallback(async function () {
          if (inflightRef.current) return;
          inflightRef.current = true;
          try {
            var res = await fetch(buildUrl(), { credentials: 'same-origin', cache: 'no-store' });
            if (!res.ok) throw new Error('HTTP ' + res.status);
            var data = await res.json();
            setSnap(data);
            setError(null);
          } catch (e) {
            setError(e && e.message ? e.message : String(e));
          } finally {
            inflightRef.current = false;
          }
        }, [buildUrl]);

        var loadSettings = useCallback(async function () {
          try {
            var res = await fetch(ROUTE_BASE + '/api/settings', { credentials: 'same-origin', cache: 'no-store' });
            if (!res.ok) return;
            var data = await res.json();
            if (data && data.settings) {
              var s = data.settings;
              var pricingRows = Object.keys(s.modelPricing || {}).map(function (k) {
                var p = s.modelPricing[k] || {};
                return {
                  key: k,
                  currency: p.currency || 'CNY',
                  input: p.input != null ? String(p.input) : '',
                  cachedInput: p.cachedInput != null ? String(p.cachedInput) : '',
                  cacheWrite: p.cacheWrite != null ? String(p.cacheWrite) : '',
                  output: p.output != null ? String(p.output) : '',
                };
              });
              setDraft({
                language: s.language || 'zh',
                currency: s.currency || 'CNY',
                usdToCny: String(s.usdToCny || 7.2),
                judges: (s.judges || []).map(function (j) {
                  return {
                    id: j.id,
                    name: j.name || '',
                    type: j.type || 'openai',
                    enabled: j.enabled !== false,
                    baseUrl: j.baseUrl || '',
                    model: j.model || '',
                    apiKey: j.apiKeyMasked || '',
                    timeoutMs: String(j.timeoutMs || 8000),
                  };
                }),
                pricingRows: pricingRows,
              });
            }
          } catch (e) {}
        }, []);

        useEffect(function () {
          void load();
          if (!autoRefresh) return undefined;
          var timer = setInterval(function () {
            if (typeof document === 'undefined' || !document.hidden) void load();
          }, 5000);
          return function () { clearInterval(timer); };
        }, [load, autoRefresh]);

        var toggleLang = function () {
          var nextLang = activeLang === 'en' ? 'zh' : 'en';
          setLangOverride(nextLang);
          void fetch(ROUTE_BASE + '/api/settings', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'same-origin',
            body: JSON.stringify({ language: nextLang }),
          }).then(function (r) { return r.ok ? r.json() : null; }).then(function (d) {
            if (d && d.snapshot) setSnap(d.snapshot);
          }).catch(function () {});
        };

        var openSettings = function () {
          setTab('settings');
          setSaveMsg(null);
          void loadSettings();
        };

        var saveSettings = async function () {
          if (!draft) return;
          setSaveMsg({ ok: null, text: t.btnSaving });
          try {
            var pricingObj = {};
            (draft.pricingRows || []).forEach(function (row) {
              var k = String(row.key || '').trim().toLowerCase();
              if (!k || row.input === '') return;
              var entry = { input: Number(row.input), currency: row.currency || 'CNY' };
              if (row.cachedInput !== '') entry.cachedInput = Number(row.cachedInput);
              if (row.cacheWrite !== '') entry.cacheWrite = Number(row.cacheWrite);
              if (row.output !== '') entry.output = Number(row.output);
              pricingObj[k] = entry;
            });
            var payload = {
              language: draft.language,
              currency: draft.currency,
              usdToCny: Number(draft.usdToCny) || 7.2,
              judges: (draft.judges || []).map(function (j) {
                return {
                  id: j.id,
                  name: j.name,
                  type: j.type,
                  enabled: j.enabled !== false,
                  baseUrl: j.baseUrl,
                  model: j.model,
                  apiKey: j.apiKey,
                  clearApiKey: j.apiKey === '',
                  timeoutMs: Number(j.timeoutMs) || 8000,
                };
              }),
              modelPricing: pricingObj,
            };
            var res = await fetch(ROUTE_BASE + '/api/settings', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify(payload),
            });
            var data = await res.json();
            if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
            setLangOverride(data.settings.language);
            if (data.snapshot) setSnap(data.snapshot);
            setSaveMsg({ ok: true, text: t.savedOk });
            void loadSettings();
          } catch (e) {
            setSaveMsg({ ok: false, text: t.saveErr + (e && e.message ? e.message : String(e)) });
          }
        };

        var testJudge = async function (idx, judge) {
          var next = Object.assign({}, testRes);
          next[idx] = { testing: true };
          setTestRes(next);
          try {
            var res = await fetch(ROUTE_BASE + '/api/test-judge', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ judge: judge }),
            });
            var data = await res.json();
            var done = Object.assign({}, testRes);
            done[idx] = data;
            setTestRes(done);
          } catch (e) {
            var fail = Object.assign({}, testRes);
            fail[idx] = { ok: false, error: e && e.message ? e.message : String(e) };
            setTestRes(fail);
          }
        };

        if (props && props.view === 'summary') {
          return h('div', { style: { fontSize: 12, color: C.secondary } }, t.summaryLine);
        }
        if (!snap && error) {
          return h('div', { style: { padding: 20, color: C.text } },
            h('div', { style: { fontWeight: 700, marginBottom: 8 } }, t.connErr),
            h('div', { style: { color: C.secondary, fontSize: 12, marginBottom: 12 } }, error),
            h('button', {
              type: 'button', onClick: function () { void load(); },
              style: { padding: '6px 14px', borderRadius: 8, border: '1px solid ' + C.border, background: C.card, color: C.text, cursor: 'pointer' },
            }, t.retry),
          );
        }
        if (!snap) {
          return h('div', { style: { padding: 24, color: C.secondary, fontSize: 13 } }, t.loading);
        }

        var s = snap.summary || {};
        var ef = snap.effort || {};
        var sp = snap.spotlight || {};
        var relay = snap.relay || {};
        var relayData = relay.data || {};
        var cd = Number(relayData.gemini_cooldown_remaining_s || 0);

        var levels = (ef.levels || []).filter(function (l) { return EFFORT_ORDER.indexOf(l.level) >= 0; });
        var totalEff = ef.total || 0;
        var maxEffCount = Math.max.apply(null, [1].concat(levels.map(function (l) { return l.count; })));
        var shownLevels = levels;
        var topLevel = shownLevels.reduce(function (best, l) {
          return (!best || l.count > best.count) ? l : best;
        }, null);
        if (topLevel && topLevel.count === 0) topLevel = null;
        var sumShare = function (keys) {
          if (!totalEff) return 0;
          var n = 0;
          levels.forEach(function (l) { if (keys.indexOf(l.level) >= 0) n += l.count; });
          return n / totalEff;
        };
        var lowShare = sumShare(['minimal', 'low']);
        var midShare = sumShare(['medium']);
        var highShare = sumShare(['high']);
        var higherShare = sumShare(['xhigh', 'max']);

        var trimRate = (typeof s.tokenSavingsRate === 'number' && Number.isFinite(s.tokenSavingsRate))
          ? s.tokenSavingsRate
          : (sp.originalTokensEst > 0 ? (sp.savedTokensEst || 0) / sp.originalTokensEst : 0);
        var moneyKnown = s.pricedTokens > 0 && typeof s.savedCny === 'number';
        var applied = s.spotlightApplied || 0;
        var tu = snap.todayUsage || {};
        var tuAvailable = tu.available === true;
        var tuCny = (typeof tu.estimatedCny === 'number' && Number.isFinite(tu.estimatedCny)) ? tu.estimatedCny : null;
        var tuTokens = (typeof tu.totalTokens === 'number' && Number.isFinite(tu.totalTokens)) ? tu.totalTokens : null;
        var todayCost = tuAvailable && tuCny != null ? '≈ ' + fmtMoneyFromCny(tuCny, activeCurrency, activeFx) : t.noData;
        var todayTokens = tuAvailable && tuTokens != null ? t.totalTokens + fmtNum(tuTokens) : undefined;

        var headerBtn = {
          fontSize: 12, padding: '6px 12px', borderRadius: 8, cursor: 'pointer',
          border: '1px solid ' + C.border, background: C.card, color: C.text,
        };
        var inputStyle = {
          fontSize: 12, padding: '5px 8px', borderRadius: 6,
          border: '1px solid ' + C.border, background: 'transparent', color: C.text,
          minWidth: 0, width: '100%', boxSizing: 'border-box',
        };

        var renderSettingsView = function () {
          if (!draft) {
            return h('div', { style: { padding: 20, color: C.secondary, fontSize: 12 } }, t.loading);
          }
          var updateDraft = function (patch) { setDraft(Object.assign({}, draft, patch)); };
          var updateJudge = function (idx, patch) {
            var list = draft.judges.map(function (j, i) { return i === idx ? Object.assign({}, j, patch) : j; });
            updateDraft({ judges: list });
          };
          var addJudgePreset = function (preset) {
            var id = 'judge-' + (draft.judges.length + 1) + '-' + Date.now().toString(36).slice(-3);
            updateDraft({ judges: draft.judges.concat([Object.assign({ id: id, enabled: true, timeoutMs: '8000' }, preset)]) });
          };
          var moveJudge = function (idx, dir) {
            var target = idx + dir;
            if (target < 0 || target >= draft.judges.length) return;
            var list = draft.judges.slice();
            var tmp = list[idx]; list[idx] = list[target]; list[target] = tmp;
            updateDraft({ judges: list });
          };
          var delJudge = function (idx) {
            updateDraft({ judges: draft.judges.filter(function (_, i) { return i !== idx; }) });
          };
          var updatePrice = function (idx, patch) {
            var list = draft.pricingRows.map(function (r, i) { return i === idx ? Object.assign({}, r, patch) : r; });
            updateDraft({ pricingRows: list });
          };
          var addPriceRow = function () {
            updateDraft({
              pricingRows: draft.pricingRows.concat([{ key: '', currency: draft.currency || 'CNY', input: '', cachedInput: '', cacheWrite: '', output: '' }]),
            });
          };
          var delPriceRow = function (idx) {
            updateDraft({ pricingRows: draft.pricingRows.filter(function (_, i) { return i !== idx; }) });
          };

          return h('div', { style: { display: 'flex', flexDirection: 'column', gap: 12 } },
            // General
            h(SectionCard, { title: t.setGeneral, desc: t.setGeneralDesc },
              h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 10 } },
                h('div', null,
                  h('div', { style: { fontSize: 11.5, color: C.secondary, marginBottom: 4 } }, t.lblLang),
                  h(Seg, {
                    value: draft.language,
                    onChange: function (v) { updateDraft({ language: v }); },
                    options: [{ value: 'zh', label: '中文' }, { value: 'en', label: 'English' }],
                  }),
                ),
                h('div', null,
                  h('div', { style: { fontSize: 11.5, color: C.secondary, marginBottom: 4 } }, t.lblCurrency),
                  h(Seg, {
                    value: draft.currency,
                    onChange: function (v) { updateDraft({ currency: v }); },
                    options: [{ value: 'CNY', label: 'CNY (¥)' }, { value: 'USD', label: 'USD ($)' }],
                  }),
                ),
                h('div', null,
                  h('div', { style: { fontSize: 11.5, color: C.secondary, marginBottom: 4 } }, t.lblFx),
                  h('input', {
                    type: 'number', step: '0.01', style: inputStyle,
                    value: draft.usdToCny,
                    onChange: function (e) { updateDraft({ usdToCny: e.target.value }); },
                  }),
                ),
              ),
            ),

            // Judge models
            h(SectionCard, {
              title: t.setJudges,
              desc: t.setJudgesDesc,
              extra: h('div', { style: { display: 'flex', gap: 6, flexWrap: 'wrap' } },
                h('button', { type: 'button', style: headerBtn, onClick: function () {
                  addJudgePreset({ name: 'OpenRouter Free', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', model: 'google/gemini-2.0-flash-exp:free', apiKey: 'env:OPENROUTER_API_KEY' });
                } }, t.presetOpenRouter),
                h('button', { type: 'button', style: headerBtn, onClick: function () {
                  addJudgePreset({ name: 'DeepSeek', type: 'openai', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-chat', apiKey: 'env:DEEPSEEK_API_KEY' });
                } }, t.presetDeepSeek),
                h('button', { type: 'button', style: headerBtn, onClick: function () {
                  addJudgePreset({ name: 'Ollama', type: 'openai', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5:7b', apiKey: '' });
                } }, t.presetOllama),
                h('button', { type: 'button', style: headerBtn, onClick: function () {
                  addJudgePreset({ name: 'Local Relay', type: 'systemone', baseUrl: 'http://127.0.0.1:3777', model: '', apiKey: '' });
                } }, t.presetRelay),
              ),
            },
              draft.judges.length === 0
                ? h('div', { style: { fontSize: 12, color: C.tertiary, padding: '8px 0' } }, t.noJudges)
                : draft.judges.map(function (j, idx) {
                    var tr = testRes[idx];
                    return h('div', {
                      key: j.id || idx,
                      style: { border: '1px solid ' + C.border, borderRadius: 8, padding: 10, marginBottom: 8, display: 'flex', flexDirection: 'column', gap: 8 },
                    },
                      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
                        h('input', {
                          type: 'checkbox', checked: j.enabled !== false,
                          onChange: function (e) { updateJudge(idx, { enabled: e.target.checked }); },
                        }),
                        h('span', { style: { fontSize: 12, fontWeight: 700 } }, '#' + (idx + 1)),
                        h('select', {
                          value: j.type,
                          onChange: function (e) { updateJudge(idx, { type: e.target.value }); },
                          style: Object.assign({}, inputStyle, { width: 'auto' }),
                        },
                          h('option', { value: 'openai' }, 'OpenAI Compatible'),
                          h('option', { value: 'systemone' }, 'SystemOne Relay'),
                        ),
                        h('input', {
                          placeholder: t.jName, value: j.name,
                          onChange: function (e) { updateJudge(idx, { name: e.target.value }); },
                          style: Object.assign({}, inputStyle, { flex: '1 1 120px', width: 'auto' }),
                        }),
                        h('button', { type: 'button', style: headerBtn, onClick: function () { moveJudge(idx, -1); } }, t.btnUp),
                        h('button', { type: 'button', style: headerBtn, onClick: function () { moveJudge(idx, 1); } }, t.btnDown),
                        h('button', { type: 'button', style: headerBtn, onClick: function () { void testJudge(idx, j); } }, tr && tr.testing ? t.btnTesting : t.btnTest),
                        h('button', { type: 'button', style: Object.assign({}, headerBtn, { color: C.error }), onClick: function () { delJudge(idx); } }, t.btnDel),
                      ),
                      h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(160px, 1fr))', gap: 8 } },
                        h('input', { placeholder: t.jBaseUrl, value: j.baseUrl, onChange: function (e) { updateJudge(idx, { baseUrl: e.target.value }); }, style: inputStyle }),
                        h('input', { placeholder: t.jModel, value: j.model, onChange: function (e) { updateJudge(idx, { model: e.target.value }); }, style: inputStyle }),
                        h('input', { placeholder: t.jApiKey, value: j.apiKey, onChange: function (e) { updateJudge(idx, { apiKey: e.target.value }); }, style: inputStyle }),
                        h('input', { placeholder: t.jTimeout, type: 'number', value: j.timeoutMs, onChange: function (e) { updateJudge(idx, { timeoutMs: e.target.value }); }, style: inputStyle }),
                      ),
                      tr && !tr.testing ? h('div', { style: { fontSize: 11.5, color: tr.ok ? C.success : C.error } },
                        tr.ok ? (t.testOk + ' · ' + (tr.backend || '') + ' (' + (tr.latencyMs || 0) + 'ms)') : (t.testFail + (tr.error || 'error')),
                      ) : null,
                    );
                  }),
            ),

            // Model pricing
            h(SectionCard, {
              title: t.setPricing,
              desc: t.setPricingDesc,
              extra: h('button', { type: 'button', style: headerBtn, onClick: addPriceRow }, t.addPrice),
            },
              draft.pricingRows.length === 0
                ? h('div', { style: { fontSize: 12, color: C.tertiary, padding: '8px 0' } }, t.noPricing)
                : draft.pricingRows.map(function (r, idx) {
                    return h('div', {
                      key: idx,
                      style: { display: 'grid', gridTemplateColumns: '2fr 70px repeat(4, 1fr) auto', gap: 6, marginBottom: 6, alignItems: 'center' },
                    },
                      h('input', { placeholder: t.pModel, value: r.key, onChange: function (e) { updatePrice(idx, { key: e.target.value }); }, style: inputStyle }),
                      h('select', { value: r.currency, onChange: function (e) { updatePrice(idx, { currency: e.target.value }); }, style: inputStyle },
                        h('option', { value: 'CNY' }, 'CNY'),
                        h('option', { value: 'USD' }, 'USD'),
                      ),
                      h('input', { placeholder: t.pIn, type: 'number', step: 'any', value: r.input, onChange: function (e) { updatePrice(idx, { input: e.target.value }); }, style: inputStyle }),
                      h('input', { placeholder: t.pCached, type: 'number', step: 'any', value: r.cachedInput, onChange: function (e) { updatePrice(idx, { cachedInput: e.target.value }); }, style: inputStyle }),
                      h('input', { placeholder: t.pWrite, type: 'number', step: 'any', value: r.cacheWrite, onChange: function (e) { updatePrice(idx, { cacheWrite: e.target.value }); }, style: inputStyle }),
                      h('input', { placeholder: t.pOut, type: 'number', step: 'any', value: r.output, onChange: function (e) { updatePrice(idx, { output: e.target.value }); }, style: inputStyle }),
                      h('button', { type: 'button', style: Object.assign({}, headerBtn, { color: C.error, padding: '4px 8px' }), onClick: function () { delPriceRow(idx); } }, '×'),
                    );
                  }),
            ),

            h('div', { style: { display: 'flex', alignItems: 'center', gap: 10 } },
              h('button', {
                type: 'button',
                onClick: function () { void saveSettings(); },
                style: Object.assign({}, headerBtn, { background: C.accent, color: '#fff', borderColor: C.accent, fontWeight: 600 }),
              }, t.btnSave),
              saveMsg ? h('span', { style: { fontSize: 12, color: saveMsg.ok === false ? C.error : C.success } }, saveMsg.text) : null,
            ),
          );
        };

        return h('div', {
          style: {
            display: 'flex', flexDirection: 'column', gap: 12, color: C.text,
            width: '100%', maxWidth: 'none', flex: '1 1 auto', minHeight: '100%',
            boxSizing: 'border-box',
          },
        },
          // Header
          h('div', { style: { display: 'flex', flexWrap: 'wrap', justifyContent: 'space-between', alignItems: 'center', gap: 10 } },
            h('div', null,
              h('div', { style: { fontSize: 20, fontWeight: 750, letterSpacing: -0.3 } }, t.title),
              h('div', { style: { fontSize: 12, color: C.secondary, marginTop: 3 } }, t.subtitle),
            ),
            h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
              h('span', { style: { fontSize: 12, color: !relay.ok ? C.error : cd > 0 ? C.warn : C.success, fontWeight: 600 } },
                !relay.ok ? t.statusErr : cd > 0 ? t.statusBackup : t.statusOk),
              h('span', { style: { fontSize: 11.5, color: C.tertiary } }, t.updatedAt + timeHM(snap.generatedAt)),
              h('button', { type: 'button', style: headerBtn, onClick: toggleLang }, activeLang === 'en' ? '中文' : 'EN'),
              h('button', {
                type: 'button',
                style: Object.assign({}, headerBtn, tab === 'settings' ? { borderColor: C.accent, color: C.accent } : null),
                onClick: function () { if (tab === 'settings') setTab('overview'); else openSettings(); },
              }, tab === 'settings' ? t.tabOverview : t.tabSettings),
              h('button', { type: 'button', style: headerBtn, onClick: function () { void load(); } }, t.refresh),
            ),
          ),

          tab === 'settings'
            ? renderSettingsView()
            : h(React.Fragment || 'div', null,
                // Controls: time window only
                h('div', {
                  style: {
                    display: 'flex', alignItems: 'center', gap: 10,
                    padding: '8px 12px', borderRadius: C.radius, background: C.card, border: '1px solid ' + C.border,
                  },
                },
                  h('span', { style: { fontSize: 12, color: C.secondary } }, t.timeWindow),
                  h(Seg, {
                    value: win, onChange: setWin,
                    options: [
                      { value: '24h', label: t.w24h },
                      { value: '7d', label: t.w7d },
                      { value: '30d', label: t.w30d },
                      { value: 'all', label: t.wall },
                    ],
                  }),
                ),

                error ? h('div', { style: { fontSize: 12, color: C.error } }, t.refreshFailed + error) : null,

                // 4 KPI cards
                h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(155px, 1fr))', gap: 10, alignItems: 'stretch' } },
                  h(Kpi, {
                    color: C.success,
                    label: t.kpiSaved,
                    value: moneyKnown ? '≈ ' + fmtMoneyFromCny(s.savedCny, activeCurrency, activeFx) : t.noValuation,
                  }),
                  h(Kpi, {
                    color: '#3b82f6',
                    label: t.kpiTrimmed,
                    value: trimRate > 0 ? pct(trimRate, 0) : '0%',
                    sub: t.keptPrefix + pct(Math.max(0, 1 - trimRate), 0) + t.trimmedTimes + fmtNum(applied) + t.timesUnit,
                  }),
                  h(Kpi, {
                    color: '#a78bfa',
                    label: t.kpiEffort,
                    value: topLevel ? t.mostPickedPre + topLevel.level + t.mostPickedPost : t.noRecords,
                    sub: totalEff
                      ? 'low ' + pct(lowShare, 0) + ' · medium ' + pct(midShare, 0) + ' · high ' + pct(highShare, 0) + ' · xhigh/max ' + pct(higherShare, 0)
                      : t.noRoutingRecords,
                  }),
                  h(Kpi, {
                    color: C.warn,
                    label: t.kpiToday,
                    title: t.todayTooltip,
                    value: todayCost,
                    sub: todayTokens,
                  }),
                ),

                // Effort + Trim side by side
                h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 12 } },
                  h(SectionCard, {
                    title: t.secEffort,
                    desc: t.secEffortDesc,
                    extra: h('span', { style: { fontSize: 11.5, color: C.secondary } }, t.totalPre + fmtNum(totalEff) + t.timesUnit),
                  },
                    shownLevels.length === 0
                      ? h('div', { style: { fontSize: 12, color: C.tertiary, padding: '12px 0', textAlign: 'center' } }, t.noPeriodRecords)
                      : shownLevels.map(function (l) {
                          var c = EFFORT_COLORS[l.level] || '#94a3b8';
                          return h('div', { key: l.level, style: { display: 'flex', alignItems: 'center', gap: 10, margin: '10px 0', minWidth: 0 } },
                            h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: 6, flexShrink: 0, minWidth: 64, fontSize: 12.5, fontWeight: 600, color: C.text, whiteSpace: 'nowrap' } },
                              h('span', { style: { display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: c, flexShrink: 0 } }),
                              l.level),
                            h('div', { style: { flex: '1 1 auto', minWidth: 32, height: 16, borderRadius: 5, background: C.track, overflow: 'hidden' } },
                              h('div', { style: { height: '100%', width: ((l.count / maxEffCount) * 100).toFixed(1) + '%', background: c, borderRadius: 5 } }),
                            ),
                            h('span', { style: { flexShrink: 0, textAlign: 'right', fontSize: 12, whiteSpace: 'nowrap', fontVariantNumeric: 'tabular-nums' } },
                              h('b', null, fmtNum(l.count)), h('span', { style: { color: C.tertiary, marginLeft: 5, fontSize: 11 } }, pct(l.share, 1)),
                            ),
                          );
                        }),
                  ),
                  h(SectionCard, {
                    title: t.secTrim,
                    desc: t.secTrimDesc,
                    extra: h('span', { style: { fontSize: 11.5, color: C.success } }, t.totalTrimPre + fmtNum(applied) + t.timesUnit),
                  },
                    h('div', { style: { fontSize: 30, fontWeight: 700, letterSpacing: -0.5, lineHeight: 1.2, color: trimRate > 0 ? C.success : C.text } },
                      trimRate > 0 ? t.savedPre + pct(trimRate, 0) : t.noTrim),
                    h('div', { style: { fontSize: 12, color: C.secondary, marginTop: 4, marginBottom: 14 } },
                      trimRate > 0 ? t.trimDescPre + pct(trimRate, 0) : t.noTrimPeriod),
                    h('div', { style: { display: 'flex', height: 14, borderRadius: 7, overflow: 'hidden', background: C.track } },
                      h('div', { style: { width: Math.max(0, Math.min(100, (1 - trimRate) * 100)).toFixed(1) + '%', background: 'rgba(148,163,184,0.55)' } }),
                      h('div', { style: { width: Math.max(0, Math.min(100, trimRate * 100)).toFixed(1) + '%', background: C.success } }),
                    ),
                    h('div', { style: { display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: C.secondary, marginTop: 6 } },
                      h('span', null, t.keptPrefix + pct(Math.max(0, 1 - trimRate), 0)),
                      h('span', null, t.savedPre + pct(trimRate, 0)),
                    ),
                  ),
                ),

                // Trend
                h(SectionCard, {
                  title: t.secTrend,
                  desc: t.secTrendDesc,
                }, h(SimpleTrend, { trends: snap.trends, t: t })),
              ),
        );
      }

      function JevSectionIcon(props) {
        var size = (props && props.size) || 16;
        return h('svg', {
          width: size, height: size, viewBox: '0 0 16 16', fill: 'none', 'aria-hidden': 'true',
        },
          h('rect', { x: 2, y: 8.5, width: 3, height: 5.5, rx: 1, fill: 'currentColor', opacity: 0.7 }),
          h('rect', { x: 6.5, y: 5, width: 3, height: 9, rx: 1, fill: 'currentColor', opacity: 0.85 }),
          h('rect', { x: 11, y: 2, width: 3, height: 12, rx: 1, fill: 'currentColor' }),
        );
      }

      function JevConversationView(props) {
        return h('div', {
          style: {
            flex: '1 1 auto', minHeight: 0, width: '100%', maxWidth: 'none', height: '100%',
            display: 'flex', flexDirection: 'column', color: C.text, background: 'transparent',
          },
        },
          h('div', {
            style: {
              flex: '1 1 auto', minHeight: 0, overflowY: 'auto', overflowX: 'hidden',
              padding: '14px 18px 14px', boxSizing: 'border-box',
            },
          }, h(JevDashboardPanel, props || {})),
        );
      }

      return {
        JevDashboardPanel: JevDashboardPanel,
        JevConversationView: JevConversationView,
        JevSectionIcon: JevSectionIcon,
      };
    }

    function apply(ctx) {
      var run = function (scope) {
        var react;
        try {
          react = require('react');
        } catch (error) {
          console.error('[dsh-jev-suite] react unavailable, dashboard UI skipped: ' + error);
          return;
        }
        var ui = createPanel(react);
        if (typeof scope.slots.inject === 'function') {
          scope.slots.inject('settings.section', function () {
            return scope.slots.register(
              { name: 'settings.section', id: 'jev-dashboard', order: 65, label: function () { return 'JEV 看板'; } },
              ui.JevDashboardPanel,
            );
          });
          scope.slots.inject('settings.section.icon', function () {
            return scope.slots.register(
              { name: 'settings.section.icon', id: 'jev-dashboard', label: function () { return 'JEV 看板'; } },
              ui.JevSectionIcon,
            );
          });
          scope.slots.inject('plugins.bundle.config', function () {
            return scope.slots.register(
              { name: 'plugins.bundle.config', key: 'dsh-jev-suite' },
              ui.JevDashboardPanel,
            );
          });
          scope.slots.inject('conversation.view', function () {
            return scope.slots.register(
              { name: 'conversation.view', id: 'jev-dashboard', order: 50, label: function () { return 'JEV 看板'; } },
              ui.JevConversationView,
            );
          });
        } else {
          scope.slots.register({ name: 'settings.section', id: 'jev-dashboard', order: 65, label: function () { return 'JEV 看板'; } }, ui.JevDashboardPanel);
          scope.slots.register({ name: 'settings.section.icon', id: 'jev-dashboard', label: function () { return 'JEV 看板'; } }, ui.JevSectionIcon);
          scope.slots.register({ name: 'plugins.bundle.config', key: 'dsh-jev-suite' }, ui.JevDashboardPanel);
          scope.slots.register({ name: 'conversation.view', id: 'jev-dashboard', order: 50, label: function () { return 'JEV 看板'; } }, ui.JevConversationView);
        }
      };
      if (typeof ctx.inject === 'function') {
        ctx.inject(['slots'], run);
      } else {
        run(ctx);
      }
    }

    exports.apply = apply;
    exports.inject = ['slots'];
    exports.__test = {
      ROUTE_BASE: ROUTE_BASE,
      EFFORT_COLORS: EFFORT_COLORS,
      MODULE_LABELS: MODULE_LABELS,
      MODULE_LABELS_EN: MODULE_LABELS_EN,
      createPanel: createPanel,
    };
    return module.exports;
  },
});
