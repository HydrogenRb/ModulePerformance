import { performance } from "node:perf_hooks";
import { calculateMetrics, scoreVerilogResponse } from "./metrics.js";
import { resolveOpenAIEndpoints } from "./url.js";

function authHeaders(apiKey) {
  const headers = { Accept: "application/json" };
  if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
  return headers;
}

async function safeError(response) {
  const text = (await response.text()).slice(0, 1200);
  try {
    const body = JSON.parse(text);
    return body?.error?.message || body?.message || text || response.statusText;
  } catch {
    return text || response.statusText;
  }
}

function contentToText(value) {
  if (typeof value === "string") return value;
  if (!Array.isArray(value)) return "";
  return value
    .map((item) => (typeof item === "string" ? item : item?.text || item?.content || ""))
    .join("");
}

function parseEventBlock(block) {
  const lines = block.split(/\r?\n/);
  return lines
    .filter((line) => line.startsWith("data:"))
    .map((line) => line.slice(5).trimStart())
    .join("\n");
}

export async function listModels({ baseUrl, apiKey, timeoutMs = 15_000 }) {
  const endpoint = resolveOpenAIEndpoints(baseUrl);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error("获取模型列表超时")), timeoutMs);

  try {
    const response = await fetch(endpoint.modelsUrl, {
      headers: authHeaders(apiKey),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`模型接口返回 ${response.status}: ${await safeError(response)}`);
    const payload = await response.json();
    const source = Array.isArray(payload) ? payload : payload?.data;
    if (!Array.isArray(source)) throw new Error("模型接口未返回 OpenAI 格式的 data 数组");
    return source
      .map((model) => (typeof model === "string" ? model : model?.id))
      .filter(Boolean)
      .sort((a, b) => a.localeCompare(b));
  } finally {
    clearTimeout(timer);
  }
}

export async function streamBenchmark({
  baseUrl,
  apiKey,
  model,
  messages,
  maxTokens = 800,
  timeoutMs = 180_000,
  signal,
}) {
  const endpoint = resolveOpenAIEndpoints(baseUrl);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(new Error(`请求超过 ${Math.round(timeoutMs / 1000)} 秒`)), timeoutMs);
  const relayAbort = () => controller.abort(signal?.reason || new Error("请求已取消"));
  signal?.addEventListener("abort", relayAbort, { once: true });

  const started = performance.now();
  let headerAt;
  let firstTokenAt;
  let firstContentAt;
  let endedAt;
  let usage = null;
  let outputText = "";
  let reasoningText = "";
  const meaningfulChunkTimes = [];
  let providerModel = model;
  let finishReason = null;

  try {
    const response = await fetch(endpoint.chatCompletionsUrl, {
      method: "POST",
      headers: {
        ...authHeaders(apiKey),
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: maxTokens,
      }),
      signal: controller.signal,
    });
    headerAt = performance.now();
    if (!response.ok) throw new Error(`补全接口返回 ${response.status}: ${await safeError(response)}`);
    if (!response.body) throw new Error("响应中没有可读取的流");

    const decoder = new TextDecoder();
    let buffer = "";
    let done = false;

    const consume = (rawData) => {
      const data = rawData.trim();
      if (!data) return;
      if (data === "[DONE]") {
        done = true;
        return;
      }

      let event;
      try {
        event = JSON.parse(data);
      } catch {
        return;
      }
      if (event.error) throw new Error(event.error.message || JSON.stringify(event.error));
      if (event.usage) usage = event.usage;
      if (event.model) providerModel = event.model;

      for (const choice of event.choices || []) {
        const delta = choice.delta || {};
        const content = contentToText(delta.content ?? choice.text ?? choice.message?.content);
        const reasoning = contentToText(
          delta.reasoning_content ?? delta.reasoning ?? choice.message?.reasoning_content,
        );
        if (content || reasoning) {
          const now = performance.now();
          if (firstTokenAt == null) firstTokenAt = now;
          if (content && firstContentAt == null) firstContentAt = now;
          meaningfulChunkTimes.push(now - started);
          outputText += content;
          reasoningText += reasoning;
        }
        if (choice.finish_reason) finishReason = choice.finish_reason;
      }
    };

    for await (const chunk of response.body) {
      buffer += decoder.decode(chunk, { stream: true });
      const blocks = buffer.split(/\r?\n\r?\n/);
      buffer = blocks.pop() || "";
      for (const block of blocks) {
        const data = parseEventBlock(block);
        if (data) consume(data);
      }
      if (done) break;
    }

    buffer += decoder.decode();
    if (buffer.trim()) {
      const data = parseEventBlock(buffer) || buffer.trim();
      consume(data);
    }
    endedAt = performance.now();

    if (firstTokenAt == null) {
      throw new Error("流已结束，但没有收到任何文本或推理 Token");
    }

    const metrics = calculateMetrics({
      headerMs: headerAt - started,
      totalMs: endedAt - started,
      firstTokenMs: firstTokenAt - started,
      firstContentMs: firstContentAt == null ? null : firstContentAt - started,
      meaningfulChunkTimes,
      usage,
      outputText,
      reasoningText,
    });

    return {
      endpoint: endpoint.publicBaseUrl,
      providerModel,
      finishReason,
      metrics,
      usage,
      outputText,
      reasoningText,
      quality: scoreVerilogResponse(outputText),
    };
  } finally {
    endedAt ||= performance.now();
    clearTimeout(timeout);
    signal?.removeEventListener("abort", relayAbort);
  }
}
