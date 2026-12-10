import { validateCatalogue } from "./garage-matching.js";
import { CatalogueSnapshotStore } from "./catalogue-snapshot.js";
import lockfile from "proper-lockfile";
import { mkdir, open } from "node:fs/promises";
import { dirname } from "node:path";

export interface CatalogueRefreshOptions {
  url: string;
  source: "mock" | "company";
  fetch?: typeof globalThis.fetch;
  timeoutMs?: number;
  authorization?: string;
}

export type CatalogueRefreshResult =
  | {
      success: true;
      usableRecords: number;
      skippedRecords: number;
      lastSuccessfulRefresh: string;
    }
  | {
      success: false;
      usableRecords?: number;
      skippedRecords?: number;
      lastSuccessfulRefresh?: string;
      message: string;
    };

export async function refreshCatalogue(
  store: CatalogueSnapshotStore,
  options: CatalogueRefreshOptions,
): Promise<CatalogueRefreshResult> {
  const lockPath = `${store.path}.refresh-lock`;
  try {
    await mkdir(dirname(lockPath), { recursive: true });
    const lockTarget = `${store.path}.refresh-target`;
    const handle = await open(lockTarget, "a");
    await handle.close();
    const release = await lockfile.lock(lockTarget, {
      retries: 0,
      stale: 5_000,
      update: 1_000,
      realpath: true,
    });
    try {
      return await performRefresh(store, options);
    } finally {
      await release();
    }
  } catch {
    return failed("A catalogue refresh was already in progress or could not acquire its lock.", store);
  }
}

async function performRefresh(
  store: CatalogueSnapshotStore,
  { url, source, fetch: fetcher = globalThis.fetch, timeoutMs = 10_000, authorization }: CatalogueRefreshOptions,
): Promise<CatalogueRefreshResult> {
  if (!url || !Number.isInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647) {
    return failed("Catalogue refresh configuration is invalid.", store);
  }
  try {
    const response = await fetcher(url, {
      method: "GET",
      ...(authorization ? { headers: { Authorization: authorization } } : {}),
      signal: AbortSignal.timeout(timeoutMs),
      redirect: "error",
    });
    if (!response.ok) {
      return failed("Catalogue source returned an unsuccessful response.", store);
    }
    const data: unknown = await response.json();
    if (!Array.isArray(data)) {
      return failed("Catalogue source returned invalid data.", store);
    }
    const catalogue = validateCatalogue(data);
    if (catalogue.length === 0) {
      return failed("Catalogue source contained no usable records.", store, data.length, 0);
    }
    await store.save(catalogue, source);
    const snapshot = await store.load();
    return {
      success: true,
      usableRecords: catalogue.length,
      skippedRecords: data.length - catalogue.length,
      lastSuccessfulRefresh: snapshot?.refreshedAt ?? new Date().toISOString(),
    };
  } catch {
    return failed("Catalogue refresh failed.", store);
  }
}

async function failed(
  message: string,
  store: CatalogueSnapshotStore,
  recordCount?: number,
  usableCount?: number,
): Promise<CatalogueRefreshResult> {
  const snapshot = await store.load();
  return {
    success: false,
    ...(recordCount === undefined ? {} : {
      usableRecords: usableCount ?? 0,
      skippedRecords: recordCount - (usableCount ?? 0),
    }),
    ...(snapshot ? { lastSuccessfulRefresh: snapshot.refreshedAt } : {}),
    message,
  };
}
