const $ = (selector) => document.querySelector(selector);
const $$ = (selector) => [...document.querySelectorAll(selector)];

const elements = {
  form: $("#config-form"),
  provider: $("#provider"),
  baseUrl: $("#base-url"),
  apiKey: $("#api-key"),
  toggleKey: $("#toggle-key"),
  loadModels: $("#load-models"),
  providersFile: $("#providers-file"),
  configuredProviders: $("#configured-providers"),
  reloadConfig: $("#reload-config"),
  runConfig: $("#run-config"),
  cancelAuto: $("#cancel-auto"),
  configAutoState: $("#config-auto-state"),
  modelStatus: $("#model-status"),
  modelPicker: $("#model-picker"),
  modelList: $("#model-list"),
  modelSearch: $("#model-search"),
  manualModels: $("#manual-models"),
  selectVisible: $("#select-visible"),
  clearModels: $("#clear-models"),
  repetitions: $("#repetitions"),
  maxTokens: $("#max-tokens"),
  timeout: $("#timeout"),
  runButton: $("#run-test"),
  cancelButton: $("#cancel-test"),
  runState: $("#run-state"),
  progressWrap: $("#progress-wrap"),
  progressLabel: $("#progress-label"),
  progressCount: $("#progress-count"),
  progressBar: $("#progress-bar"),
  liveResults: $("#live-results"),
  historyResults: $("#history-results"),
  historySeries: $("#history-series"),
  historyTitle: $("#history-title"),
  historyChart: $("#history-chart"),
  chartEmpty: $("#chart-empty"),
  chartSampleCount: $("#chart-sample-count"),
  compareA: $("#compare-a"),
  compareB: $("#compare-b"),
  comparisonGrid: $("#comparison-grid"),
  comparisonSummary: $("#comparison-summary"),
  toast: $("#toast"),
};

const state = {
  discoveredModels: [],
  selectedModels: new Set(),
  history: [],
  current: [],
  controller: null,
  providerConfig: null,
  autoPollTimer: null,
  autoRunning: false,
  toastTimer: null,
};

function showToast(message, type = "info") {
  clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.className = `toast show${type === "error" ? " error" : ""}`;
  state.toastTimer = setTimeout(() => (elements.toast.className = "toast"), 3600);
}

async function api(path, options) {
  const response = await fetch(path, options);
  const text = await response.text();
  let payload;
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { error: text || `HTTP ${response.status}` };
  }
  if (!response.ok) {
    const error = new Error(payload.error || `HTTP ${response.status}`);
    error.payload = payload;
    throw error;
  }
  return payload;
}

function parseManualModels() {
  return [...new Set(elements.manualModels.value.split(/[\n,]/).map((value) => value.trim()).filter(Boolean))];
}

function allModels() {
  return [...new Set([...state.discoveredModels, ...parseManualModels()])].sort((a, b) => a.localeCompare(b));
}

function renderModels({ selectNew = false } = {}) {
  const models = allModels();
  const query = elements.modelSearch.value.trim().toLowerCase();
  if (selectNew) models.forEach((model) => state.selectedModels.add(model));
  for (const selected of state.selectedModels) {
    if (!models.includes(selected)) state.selectedModels.delete(selected);
  }
  const visible = models.filter((model) => model.toLowerCase().includes(query));
  elements.modelList.replaceChildren();
  for (const model of visible) {
    const label = document.createElement("label");
    label.className = "model-option";
    label.title = model;
    const checkbox = document.createElement("input");
    checkbox.type = "checkbox";
    checkbox.checked = state.selectedModels.has(model);
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) state.selectedModels.add(model);
      else state.selectedModels.delete(model);
      updateModelStatus();
    });
    const name = document.createElement("span");
    name.textContent = model;
    label.append(checkbox, name);
    elements.modelList.append(label);
  }
  elements.modelPicker.classList.toggle("hidden", models.length === 0);
  updateModelStatus();
}

function updateModelStatus(message) {
  if (message) {
    elements.modelStatus.textContent = message;
    return;
  }
  const total = allModels().length;
  elements.modelStatus.textContent = total ? `${total} 个可用 · 已选 ${state.selectedModels.size}` : "尚未获取模型";
}

