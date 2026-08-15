import test from "node:test";
import assert from "node:assert/strict";
import { calculateMetrics, estimateTokens, percentile, scoreVerilogResponse } from "../src/metrics.js";

test("calculates provider-token throughput and chunk gap percentiles", () => {
  const metrics = calculateMetrics({
    headerMs: 20,
    totalMs: 1100,
    firstTokenMs: 100,
    firstContentMs: 120,
    meaningfulChunkTimes: [100, 150, 250, 400],
    usage: { prompt_tokens: 200, completion_tokens: 50, total_tokens: 250 },
    outputText: "ignored for official usage",
    reasoningText: "",
  });
  assert.equal(metrics.ttftMs, 100);
  assert.equal(metrics.generationMs, 1000);
  assert.equal(metrics.tokensPerSecond, 50);
  assert.equal(metrics.msPerToken, 20);
  assert.equal(metrics.tokenCountSource, "provider");
  assert.equal(metrics.chunkGapP50Ms, 100);
  assert.equal(metrics.chunkGapP95Ms, 150);
});

test("falls back to an explicitly marked token estimate", () => {
  const metrics = calculateMetrics({
    headerMs: 5,
    totalMs: 1000,
    firstTokenMs: 100,
    firstContentMs: 100,
    meaningfulChunkTimes: [100, 900],
    usage: null,
    outputText: "A short generated answer.",
    reasoningText: "",
  });
  assert.equal(metrics.tokenCountSource, "estimated");
  assert.equal(metrics.outputTokens, estimateTokens("A short generated answer."));
});

test("percentile uses nearest-rank semantics", () => {
  assert.equal(percentile([40, 10, 30, 20], 0.5), 20);
  assert.equal(percentile([40, 10, 30, 20], 0.95), 40);
});

test("static Verilog rubric recognizes a complete implementation response", () => {
  const response = `
module pulse_counter(input logic clk, rst_n, signal_i, output logic pulse_o, output logic [7:0] count_o);
logic signal_d;
always_ff @(posedge clk) begin
  if (!rst_n) begin signal_d <= 0; pulse_o <= 0; count_o <= 0; end
  else begin
    signal_d <= signal_i;
    pulse_o <= signal_i & ~signal_d;
    if (signal_i & ~signal_d && count_o != 8'hFF) count_o <= count_o + 1'b1;
  end
end
endmodule
module pulse_counter_tb; initial begin assert (1); $fatal; $finish; end endmodule`;
  assert.equal(scoreVerilogResponse(response).score, 100);
});
