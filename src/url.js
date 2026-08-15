export function resolveOpenAIEndpoints(input) {
  if (typeof input !== "string" || !input.trim()) {
    throw new Error("请填写 API URL");
  }

  let parsed;
  try {
    parsed = new URL(input.trim());
  } catch {
    throw new Error("API URL 格式无效");
  }

  if (!["http:", "https:"].includes(parsed.protocol)) {
    throw new Error("API URL 仅支持 http:// 或 https://");
  }
  if (parsed.username || parsed.password) {
    throw new Error("请勿在 URL 中嵌入用户名或密码");
  }

  parsed.hash = "";
  const query = parsed.search;
  let path = parsed.pathname.replace(/\/+$/, "");

  if (path.endsWith("/chat/completions")) {
    path = path.slice(0, -"/chat/completions".length);
  } else if (path.endsWith("/models")) {
    path = path.slice(0, -"/models".length);
  }

  if (!path) path = "/v1";
  parsed.pathname = path;
  parsed.search = "";
  const baseUrl = parsed.toString().replace(/\/$/, "");

  return {
    baseUrl,
    publicBaseUrl: baseUrl,
    modelsUrl: `${baseUrl}/models${query}`,
    chatCompletionsUrl: `${baseUrl}/chat/completions${query}`,
  };
}