function saveSettings() {
  localStorage.setItem(
    "pulsebench-settings",
    JSON.stringify({
      provider: elements.provider.value,
      baseUrl: elements.baseUrl.value,
      manualModels: elements.manualModels.value,
      repetitions: elements.repetitions.value,
      maxTokens: elements.maxTokens.value,
      timeout: elements.timeout.value,
    }),
  );
}

function restoreSettings() {
  try {
    const settings = JSON.parse(localStorage.getItem("pulsebench-settings") || "{}");
    if (settings.provider) elements.provider.value = settings.provider;
    if (settings.baseUrl) elements.baseUrl.value = settings.baseUrl;
    if (settings.manualModels) elements.manualModels.value = settings.manualModels;
    if (settings.repetitions) elements.repetitions.value = settings.repetitions;
    if (settings.maxTokens) elements.maxTokens.value = settings.maxTokens;
    if (settings.timeout) elements.timeout.value = settings.timeout;
    renderModels({ selectNew: true });
  } catch {
    // Ignore malformed browser settings; benchmark data is stored server-side.
  }
}

function mean(values) {
  const finite = values.map(Number).filter(Number.isFinite);
  return finite.length ? finite.reduce((sum, value) => sum + value, 0) / finite.length : null;
}

function median(values) {
  const finite = values.map(Number).filter(Number.isFinite).sort((a, b) => a - b);
  if (!finite.length) return null;
  const mid = Math.floor(finite.length / 2);
  return finite.length % 2 ? finite[mid] : (finite[mid - 1] + finite[mid]) / 2;
}

function formatMs(value) {
  if (value == null || value === "") return "—";
  if (!Number.isFinite(Number(value))) return "—";
  return Number(value) >= 1000 ? `${(Number(value) / 1000).toFixed(2)} s` : `${Math.round(Number(value))} ms`;
}

function formatNumber(value, digits = 1) {
  if (value == null || value === "") return "—";
  return Number.isFinite(Number(value)) ? Number(value).toFixed(digits) : "—";
}

function formatTime(iso) {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(new Date(iso));
}

function addCell(row, content, className) {
  const cell = document.createElement("td");
  if (className) cell.className = className;
  if (content instanceof Node) cell.append(content);
  else cell.textContent = content;
  row.append(cell);
  return cell;
}

function modelCell(run) {
  const wrap = document.createElement("div");
  wrap.className = "model-cell";
  const model = document.createElement("strong");
  model.textContent = run.model;
  const provider = document.createElement("small");
  provider.textContent = `${run.provider} · 第 ${run.iteration || 1} 次`;
  wrap.append(model, provider);
  return wrap;
}

function statusElement(status, error) {
  const span = document.createElement("span");
  span.className = `status ${status}`;
  span.textContent = status === "success" ? "成功" : status === "error" ? "失败" : "等待";
  if (error) span.title = error;
  return span;
}

function renderLive() {
  elements.liveResults.replaceChildren();
  if (!state.current.length) {
    const row = document.createElement("tr");
    row.className = "empty-row";
    const cell = addCell(row, "选择模型后开始测试，结果会逐条出现");
    cell.colSpan = 8;
    elements.liveResults.append(row);
  } else {
    for (const run of state.current) {
      const row = document.createElement("tr");
      addCell(row, modelCell(run));
      addCell(row, statusElement(run.status, run.error));
      addCell(row, formatMs(run.metrics?.ttftMs));
      addCell(row, formatNumber(run.metrics?.tokensPerSecond));
      addCell(row, formatNumber(run.metrics?.msPerToken));
      addCell(row, formatMs(run.metrics?.totalMs));
      const tokenCell = document.createElement("span");
      tokenCell.textContent = run.metrics?.outputTokens ?? "—";
      if (run.metrics?.tokenCountSource === "estimated") {
        const mark = document.createElement("sup");
        mark.className = "estimated";
        mark.textContent = "≈";
        tokenCell.append(mark);
      }
      addCell(row, tokenCell);
      addCell(row, Number.isFinite(run.quality?.score) ? `${run.quality.score}` : "—");
      if (run.id && run.status !== "pending") row.addEventListener("click", () => openRunDetail(run.id));
      elements.liveResults.append(row);
    }
  }

  const successful = state.current.filter((run) => run.status === "success");
  $("#kpi-ttft").textContent = formatMs(mean(successful.map((run) => run.metrics?.ttftMs)));
  $("#kpi-tps").textContent = formatNumber(mean(successful.map((run) => run.metrics?.tokensPerSecond)));
  $("#kpi-mpt").textContent = formatNumber(mean(successful.map((run) => run.metrics?.msPerToken)));
  const score = mean(successful.map((run) => run.quality?.score));
  $("#kpi-score").textContent = score == null ? "—" : `${Math.round(score)} / 100`;
}

