import { readFile } from "node:fs/promises";

const GLOBAL_DEFAULTS = {
  autoTest: true,
  repetitions: 1,
  maxTokens: 800,
  timeoutSeconds: 180,
};

function cleanValue(value) {
  const trimmed = value.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function booleanValue(value, fallback) {
  if (/^(true|yes|on|1|是|启用)$/i.test(value)) return true;
  if (/^(false|no|off|0|否|禁用)$/i.test(value)) return false;
  return fallback;
}

function integerValue(value, fallback, min, max) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? Math.min(max, Math.max(min, Math.round(parsed))) : fallback;
}

function parseModels(value) {
  const normalized = value.trim();
  if (!normalized || /^(auto|all|自动|全部)$/i.test(normalized)) return "auto";
  return [...new Set(normalized.replace(/^\[|\]$/g, "").split(/[,，;；]/).map(cleanValue).filter(Boolean))];
}

export function parseProvidersMarkdown(markdown) {
  const settings = { ...GLOBAL_DEFAULTS };
  const providers = [];
  let current = null;

  for (const sourceLine of String(markdown || "").split(/\r?\n/)) {
    const line = sourceLine.trim();
    if (!line || line.startsWith("<!--") || line.startsWith("```")) continue;

    const heading = line.match(/^##\s+(.+?)\s*$/);
    if (heading) {
      current = {
        name: heading[1].trim(),
        enabled: true,
        url: "",
        apiKey: "",
        models: "auto",
      };
      providers.push(current);
      continue;
    }
    if (line.startsWith("#")) continue;

    const property = line.replace(/^[-*]\s*/, "").match(/^([\w-]+)\s*:\s*(.*?)\s*$/);
    if (!property) continue;
    const key = property[1].toLowerCase().replaceAll("-", "_");
    const value = cleanValue(property[2]);

    if (!current) {
      if (key === "auto_test") settings.autoTest = booleanValue(value, settings.autoTest);
      if (key === "repetitions") settings.repetitions = integerValue(value, settings.repetitions, 1, 10);
      if (key === "max_tokens") settings.maxTokens = integerValue(value, settings.maxTokens, 64, 4096);
      if (key === "timeout_seconds") settings.timeoutSeconds = integerValue(value, settings.timeoutSeconds, 5, 600);
      continue;
    }

    if (key === "name") current.name = value || current.name;
    if (key === "enabled") current.enabled = booleanValue(value, current.enabled);
    if (key === "url" || key === "base_url") current.url = value;
    if (key === "api_key" || key === "apikey" || key === "key") current.apiKey = value;
    if (key === "models" || key === "model") current.models = parseModels(value);
  }

  const enabledProviders = providers.filter((provider) => provider.enabled && provider.url);
  return {
    settings,
    providers: enabledProviders,
    ignoredProviders: providers.length - enabledProviders.length,
  };
}

export async function readProvidersConfig(filePath) {
  const markdown = await readFile(filePath, "utf8");
  return parseProvidersMarkdown(markdown);
}

export function publicProvidersConfig(config, filePath) {
  return {
    filePath,
    settings: config.settings,
    ignoredProviders: config.ignoredProviders,
    providers: config.providers.map((provider) => ({
      name: provider.name,
      url: provider.url,
      enabled: provider.enabled,
      models: provider.models,
      apiKeyConfigured: Boolean(provider.apiKey),
    })),
  };
}
