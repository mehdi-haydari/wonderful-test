import { readFile } from "node:fs/promises";
import { env } from "node:process";
import { pathToFileURL } from "node:url";
import { refreshCatalogue } from "./catalogue-refresh.js";
import { CatalogueSnapshotStore } from "./catalogue-snapshot.js";
import { initialCatalogue } from "./initial-catalogue.js";

export async function runCatalogueRefresh(): Promise<number> {
  const snapshotPath = env.CATALOGUE_SNAPSHOT_PATH;
  if (!snapshotPath) {
    console.error("Set CATALOGUE_SNAPSHOT_PATH to the persistent snapshot file.");
    return 1;
  }

  const store = new CatalogueSnapshotStore(snapshotPath);
  const source = env.CATALOGUE_SOURCE;
  if (source === "mock") {
    const seed = env.CATALOGUE_MOCK_SEED ?? "sample";
    const catalogue = seed === "sample"
      ? initialCatalogue
      : await readJsonFile(seed);
    const result = await refreshCatalogue(store, {
      url: "mock://configured-catalogue",
      source: "mock",
      fetch: async () => Response.json(catalogue),
    });
    report(result);
    return result.success ? 0 : 1;
  }

  if (source === "company" && env.CATALOGUE_API_URL) {
    const result = await refreshCatalogue(store, {
      url: env.CATALOGUE_API_URL,
      source: "company",
      ...(env.CATALOGUE_API_KEY ? { authorization: `Bearer ${env.CATALOGUE_API_KEY}` } : {}),
    });
    report(result);
    return result.success ? 0 : 1;
  }

  console.error("Set CATALOGUE_SOURCE to mock or company and configure its source.");
  return 1;
}

async function readJsonFile(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, "utf8"));
}

function report(result: Awaited<ReturnType<typeof refreshCatalogue>>): void {
  console.log(JSON.stringify(result));
}

const invokedPath = process.argv[1];
if (invokedPath && import.meta.url === pathToFileURL(invokedPath).href) {
  runCatalogueRefresh().then(code => { process.exitCode = code; }).catch(() => {
    console.error("Catalogue refresh could not be completed.");
    process.exitCode = 1;
  });
}
