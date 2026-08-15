import test from "node:test";
import assert from "node:assert/strict";
import { parseProvidersMarkdown, publicProvidersConfig } from "../src/providers-config.js";

test("parses multiple Markdown provider sections and global settings", () => {
  const parsed = parseProvidersMarkdown(`
# Config
auto_test: true
repetitions: 2
max_tokens: 1024
timeout_seconds: 90

## Provider A
enabled: true
url: https://a.example/v1
api_key: secret-a
models: model-a, model-b

## Provider B
enabled: true
url: http://localhost:11434/v1
api_key:
models: auto

## Disabled
enabled: false
url: https://disabled.example/v1
`);
  assert.deepEqual(parsed.settings, { autoTest: true, repetitions: 2, maxTokens: 1024, timeoutSeconds: 90 });
  assert.equal(parsed.providers.length, 2);
  assert.deepEqual(parsed.providers[0].models, ["model-a", "model-b"]);
  assert.equal(parsed.providers[1].models, "auto");
  assert.equal(parsed.ignoredProviders, 1);
});

test("public configuration never returns API key contents", () => {
  const parsed = parseProvidersMarkdown("## Provider\nurl: https://example.com/v1\napi_key: secret");
  const exposed = publicProvidersConfig(parsed, "providers.md");
  assert.equal(exposed.providers[0].apiKeyConfigured, true);
  assert.equal(JSON.stringify(exposed).includes("secret"), false);
});
