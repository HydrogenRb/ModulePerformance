import http from "node:http";
import { createHash, randomUUID } from "node:crypto";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
import { listModels, streamBenchmark } from "./src/openai.js";
import { RunStore, summarizeRun } from "./src/storage.js";
import { resolveOpenAIEndpoints } from "./src/url.js";
import { publicProvidersConfig, readProvidersConfig } from "./src/providers-config.js";

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(ROOT, "public");
const PROVIDERS_FILE = process.env.PULSEBENCH_PROVIDERS_FILE
  ? path.resolve(process.env.PULSEBENCH_PROVIDERS_FILE)
  : path.join(ROOT, "providers.md");
const DATA_DIR = process.env.PULSEBENCH_DATA_DIR
  ? path.resolve(process.env.PULSEBENCH_DATA_DIR)
  : path.join(ROOT, "data");
const PORT = Number(process.env.PORT || 4317);
const HOST = process.env.HOST || "127.0.0.1";
const PROMPT_VERSION = "opencode-verilog-v1";
const SYSTEM_PROMPT = await readFile(path.join(ROOT, "prompts", "opencode-system.md"), "utf8");
const USER_PROMPT = await readFile(path.join(ROOT, "prompts", "verilog-task.md"), "utf8");
const PROMPT_HASH = createHash("sha256")
  .update(`${SYSTEM_PROMPT}\n---USER---\n${USER_PROMPT}`)
  .digest("hex")
  .slice(0, 16);
const store = new RunStore(DATA_DIR);
await store.init();
let autoBatch = null;

const MIME = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
};

function sendJson(res, status, body) {
  const data = JSON.stringify(body);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": Buffer.byteLength(data),
    "Cache-Control": "no-store",
  });
  res.end(data);
}

function sendText(res, status, body, contentType = "text/plain; charset=utf-8", headers = {}) {
  res.writeHead(status, {
    "Content-Type": contentType,
    "Content-Length": Buffer.byteLength(body),
    ...headers,
  });
  res.end(body);
}

async function readJson(req, limit = 128 * 1024) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error("请求数据过大");
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
  } catch {
    throw new Error("请求 JSON 格式无效");
  }
}

function requiredString(value, field, maxLength = 500) {
  if (typeof value !== "string" || !value.trim()) throw new Error(`${field} 不能为空`);
  if (value.length > maxLength) throw new Error(`${field} 过长`);
  return value.trim();
}

function boundedNumber(value, fallback, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return fallback;
  return Math.min(max, Math.max(min, Math.round(number)));
}

async function executeAndSaveRun({
  provider,
  baseUrlInput,
  apiKey,
  model,
  maxTokens,
  timeoutMs,
  batchId,
  iteration,
  signal,
  source = "manual",
}) {
  const baseUrl = resolveOpenAIEndpoints(baseUrlInput).publicBaseUrl;
  const startedAt = new Date().toISOString();
  const elapsedStart = performance.now();
  const common = {
    schemaVersion: 1,
    id: randomUUID(),
    batchId,
    iteration,
    source,
    startedAt,
    provider,
    baseUrl,
    model,
    maxTokens,
    timeoutMs,
    promptVersion: PROMPT_VERSION,
    promptHash: PROMPT_HASH,
    prompt: { system: SYSTEM_PROMPT, user: USER_PROMPT },
  };

  try {
    const result = await streamBenchmark({
      baseUrl: baseUrlInput,
      apiKey,
      model,
      messages: [
        { role: "system", content: SYSTEM_PROMPT },
        { role: "user", content: USER_PROMPT },
      ],
      maxTokens,
      timeoutMs,
      signal,
    });
    const run = {
      ...common,
      completedAt: new Date().toISOString(),
      status: "success",
      ...result,
    };
    await store.save(run);
    return run;
  } catch (error) {
    const run = {
      ...common,
      completedAt: new Date().toISOString(),
      status: "error",
      metrics: { totalMs: Math.round((performance.now() - elapsedStart) * 100) / 100 },
      error: error?.name === "AbortError" ? "请求已取消或超时" : error?.message || String(error),
    };
    await store.save(run);
    return run;
  }
}

function publicBatch(batch) {
  if (!batch) return null;
  return {
    id: batch.id,
    status: batch.status,
    startedAt: batch.startedAt,
    completedAt: batch.completedAt || null,
    total: batch.total,
    completed: batch.completed,
    currentLabel: batch.currentLabel,
    runs: batch.runs.map(summarizeRun),
    discoveryErrors: batch.discoveryErrors,
  };
}

