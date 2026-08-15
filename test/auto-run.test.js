import test from "node:test";
import assert from "node:assert/strict";
import http from "node:http";
import { once } from "node:events";
import { spawn } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

async function listen(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

async function unusedPort() {
  const server = http.createServer();
  const port = await listen(server);
  await new Promise((resolve) => server.close(resolve));
  return port;
}

async function waitFor(url, predicate, timeoutMs = 5000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url);
      if (response.ok) {
        const value = await response.json();
        if (predicate(value)) return value;
      }
    } catch {
      // Server may still be starting.
    }
    await new Promise((resolve) => setTimeout(resolve, 40));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test("one configured batch benchmarks models from multiple URLs", async (t) => {
  const requests = [];
  const providerServer = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    requests.push({ url: req.url, model: body.model, authorization: req.headers.authorization });
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.write(`data: {"model":"${body.model}","choices":[{"delta":{"content":"module pulse_counter; endmodule"},"finish_reason":"stop"}]}\n\n`);
    res.write('data: {"choices":[],"usage":{"prompt_tokens":50,"completion_tokens":10,"total_tokens":60}}\n\n');
    res.end("data: [DONE]\n\n");
  });
  const providerPort = await listen(providerServer);
  t.after(() => providerServer.close());

  const directory = await mkdtemp(path.join(os.tmpdir(), "pulsebench-auto-test-"));
  const configFile = path.join(directory, "providers.md");
  const dataDirectory = path.join(directory, "data");
  await writeFile(
    configFile,
    `auto_test: true\nrepetitions: 1\nmax_tokens: 128\ntimeout_seconds: 5\n\n## URL A\nenabled: true\nurl: http://127.0.0.1:${providerPort}/a/v1\napi_key: key-a\nmodels: model-a\n\n## URL B\nenabled: true\nurl: http://127.0.0.1:${providerPort}/b/v1\napi_key: key-b\nmodels: model-b\n`,
    "utf8",
  );
  t.after(() => rm(directory, { recursive: true, force: true }));

  const appPort = await unusedPort();
  const child = spawn(process.execPath, [path.join(ROOT, "server.js")], {
    cwd: ROOT,
    env: {
      ...process.env,
      PORT: String(appPort),
      PULSEBENCH_PROVIDERS_FILE: configFile,
      PULSEBENCH_DATA_DIR: dataDirectory,
    },
    stdio: "ignore",
  });
  t.after(() => child.kill());
  await waitFor(`http://127.0.0.1:${appPort}/api/health`, (value) => value.ok);

  const startResponse = await fetch(`http://127.0.0.1:${appPort}/api/auto-run`, { method: "POST" });
  assert.equal(startResponse.status, 202);
  const completed = await waitFor(
    `http://127.0.0.1:${appPort}/api/auto-run/status`,
    (value) => value.batch?.status === "completed",
  );
  assert.equal(completed.batch.total, 2);
  assert.equal(completed.batch.completed, 2);
  assert.deepEqual(completed.batch.runs.map((run) => run.provider), ["URL A", "URL B"]);
  assert.deepEqual(requests.map((request) => request.url), ["/a/v1/chat/completions", "/b/v1/chat/completions"]);
  assert.deepEqual(requests.map((request) => request.authorization), ["Bearer key-a", "Bearer key-b"]);
  assert.equal((await readdir(path.join(dataDirectory, "runs"))).filter((file) => file.endsWith(".json")).length, 2);
});
