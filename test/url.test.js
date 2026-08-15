import test from "node:test";
import assert from "node:assert/strict";
import { resolveOpenAIEndpoints } from "../src/url.js";

test("derives endpoints from a versioned base URL", () => {
  const result = resolveOpenAIEndpoints("https://example.com/v1/");
  assert.equal(result.modelsUrl, "https://example.com/v1/models");
  assert.equal(result.chatCompletionsUrl, "https://example.com/v1/chat/completions");
});

test("accepts a full chat completions URL and preserves its query for requests", () => {
  const result = resolveOpenAIEndpoints("https://example.com/openai/v1/chat/completions?api-version=1");
  assert.equal(result.publicBaseUrl, "https://example.com/openai/v1");
  assert.equal(result.modelsUrl, "https://example.com/openai/v1/models?api-version=1");
  assert.equal(result.chatCompletionsUrl, "https://example.com/openai/v1/chat/completions?api-version=1");
});

test("adds /v1 when only an origin is supplied", () => {
  const result = resolveOpenAIEndpoints("http://127.0.0.1:11434");
  assert.equal(result.baseUrl, "http://127.0.0.1:11434/v1");
});

test("rejects embedded credentials and non-http protocols", () => {
  assert.throws(() => resolveOpenAIEndpoints("https://name:secret@example.com/v1"), /嵌入/);
  assert.throws(() => resolveOpenAIEndpoints("file:///tmp/api"), /http/);
});
