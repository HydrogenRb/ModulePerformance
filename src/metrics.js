function round(value, digits = 2) {
  if (!Number.isFinite(value)) return null;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}

export function percentile(values, fraction) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(fraction * sorted.length) - 1));
  return sorted[index];
}

export function estimateTokens(text) {
  if (!text) return 0;
  const cjk = (text.match(/[\u3400-\u9fff\uf900-\ufaff]/g) || []).length;
  const remainder = text.replace(/[\u3400-\u9fff\uf900-\ufaff]/g, "");
  return Math.max(1, Math.ceil(cjk + remainder.length / 4));
}

export function calculateMetrics({
  headerMs,
  totalMs,
  firstTokenMs,
  firstContentMs,
  meaningfulChunkTimes,
  usage,
  outputText,
  reasoningText,
}) {
  const officialOutputTokens = Number(usage?.completion_tokens);
  const hasOfficialTokens = Number.isFinite(officialOutputTokens) && officialOutputTokens >= 0;
  const outputTokens = hasOfficialTokens
    ? officialOutputTokens
    : estimateTokens(`${reasoningText || ""}${outputText || ""}`);
  const inputTokens = Number.isFinite(Number(usage?.prompt_tokens)) ? Number(usage.prompt_tokens) : null;
  const times = meaningfulChunkTimes || [];
  const gaps = times.slice(1).map((time, index) => time - times[index]).filter((gap) => gap >= 0);
  const generationMs = firstTokenMs == null ? null : Math.max(0, totalMs - firstTokenMs);
  const tokensPerSecond = outputTokens > 0 && generationMs > 0 ? outputTokens / (generationMs / 1000) : null;
  const msPerToken = outputTokens > 0 && generationMs != null ? generationMs / outputTokens : null;

  return {
    headerMs: round(headerMs),
    ttftMs: round(firstTokenMs),
    firstContentMs: round(firstContentMs),
    totalMs: round(totalMs),
    generationMs: round(generationMs),
    outputTokens,
    inputTokens,
    totalTokens: Number.isFinite(Number(usage?.total_tokens)) ? Number(usage.total_tokens) : null,
    tokenCountSource: hasOfficialTokens ? "provider" : "estimated",
    tokensPerSecond: round(tokensPerSecond),
    msPerToken: round(msPerToken),
    streamChunks: times.length,
    chunkGapP50Ms: round(percentile(gaps, 0.5)),
    chunkGapP95Ms: round(percentile(gaps, 0.95)),
  };
}

export function scoreVerilogResponse(text) {
  if (!text || typeof text !== "string") return { score: 0, checks: [] };
  const checks = [
    [15, /module\s+pulse_counter\b/i, "实现 pulse_counter 模块"],
    [10, /\b(clk|clk_i)\b[\s\S]*\brst_n\b[\s\S]*\bsignal_i\b/i, "包含规定的输入端口"],
    [10, /\bpulse_o\b[\s\S]*\bcount_o\b/i, "包含规定的输出端口"],
    [15, /signal_i\s*&\s*~\s*\w+|~\s*\w+\s*&\s*signal_i/i, "检测 signal_i 上升沿"],
    [15, /count_o\s*(!=|<)\s*(8\s*'\s*hff|'hff|255)|(&\s*count_o)|~\s*&\s*count_o/i, "计数器包含饱和判断"],
    [10, /(!rst_n|negedge\s+rst_n)/i, "实现低有效复位"],
    [10, /<=/, "时序逻辑使用非阻塞赋值"],
    [10, /module\s+(tb_|pulse_counter_tb|tb\b)/i, "提供自检测试平台"],
    [5, /\$fatal|\$error|assert\s*\(/i, "测试平台包含自动判定"],
  ];

  const details = checks.map(([points, pattern, label]) => ({ label, points, passed: pattern.test(text) }));
  return {
    score: details.reduce((sum, item) => sum + (item.passed ? item.points : 0), 0),
    checks: details,
  };
}
