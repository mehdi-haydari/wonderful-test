import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { validateCatalogue } from "./garage-matching.js";

export interface CatalogueSnapshot {
  version: 1;
  source: "mock" | "company";
  refreshedAt: string;
  catalogue: unknown[];
}

export interface LoadedCatalogue {
  catalogue: unknown[];
  source: CatalogueSnapshot["source"];
  refreshedAt: string;
  stale: boolean;
}

export class CatalogueSnapshotStore {
  constructor(private readonly filePath: string, private readonly now = () => new Date()) {}

  get path(): string {
    return this.filePath;
  }

  async load(): Promise<LoadedCatalogue | undefined> {
    try {
      const parsed: unknown = JSON.parse(await readFile(this.filePath, "utf8"));
      if (!this.isSnapshot(parsed)) {
        return undefined;
      }
      const refreshedAt = Date.parse(parsed.refreshedAt);
      const catalogue = validateCatalogue(parsed.catalogue);
      if (!Number.isFinite(refreshedAt) || catalogue.length === 0) {
        return undefined;
      }
      return {
        catalogue,
        source: parsed.source,
        refreshedAt: parsed.refreshedAt,
        stale: this.now().getTime() - refreshedAt > 24 * 60 * 60 * 1000,
      };
    } catch {
      return undefined;
    }
  }

  async save(catalogue: unknown, source: CatalogueSnapshot["source"]): Promise<void> {
    const usable = validateCatalogue(catalogue);
    if (usable.length === 0) {
      throw new Error("Cannot save a catalogue snapshot without usable records.");
    }
    const snapshot: CatalogueSnapshot = {
      version: 1,
      source,
      refreshedAt: this.now().toISOString(),
      catalogue: usable,
    };
    const temporaryPath = `${this.filePath}.${process.pid}.${crypto.randomUUID()}.tmp`;
    try {
      await mkdir(dirname(this.filePath), { recursive: true });
      await writeFile(temporaryPath, JSON.stringify(snapshot), { encoding: "utf8", flag: "wx" });
      await rename(temporaryPath, this.filePath);
    } catch (error) {
      const { unlink } = await import("node:fs/promises");
      await unlink(temporaryPath).catch(() => {});
      throw error;
    }
  }

  private isSnapshot(value: unknown): value is CatalogueSnapshot {
    if (typeof value !== "object" || value === null || Array.isArray(value)) {
      return false;
    }
    const snapshot = value as Record<string, unknown>;
    return snapshot.version === 1 && (snapshot.source === "mock" || snapshot.source === "company") &&
      typeof snapshot.refreshedAt === "string" && Array.isArray(snapshot.catalogue);
  }
}