function setRunning(running) {
  elements.runButton.disabled = running;
  elements.loadModels.disabled = running;
  elements.cancelButton.classList.toggle("hidden", !running);
  elements.runButton.classList.toggle("hidden", running);
  elements.runState.className = `run-state ${running ? "running" : state.current.length ? "done" : "idle"}`;
  elements.runState.querySelector("b").textContent = running ? "测试进行中" : state.current.length ? "批次已结束" : "等待测试";
}

function renderProviderConfig(config) {
  state.providerConfig = config;
  elements.providersFile.textContent = config.filePath;
  elements.configuredProviders.replaceChildren();
  if (!config.providers.length) {
    const empty = document.createElement("span");
    empty.className = "muted";
    empty.textContent = "没有启用的配置，请编辑 providers.md";
    elements.configuredProviders.append(empty);
  }
  for (const provider of config.providers) {
    const card = document.createElement("article");
    card.className = "provider-config-item";
    const head = document.createElement("div");
    const name = document.createElement("strong");
    name.textContent = provider.name;
    const key = document.createElement("span");
    key.className = "key-state";
    key.textContent = provider.apiKeyConfigured ? "KEY ✓" : "NO KEY";
    head.append(name, key);
    const url = document.createElement("code");
    url.textContent = provider.url;
    url.title = provider.url;
    const models = document.createElement("div");
    models.className = "provider-models";
    const modelList = provider.models === "auto" ? ["自动发现全部模型"] : provider.models;
    for (const model of modelList) {
      const chip = document.createElement("span");
      chip.textContent = model;
      models.append(chip);
    }
    card.append(head, url, models);
    elements.configuredProviders.append(card);
  }
  const settings = config.settings;
  elements.configAutoState.textContent = `${config.providers.length} 个 URL · 每模型 ${settings.repetitions} 次 · ${settings.maxTokens} max tokens · ${settings.autoTest ? "打开页面自动测试" : "仅手动触发"}`;
  elements.runConfig.disabled = config.providers.length === 0;
}

async function loadProviderConfig({ notify = false } = {}) {
  elements.reloadConfig.disabled = true;
  try {
    const config = await api("/api/config");
    renderProviderConfig(config);
    if (notify) showToast(`已读取 ${config.providers.length} 个 URL 配置`);
    return config;
  } catch (error) {
    elements.configAutoState.textContent = `配置读取失败：${error.message}`;
    showToast(error.message, "error");
    return null;
  } finally {
    elements.reloadConfig.disabled = false;
  }
}

function autoBatchIsRunning(batch) {
  return batch && ["queued", "discovering", "running"].includes(batch.status);
}

function applyAutoBatch(batch) {
  if (!batch) return;
  const discoveryRows = (batch.discoveryErrors || []).map((item) => ({
    provider: item.provider,
    model: "（模型发现）",
    iteration: 1,
    status: "error",
    error: item.error,
    metrics: {},
  }));
  state.current = [...(batch.runs || []), ...discoveryRows];
  renderLive();
  const running = autoBatchIsRunning(batch);
  state.autoRunning = running;
  elements.runConfig.disabled = running;
  elements.reloadConfig.disabled = running;
  elements.runButton.disabled = running;
  elements.cancelAuto.classList.toggle("hidden", !running);
  elements.progressWrap.classList.toggle("hidden", !running && !batch.completed);
  elements.progressLabel.textContent = batch.currentLabel || ({ completed: "文件批次完成", cancelled: "文件批次已取消", error: "文件批次失败" }[batch.status] || batch.status);
  elements.progressCount.textContent = `${batch.completed} / ${batch.total}`;
  elements.progressBar.style.width = `${batch.total ? (batch.completed / batch.total) * 100 : 0}%`;
  elements.runState.className = `run-state ${running ? "running" : "done"}`;
  elements.runState.querySelector("b").textContent = running ? "自动批量测试" : batch.status === "completed" ? "自动批次完成" : "自动批次已停止";
  elements.configAutoState.textContent = running
    ? `${batch.currentLabel} · ${batch.completed}/${batch.total}`
    : `${batch.status === "completed" ? "测试完成" : "测试停止"} · 成功/失败记录 ${batch.runs.length} 条`;
}