async function executeAutoBatch(batch, config) {
  try {
    batch.status = "discovering";
    const providersWithModels = [];
    for (const provider of config.providers) {
      if (batch.controller.signal.aborted) break;
      batch.currentLabel = `正在读取 ${provider.name} 的模型`;
      try {
        const models = provider.models === "auto"
          ? await listModels({
              baseUrl: provider.url,
              apiKey: provider.apiKey,
              timeoutMs: Math.min(config.settings.timeoutSeconds * 1000, 60_000),
            })
          : provider.models;
        if (!models.length) throw new Error("模型列表为空，请在 providers.md 中显式填写 models");
        providersWithModels.push({ provider, models });
        batch.total += models.length * config.settings.repetitions;
      } catch (error) {
        batch.discoveryErrors.push({ provider: provider.name, url: provider.url, error: error?.message || String(error) });
      }
    }

    batch.status = "running";
    for (let iteration = 1; iteration <= config.settings.repetitions; iteration += 1) {
      for (const entry of providersWithModels) {
        const models = iteration % 2 === 0 ? [...entry.models].reverse() : entry.models;
        for (const model of models) {
          if (batch.controller.signal.aborted) break;
          batch.currentLabel = `正在测试 ${entry.provider.name} / ${model}`;
          const run = await executeAndSaveRun({
            provider: entry.provider.name,
            baseUrlInput: entry.provider.url,
            apiKey: entry.provider.apiKey,
            model,
            maxTokens: config.settings.maxTokens,
            timeoutMs: config.settings.timeoutSeconds * 1000,
            batchId: batch.id,
            iteration,
            signal: batch.controller.signal,
            source: "providers.md",
          });
          batch.runs.push(run);
          batch.completed += 1;
        }
        if (batch.controller.signal.aborted) break;
      }
      if (batch.controller.signal.aborted) break;
    }
    batch.status = batch.controller.signal.aborted ? "cancelled" : "completed";
  } catch (error) {
    batch.status = "error";
    batch.discoveryErrors.push({ provider: "PulseBench", url: "", error: error?.message || String(error) });
  } finally {
    batch.currentLabel = "";
    batch.completedAt = new Date().toISOString();
  }
}

async function startAutoBatch() {
  if (autoBatch && ["queued", "discovering", "running"].includes(autoBatch.status)) return autoBatch;
  const config = await readProvidersConfig(PROVIDERS_FILE);
  autoBatch = {
    id: randomUUID(),
    status: "queued",
    startedAt: new Date().toISOString(),
    total: 0,
    completed: 0,
    currentLabel: "等待开始",
    runs: [],
    discoveryErrors: [],
    controller: new AbortController(),
  };
  const batch = autoBatch;
  setImmediate(() => executeAutoBatch(batch, config));
  return autoBatch;
}

