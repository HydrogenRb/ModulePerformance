import { mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import path from "node:path";

function csvCell(value) {
  if (value == null) return "";
  const string = typeof value === "object" ? JSON.stringify(value) : String(value);
  return `"${string.replaceAll('"', '""')}"`;
}

export class RunStore {
  constructor(dataDir) {
    this.dataDir = dataDir;
    this.runsDir = path.join(dataDir, "runs");
  }

  async init() {
    await mkdir(this.runsDir, { recursive: true });
  }

  async save(run) {
    await this.init();
    const stamp = run.startedAt.replaceAll(":", "-").replaceAll(".", "-");
    const filename = `${stamp}_${run.id}.json`;
    const destination = path.join(this.runsDir, filename);
    const temporary = `${destination}.tmp`;
    await writeFile(temporary, `${JSON.stringify(run, null, 2)}\n`, "utf8");
    await rename(temporary, destination);
    return filename;
  }

  async all() {
    await this.init();
    const files = (await readdir(this.runsDir)).filter((name) => name.endsWith(".json"));
    const runs = await Promise.all(
      files.map(async (name) => {
        try {
          return JSON.parse(await readFile(path.join(this.runsDir, name), "utf8"));
        } catch {
          return null;
        }
      }),
    );
    return runs.filter(Boolean).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  async find(id) {
    return (await this.all()).find((run) => run.id === id) || null;
  }

  async exportJson() {
    const runs = await this.all();
    return JSON.stringify(
      {
        schemaVersion: 1,
        exportedAt: new Date().toISOString(),
        runCount: runs.length,
        runs,
      },
      null,
      2,
    );
  }

  async exportCsv() {
    const columns = [
      "id",
      "startedAt",
      "status",
      "source",
      "batchId",
      "iteration",
      "provider",
      "baseUrl",
      "model",
      "providerModel",
      "promptVersion",
      "ttftMs",
      "firstContentMs",
      "totalMs",
      "outputTokens",
      "tokenCountSource",
      "tokensPerSecond",
      "msPerToken",
      "qualityScore",
      "finishReason",
      "error",
    ];
    const rows = [columns.map(csvCell).join(",")];
    for (const run of await this.all()) {
      const values = {
        ...run,
        ttftMs: run.metrics?.ttftMs,
        firstContentMs: run.metrics?.firstContentMs,
        totalMs: run.metrics?.totalMs,
        outputTokens: run.metrics?.outputTokens,
        tokenCountSource: run.metrics?.tokenCountSource,
        tokensPerSecond: run.metrics?.tokensPerSecond,
        msPerToken: run.metrics?.msPerToken,
        qualityScore: run.quality?.score,
      };
      rows.push(columns.map((column) => csvCell(values[column])).join(","));
    }
    return `${rows.join("\r\n")}\r\n`;
  }
}

export function summarizeRun(run) {
  return {
    id: run.id,
    batchId: run.batchId,
    iteration: run.iteration,
    source: run.source,
    startedAt: run.startedAt,
    completedAt: run.completedAt,
    status: run.status,
    provider: run.provider,
    baseUrl: run.baseUrl,
    model: run.model,
    providerModel: run.providerModel,
    promptVersion: run.promptVersion,
    promptHash: run.promptHash,
    maxTokens: run.maxTokens,
    metrics: run.metrics,
    quality: run.quality,
    finishReason: run.finishReason,
    error: run.error,
    responsePreview: run.outputText?.slice(0, 240) || "",
  };
}