async function pollAutoBatch() {
  clearTimeout(state.autoPollTimer);
  try {
    const { batch } = await api("/api/auto-run/status");
    applyAutoBatch(batch);
    if (autoBatchIsRunning(batch)) {
      state.autoPollTimer = setTimeout(pollAutoBatch, 650);
    } else {
      await loadHistory();
      if (batch?.discoveryErrors?.length) {
        showToast(`${batch.discoveryErrors.length} 个 URL 获取模型失败，可查看服务返回或改为显式 models`, "error");
      }
    }
  } catch (error) {
    state.autoRunning = false;
    showToast(`读取批次状态失败：${error.message}`, "error");
  }
}

async function startConfiguredBatch({ automatic = false } = {}) {
  if (state.autoRunning) return;
  elements.runConfig.disabled = true;
  elements.configAutoState.textContent = automatic ? "页面已打开，正在启动自动测试…" : "正在启动全部 URL…";
  try {
    const { batch } = await api("/api/auto-run", { method: "POST" });
    applyAutoBatch(batch);
    await pollAutoBatch();
  } catch (error) {
    elements.runConfig.disabled = false;
    elements.configAutoState.textContent = `未启动：${error.message}`;
    if (!automatic || state.providerConfig?.providers?.length) showToast(error.message, "error");
  }
}

async function loadModelList() {
  const baseUrl = elements.baseUrl.value.trim();
  if (!baseUrl) return showToast("请先填写 API URL", "error");
  elements.loadModels.disabled = true;
  updateModelStatus("正在连接…");
  try {
    const payload = await api("/api/models", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ baseUrl, apiKey: elements.apiKey.value, timeoutMs: 20000 }),
    });
    state.discoveredModels = payload.models;
    state.selectedModels = new Set(allModels());
    renderModels();
    showToast(`已获取 ${payload.models.length} 个模型`);
    saveSettings();
  } catch (error) {
    updateModelStatus("连接失败，可手动填写模型");
    showToast(error.message, "error");
  } finally {
    elements.loadModels.disabled = false;
  }
}