async function handleApi(req, res, url) {
  if (req.method === "GET" && url.pathname === "/api/health") {
    sendJson(res, 200, {
      ok: true,
      app: "PulseBench",
      promptVersion: PROMPT_VERSION,
      promptHash: PROMPT_HASH,
      dataDirectory: DATA_DIR,
    });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/prompt") {
    sendJson(res, 200, {
      version: PROMPT_VERSION,
      hash: PROMPT_HASH,
      system: SYSTEM_PROMPT,
      user: USER_PROMPT,
    });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/config") {
    const config = await readProvidersConfig(PROVIDERS_FILE);
    sendJson(res, 200, publicProvidersConfig(config, PROVIDERS_FILE));
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/auto-run") {
    const config = await readProvidersConfig(PROVIDERS_FILE);
    if (!config.providers.length) {
      sendJson(res, 400, { error: "providers.md 中没有 enabled: true 且配置了 URL 的提供商" });
      return true;
    }
    const batch = await startAutoBatch();
    sendJson(res, 202, { batch: publicBatch(batch) });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/auto-run/status") {
    sendJson(res, 200, { batch: publicBatch(autoBatch) });
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/auto-run/cancel") {
    if (autoBatch && ["queued", "discovering", "running"].includes(autoBatch.status)) {
      autoBatch.controller.abort(new Error("用户取消批量测试"));
    }
    sendJson(res, 200, { batch: publicBatch(autoBatch) });
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/models") {
    const body = await readJson(req);
    const baseUrl = requiredString(body.baseUrl, "API URL");
    const models = await listModels({
      baseUrl,
      apiKey: typeof body.apiKey === "string" ? body.apiKey.trim() : "",
      timeoutMs: boundedNumber(body.timeoutMs, 15_000, 2_000, 60_000),
    });
    sendJson(res, 200, { models, baseUrl: resolveOpenAIEndpoints(baseUrl).publicBaseUrl });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/runs") {
    const runs = (await store.all()).map(summarizeRun);
    sendJson(res, 200, { runs });
    return true;
  }

  if (req.method === "GET" && url.pathname.startsWith("/api/runs/")) {
    const id = decodeURIComponent(url.pathname.slice("/api/runs/".length));
    const run = await store.find(id);
    if (!run) sendJson(res, 404, { error: "未找到该测试记录" });
    else sendJson(res, 200, { run });
    return true;
  }

  if (req.method === "GET" && url.pathname === "/api/export") {
    const format = url.searchParams.get("format") === "csv" ? "csv" : "json";
    const date = new Date().toISOString().slice(0, 10);
    if (format === "csv") {
      sendText(res, 200, await store.exportCsv(), "text/csv; charset=utf-8", {
        "Content-Disposition": `attachment; filename="pulsebench-${date}.csv"`,
      });
    } else {
      sendText(res, 200, await store.exportJson(), "application/json; charset=utf-8", {
        "Content-Disposition": `attachment; filename="pulsebench-${date}.json"`,
      });
    }
    return true;
  }

  if (req.method === "POST" && url.pathname === "/api/run") {
    const body = await readJson(req);
    const provider = requiredString(body.provider, "提供商名称", 100);
    const baseUrlInput = requiredString(body.baseUrl, "API URL");
    const model = requiredString(body.model, "模型 ID", 200);
    const maxTokens = boundedNumber(body.maxTokens, 800, 64, 4096);
    const timeoutMs = boundedNumber(body.timeoutMs, 180_000, 5_000, 600_000);
    const clientAbort = new AbortController();
    res.on("close", () => {
      if (!res.writableEnded) clientAbort.abort(new Error("客户端已断开"));
    });
    const run = await executeAndSaveRun({
      provider,
      baseUrlInput,
      apiKey: typeof body.apiKey === "string" ? body.apiKey.trim() : "",
      model,
      maxTokens,
      timeoutMs,
      batchId: typeof body.batchId === "string" ? body.batchId.slice(0, 100) : null,
      iteration: boundedNumber(body.iteration, 1, 1, 20),
      signal: clientAbort.signal,
    });
    if (!res.writableEnded && !res.destroyed) {
      sendJson(res, run.status === "success" ? 200 : 502, { error: run.error, run });
    }
    return true;
  }

  return false;
}

async function serveStatic(res, url) {
  const requested = url.pathname === "/" ? "/index.html" : url.pathname;
  const decoded = decodeURIComponent(requested);
  const filePath = path.resolve(PUBLIC_DIR, `.${decoded}`);
  if (!filePath.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    sendText(res, 403, "Forbidden");
    return;
  }
  try {
    const info = await stat(filePath);
    if (!info.isFile()) throw new Error("not a file");
    const content = await readFile(filePath);
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(filePath)] || "application/octet-stream",
      "Content-Length": content.length,
      "Cache-Control": "no-cache",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "default-src 'self'; style-src 'self'; script-src 'self'; img-src 'self' data:; connect-src 'self'",
    });
    res.end(content);
  } catch {
    sendText(res, 404, "Not found");
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  try {
    if (url.pathname.startsWith("/api/")) {
      if (!(await handleApi(req, res, url))) sendJson(res, 404, { error: "API 路径不存在" });
      return;
    }
    if (req.method !== "GET" && req.method !== "HEAD") {
      sendText(res, 405, "Method not allowed");
      return;
    }
    await serveStatic(res, url);
  } catch (error) {
    if (!res.headersSent) sendJson(res, 400, { error: error?.message || String(error) });
    else res.destroy();
  }
});

server.listen(PORT, HOST, () => {
  console.log(`PulseBench 已启动: http://${HOST}:${PORT}`);
  console.log(`提供商配置: ${PROVIDERS_FILE}`);
  console.log(`数据目录: ${DATA_DIR}`);
  console.log(`固定提示词: ${PROMPT_VERSION} (${PROMPT_HASH})`);
});
