import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { RunStore } from "../src/storage.js";

test("persists complete runs and exports portable JSON and CSV", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "pulsebench-test-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const store = new RunStore(directory);
  const run = {
    id: "run-1",
    startedAt: "2026-08-15T01:02:03.000Z",
    status: "success",
    provider: "Local",
    baseUrl: "http://localhost/v1",
    model: "code-model",
    metrics: { ttftMs: 100, tokensPerSecond: 25, msPerToken: 40, outputTokens: 50 },
    quality: { score: 90 },
    outputText: "module pulse_counter; endmodule",
  };
  await store.save(run);
  assert.deepEqual(await store.find("run-1"), run);
  assert.match(await store.exportJson(), /"outputText": "module pulse_counter; endmodule"/);
  assert.match(await store.exportCsv(), /"Local"/);
});