async function runBenchmarks(event) {
  event.preventDefault();
  if (state.autoRunning) return showToast("文件批次正在运行，请等待或先取消", "error");
  const manual = parseManualModels();
  if (!state.selectedModels.size && manual.length) manual.forEach((model) => state.selectedModels.add(model));
  const models = [...state.selectedModels];
  const provider = elements.provider.value.trim();
  const baseUrl = elements.baseUrl.value.trim();
  if (!provider || !baseUrl) return showToast("请填写提供商名称和 API URL", "error");
  if (!models.length) return showToast("请至少选择或手动填写一个模型 ID", "error");

  saveSettings();
  const repetitions = Math.min(10, Math.max(1, Number(elements.repetitions.value) || 1));
  const maxTokens = Math.min(4096, Math.max(64, Number(elements.maxTokens.value) || 800));
  const timeoutMs = Math.min(600, Math.max(5, Number(elements.timeout.value) || 180)) * 1000;
  const jobs = [];
  for (let iteration = 1; iteration <= repetitions; iteration += 1) {
    const ordered = iteration % 2 === 0 ? [...models].reverse() : models;
    for (const model of ordered) jobs.push({ model, iteration });
  }
  const batchId = globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random()}`;
  state.current = jobs.map((job) => ({ ...job, provider, status: "pending", metrics: {} }));
  renderLive();
  setRunning(true);
  elements.progressWrap.classList.remove("hidden");
  elements.progressBar.style.width = "0%";
  state.controller = new AbortController();

  let completed = 0;
  for (let index = 0; index < jobs.length; index += 1) {
    if (state.controller.signal.aborted) break;
    const job = jobs[index];
    elements.progressLabel.textContent = `正在测试 ${provider} / ${job.model}`;
    elements.progressCount.textContent = `${completed} / ${jobs.length}`;
    try {
      const payload = await api("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: state.controller.signal,
        body: JSON.stringify({
          provider,
          baseUrl,
          apiKey: elements.apiKey.value,
          model: job.model,
          iteration: job.iteration,
          batchId,
          maxTokens,
          timeoutMs,
        }),
      });
      state.current[index] = payload.run;
    } catch (error) {
      if (error.name === "AbortError") break;
      state.current[index] = error.payload?.run || { ...state.current[index], status: "error", error: error.message };
    }
    completed += 1;
    elements.progressCount.textContent = `${completed} / ${jobs.length}`;
    elements.progressBar.style.width = `${(completed / jobs.length) * 100}%`;
    renderLive();
  }

  const cancelled = state.controller.signal.aborted;
  state.controller = null;
  setRunning(false);
  elements.progressLabel.textContent = cancelled ? "批次已取消" : "批次完成";
  elements.progressCount.textContent = `${completed} / ${jobs.length}`;
  await loadHistory();
  showToast(cancelled ? "已取消；服务端收到的测试仍会保存" : `测试完成：${completed} 个请求`);
}

function pairKey(run) {
  return JSON.stringify([run.provider, run.model]);
}

function parsePair(key) {
  try {
    return JSON.parse(key);
  } catch {
    return ["", ""];
  }
}

function pairLabel(key) {
  const [provider, model] = parsePair(key);
  return `${provider} / ${model}`;
}

function availablePairs() {
  const seen = new Set();
  for (const run of state.history) seen.add(pairKey(run));
  return [...seen].sort((a, b) => pairLabel(a).localeCompare(pairLabel(b)));
}

function populateSelect(select, pairs, { all = false, previous = "" } = {}) {
  select.replaceChildren();
  if (all) {
    const option = document.createElement("option");
    option.value = "";
    option.textContent = "全部模型";
    select.append(option);
  }
  for (const key of pairs) {
    const option = document.createElement("option");
    option.value = key;
    option.textContent = pairLabel(key);
    select.append(option);
  }
  if ([...select.options].some((option) => option.value === previous)) select.value = previous;
}

async function loadHistory() {
  try {
    const payload = await api("/api/runs");
    state.history = payload.runs;
    $("#history-count").textContent = state.history.length;
    const pairs = availablePairs();
    const oldHistory = elements.historySeries.value;
    const oldA = elements.compareA.value;
    const oldB = elements.compareB.value;
    populateSelect(elements.historySeries, pairs, { all: true, previous: oldHistory });
    populateSelect(elements.compareA, pairs, { previous: oldA });
    populateSelect(elements.compareB, pairs, { previous: oldB });
    if (!oldHistory && pairs.length) elements.historySeries.value = pairs[0];
    if (!oldA && pairs.length) elements.compareA.value = pairs[0];
    if (!oldB && pairs.length > 1) elements.compareB.value = pairs[1];
    renderHistory();
    renderComparison();
  } catch (error) {
    showToast(`读取历史失败：${error.message}`, "error");
  }
}

function selectedHistory() {
  const key = elements.historySeries.value;
  return key ? state.history.filter((run) => pairKey(run) === key) : state.history;
}

function renderHistory() {
  const key = elements.historySeries.value;
  const runs = selectedHistory();
  elements.historyTitle.textContent = key ? `${pairLabel(key)} 的历史表现` : "全部提供商与模型的最近记录";
  elements.historyResults.replaceChildren();
  if (!runs.length) {
    const row = document.createElement("tr");
    row.className = "empty-row";
    const cell = addCell(row, "还没有测试记录");
    cell.colSpan = 6;
    elements.historyResults.append(row);
  } else {
    for (const run of runs.slice(0, 100)) {
      const row = document.createElement("tr");
      addCell(row, formatTime(run.startedAt));
      addCell(row, modelCell({ ...run, iteration: run.iteration || 1 }));
      addCell(row, run.status === "success" ? formatMs(run.metrics?.ttftMs) : "失败");
      addCell(row, formatNumber(run.metrics?.tokensPerSecond));
      addCell(row, Number.isFinite(run.quality?.score) ? String(run.quality.score) : "—");
      const button = document.createElement("button");
      button.className = "detail-link";
      button.textContent = "详情 ↗";
      button.addEventListener("click", (event) => {
        event.stopPropagation();
        openRunDetail(run.id);
      });
      addCell(row, button);
      row.addEventListener("click", () => openRunDetail(run.id));
      elements.historyResults.append(row);
    }
  }
  renderChart(runs.filter((run) => run.status === "success"));
}

function renderChart(inputRuns) {
  const runs = inputRuns.slice(0, 30).reverse();
  elements.chartSampleCount.textContent = `${runs.length} 次成功测试`;
  elements.historyChart.replaceChildren();
  elements.chartEmpty.classList.toggle("hidden", runs.length > 0);
  if (!runs.length) return;

  const width = 900;
  const height = 280;
  const left = 44;
  const right = 44;
  const top = 20;
  const bottom = 35;
  const chartWidth = width - left - right;
  const chartHeight = height - top - bottom;
  const ttft = runs.map((run) => Number(run.metrics?.ttftMs) || 0);
  const tps = runs.map((run) => Number(run.metrics?.tokensPerSecond) || 0);
  const maxTtft = Math.max(...ttft, 1) * 1.1;
  const maxTps = Math.max(...tps, 1) * 1.1;
  const x = (index) => left + (runs.length === 1 ? chartWidth / 2 : (index / (runs.length - 1)) * chartWidth);
  const y = (value, max) => top + chartHeight - (value / max) * chartHeight;
  const svgNs = "http://www.w3.org/2000/svg";

  for (let line = 0; line <= 4; line += 1) {
    const yPos = top + (line / 4) * chartHeight;
    const grid = document.createElementNS(svgNs, "line");
    grid.setAttribute("x1", left);
    grid.setAttribute("x2", width - right);
    grid.setAttribute("y1", yPos);
    grid.setAttribute("y2", yPos);
    grid.setAttribute("stroke", "rgba(225,239,225,.08)");
    elements.historyChart.append(grid);
  }

  const addSeries = (values, max, color) => {
    const path = document.createElementNS(svgNs, "polyline");
    path.setAttribute("points", values.map((value, index) => `${x(index)},${y(value, max)}`).join(" "));
    path.setAttribute("fill", "none");
    path.setAttribute("stroke", color);
    path.setAttribute("stroke-width", "2.5");
    path.setAttribute("stroke-linejoin", "round");
    path.setAttribute("stroke-linecap", "round");
    elements.historyChart.append(path);
    values.forEach((value, index) => {
      const dot = document.createElementNS(svgNs, "circle");
      dot.setAttribute("cx", x(index));
      dot.setAttribute("cy", y(value, max));
      dot.setAttribute("r", "3.5");
      dot.setAttribute("fill", "#0b0d0e");
      dot.setAttribute("stroke", color);
      dot.setAttribute("stroke-width", "2");
      const title = document.createElementNS(svgNs, "title");
      title.textContent = `${formatTime(runs[index].startedAt)} · ${value.toFixed(1)}`;
      dot.append(title);
      elements.historyChart.append(dot);
    });
  };
  addSeries(ttft, maxTtft, "#b8f56a");
  addSeries(tps, maxTps, "#7fdde2");

  const labels = [
    { x: 5, y: 18, text: `${Math.round(maxTtft)} ms`, fill: "#8e9990" },
    { x: width - 5, y: 18, text: `${maxTps.toFixed(1)} t/s`, fill: "#8e9990", anchor: "end" },
    { x: left, y: height - 7, text: formatTime(runs[0].startedAt), fill: "#687169" },
    { x: width - right, y: height - 7, text: formatTime(runs.at(-1).startedAt), fill: "#687169", anchor: "end" },
  ];
  for (const label of labels) {
    const text = document.createElementNS(svgNs, "text");
    text.setAttribute("x", label.x);
    text.setAttribute("y", label.y);
    text.setAttribute("fill", label.fill);
    text.setAttribute("font-size", "9");
    text.setAttribute("font-family", "monospace");
    if (label.anchor) text.setAttribute("text-anchor", label.anchor);
    text.textContent = label.text;
    elements.historyChart.append(text);
  }
}

function aggregate(key) {
  const runs = state.history.filter((run) => pairKey(run) === key && run.status === "success");
  return {
    runs,
    ttft: median(runs.map((run) => run.metrics?.ttftMs)),
    tps: median(runs.map((run) => run.metrics?.tokensPerSecond)),
    mpt: median(runs.map((run) => run.metrics?.msPerToken)),
    total: median(runs.map((run) => run.metrics?.totalMs)),
    score: mean(runs.map((run) => run.quality?.score)),
  };
}

function comparisonCard(label, a, b, format, lowerIsBetter) {
  const card = document.createElement("article");
  card.className = "comparison-card";
  const title = document.createElement("span");
  title.textContent = label;
  const values = document.createElement("div");
  values.className = "comparison-values";
  const aWrap = document.createElement("div");
  const bWrap = document.createElement("div");
  const aName = document.createElement("small");
  const bName = document.createElement("small");
  aName.textContent = "A";
  bName.textContent = "B";
  const aValue = document.createElement("strong");
  const bValue = document.createElement("strong");
  aValue.textContent = format(a);
  bValue.textContent = format(b);
  aWrap.append(aName, aValue);
  bWrap.append(bName, bValue);
  values.append(aWrap, bWrap);
  const delta = document.createElement("div");
  delta.className = "comparison-delta";
  if (Number.isFinite(a) && Number.isFinite(b) && b !== 0) {
    const improvement = (lowerIsBetter ? (b - a) / b : (a - b) / b) * 100;
    delta.classList.add(improvement >= 0 ? "good" : "bad");
    delta.textContent = `A ${improvement >= 0 ? "领先" : "落后"} ${Math.abs(improvement).toFixed(1)}%`;
  } else {
    delta.textContent = "数据不足";
  }
  card.append(title, values, delta);
  return card;
}

function renderComparison() {
  const keyA = elements.compareA.value;
  const keyB = elements.compareB.value;
  elements.comparisonGrid.replaceChildren();
  elements.comparisonSummary.textContent = "";
  if (!keyA || !keyB || keyA === keyB) {
    const empty = document.createElement("div");
    empty.className = "comparison-empty";
    empty.textContent = keyA === keyB && keyA ? "请选择两个不同的对比项" : "至少需要两个不同的提供商 / 模型组合";
    elements.comparisonGrid.append(empty);
    return;
  }

  const a = aggregate(keyA);
  const b = aggregate(keyB);
  elements.comparisonGrid.append(
    comparisonCard("首 Token · 中位数", a.ttft, b.ttft, formatMs, true),
    comparisonCard("Token/s · 中位数", a.tps, b.tps, (value) => formatNumber(value), false),
    comparisonCard("每 Token 耗时 · 中位数", a.mpt, b.mpt, (value) => `${formatNumber(value)} ms`, true),
    comparisonCard("静态得分 · 平均", a.score, b.score, (value) => (Number.isFinite(value) ? `${Math.round(value)} / 100` : "—"), false),
  );
  const ttftDelta = Number.isFinite(a.ttft) && Number.isFinite(b.ttft) && b.ttft ? ((b.ttft - a.ttft) / b.ttft) * 100 : null;
  const tpsDelta = Number.isFinite(a.tps) && Number.isFinite(b.tps) && b.tps ? ((a.tps - b.tps) / b.tps) * 100 : null;
  const [providerA, modelA] = parsePair(keyA);
  const [providerB, modelB] = parsePair(keyB);
  const ttftText = ttftDelta == null ? "TTFT 数据不足" : `TTFT ${ttftDelta >= 0 ? "快" : "慢"} ${Math.abs(ttftDelta).toFixed(1)}%`;
  const tpsText = tpsDelta == null ? "速度数据不足" : `输出速度${tpsDelta >= 0 ? "高" : "低"} ${Math.abs(tpsDelta).toFixed(1)}%`;
  elements.comparisonSummary.textContent = `${providerA} 的 ${modelA}（${a.runs.length} 次）相比 ${providerB} 的 ${modelB}（${b.runs.length} 次）：${ttftText}，${tpsText}。聚合采用中位数以降低偶发网络抖动影响。`;
}

async function openRunDetail(id) {
  try {
    const { run } = await api(`/api/runs/${encodeURIComponent(id)}`);
    $("#detail-title").textContent = `${run.provider} / ${run.model}`;
    const values = [
      ["TTFT", formatMs(run.metrics?.ttftMs)],
      ["Token/s", formatNumber(run.metrics?.tokensPerSecond)],
      ["ms/Token", formatNumber(run.metrics?.msPerToken)],
      ["总耗时", formatMs(run.metrics?.totalMs)],
      ["输出 Token", `${run.metrics?.outputTokens ?? "—"}${run.metrics?.tokenCountSource === "estimated" ? "（估算）" : ""}`],
      ["首可见内容", formatMs(run.metrics?.firstContentMs)],
      ["流片段", String(run.metrics?.streamChunks ?? "—")],
      ["完成原因", run.finishReason || "—"],
    ];
    const metrics = $("#detail-metrics");
    metrics.replaceChildren();
    for (const [label, value] of values) {
      const item = document.createElement("div");
      const name = document.createElement("span");
      const number = document.createElement("b");
      name.textContent = label;
      number.textContent = value;
      item.append(name, number);
      metrics.append(item);
    }
    const checks = $("#detail-checks");
    checks.replaceChildren();
    for (const check of run.quality?.checks || []) {
      const item = document.createElement("span");
      item.className = `check-item${check.passed ? " pass" : ""}`;
      item.textContent = `${check.passed ? "✓" : "×"} ${check.label} (+${check.points})`;
      checks.append(item);
    }
    if (run.error && !run.outputText) $("#detail-output").textContent = `请求失败：${run.error}`;
    else $("#detail-output").textContent = run.outputText || "（没有可见文本输出）";
    $("#reasoning-wrap").classList.toggle("hidden", !run.reasoningText);
    $("#detail-reasoning").textContent = run.reasoningText || "";
    $("#run-dialog").showModal();
  } catch (error) {
    showToast(error.message, "error");
  }
}

async function init() {
  restoreSettings();
  renderLive();
  try {
    const [health, prompt] = await Promise.all([api("/api/health"), api("/api/prompt")]);
    $("#prompt-version").textContent = `${health.promptVersion} · ${health.promptHash}`;
    $("#data-directory").textContent = health.dataDirectory;
    $("#system-prompt").textContent = prompt.system;
    $("#user-prompt").textContent = prompt.user;
    $("#prompt-meta").textContent = `${prompt.version} · SHA-256 ${prompt.hash}`;
  } catch (error) {
    showToast(error.message, "error");
  }
  await loadHistory();
  const config = await loadProviderConfig();
  if (config?.settings?.autoTest && config.providers.length) {
    startConfiguredBatch({ automatic: true });
  }
}

elements.toggleKey.addEventListener("click", () => {
  const hidden = elements.apiKey.type === "password";
  elements.apiKey.type = hidden ? "text" : "password";
  elements.toggleKey.textContent = hidden ? "隐藏" : "显示";
});
elements.loadModels.addEventListener("click", loadModelList);
elements.reloadConfig.addEventListener("click", () => loadProviderConfig({ notify: true }));
elements.runConfig.addEventListener("click", () => startConfiguredBatch());
elements.cancelAuto.addEventListener("click", async () => {
  try {
    const { batch } = await api("/api/auto-run/cancel", { method: "POST" });
    applyAutoBatch(batch);
    pollAutoBatch();
  } catch (error) {
    showToast(error.message, "error");
  }
});
elements.form.addEventListener("submit", runBenchmarks);
elements.cancelButton.addEventListener("click", () => state.controller?.abort());
elements.modelSearch.addEventListener("input", () => renderModels());
elements.manualModels.addEventListener("input", () => renderModels({ selectNew: true }));
elements.selectVisible.addEventListener("click", () => {
  const query = elements.modelSearch.value.trim().toLowerCase();
  allModels().filter((model) => model.toLowerCase().includes(query)).forEach((model) => state.selectedModels.add(model));
  renderModels();
});
elements.clearModels.addEventListener("click", () => {
  state.selectedModels.clear();
  renderModels();
});
elements.historySeries.addEventListener("change", renderHistory);
elements.compareA.addEventListener("change", renderComparison);
elements.compareB.addEventListener("change", renderComparison);
$("#view-prompt").addEventListener("click", () => $("#prompt-dialog").showModal());
for (const button of $$('[data-close-dialog]')) {
  button.addEventListener("click", () => $(`#${button.dataset.closeDialog}`).close());
}
for (const dialog of $$('dialog')) {
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog) dialog.close();
  });
}

init();
