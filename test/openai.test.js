import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { listModels, streamBenchmark } from "../src/openai.js";

async function mockServer() {
  const requests = [];
  const server = http.createServer(async (req, res) => {
    if (req.url === "/v1/models") {
      res.writeHead(200, { "Content-Type": "application/json" });
      res.end(JSON.stringify({ data: [{ id: "slow-code" }, { id: "fast-code" }] }));
      return;
    }
    if (req.url === "/v1/chat/completions") {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      requests.push({ headers: req.headers, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) });
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      res.write('data: {"id":"x","model":"fast-code-v2","choices":[{"delta":{"role":"assistant"}}]}\n\n');
      setTimeout(() => {
        res.write('data: {"id":"x","choices":[{"delta":{"content":"module pulse_counter; "}}]}\n\n');
        res.write('data: {"id":"x","choices":[{"delta":{"content":"endmodule"},"finish_reason":"stop"}]}\n\n');
        res.write('data: {"id":"x","choices":[],"usage":{"prompt_tokens":100,"completion_tokens":20,"total_tokens":120}}\n\n');
        res.end("data: [DONE]\n\n");
      }, 15);
      return;
    }
    res.writeHead(404).end();
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  return { server, requests, baseUrl: `http://127.0.0.1:${address.port}/v1` };
}

test("lists models and benchmarks an OpenAI-compatible SSE stream", async (t) => {
  const mock = await mockServer();
  t.after(() => mock.server.close());
  const models = await listModels({ baseUrl: mock.baseUrl, apiKey: "test-key" });
  assert.deepEqual(models, ["fast-code", "slow-code"]);

  const result = await streamBenchmark({
    baseUrl: mock.baseUrl,
    apiKey: "test-key",
    model: "fast-code",
    messages: [{ role: "user", content: "test" }],
    maxTokens: 200,
  });
  assert.equal(result.providerModel, "fast-code-v2");
  assert.equal(result.outputText, "module pulse_counter; endmodule");
  assert.equal(result.metrics.outputTokens, 20);
  assert.equal(result.metrics.tokenCountSource, "provider");
  assert.ok(result.metrics.ttftMs >= 10);
  assert.equal(mock.requests[0].headers.authorization, "Bearer test-key");
  assert.equal(mock.requests[0].body.stream, true);
  assert.equal(mock.requests[0].body.stream_options.include_usage, true);
});
