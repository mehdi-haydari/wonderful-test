import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import test from "node:test";
import { refreshCatalogue } from "../dist/catalogue-refresh.js";
import { CatalogueSnapshotStore } from "../dist/catalogue-snapshot.js";
import { recommendGarages } from "../dist/garage-recommendation.js";
import { mockCompletion, mockOpenRouter } from "./fixtures/openrouter.ts";
import { runCatalogueRefresh } from "../dist/refresh-catalogue.js";

const garage = {
  garage_id: "GAR-1", name: "Mock Garage", city: "London", country: "UK",
  supported_brands: ["Volkswagen"], specialisms: ["engine_management"],
};

async function temporaryStore(t: Parameters<Parameters<typeof test>[1]>[0]) {
  const directory = await mkdtemp(join(tmpdir(), "garage-refresh-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "catalogue.json");
  return { path, store: new CatalogueSnapshotStore(path) };
}

test("records explicit mock and company source values", async t => {
  for (const source of ["mock", "company"] as const) {
    const { store, path } = await temporaryStore(t);
    const result = await refreshCatalogue(store, {
      url: "https://catalogue.test/garages", source,
      fetch: async () => Response.json([garage]),
    });
    assert.equal(result.success, true);
    const snapshot = JSON.parse(await readFile(path, "utf8"));
    assert.equal(snapshot.source, source);
    assert.deepEqual(snapshot.catalogue, [{ ...garage, phone: null }]);
  }
});

test("one-shot command writes the explicitly selected sample through the mock source", async t => {
  const { path } = await temporaryStore(t);
  const previousPath = process.env.CATALOGUE_SNAPSHOT_PATH;
  const previousSource = process.env.CATALOGUE_SOURCE;
  const previousSeed = process.env.CATALOGUE_MOCK_SEED;
  process.env.CATALOGUE_SNAPSHOT_PATH = path;
  process.env.CATALOGUE_SOURCE = "mock";
  process.env.CATALOGUE_MOCK_SEED = "sample";
  t.after(() => {
    if (previousPath === undefined) delete process.env.CATALOGUE_SNAPSHOT_PATH;
    else process.env.CATALOGUE_SNAPSHOT_PATH = previousPath;
    if (previousSource === undefined) delete process.env.CATALOGUE_SOURCE;
    else process.env.CATALOGUE_SOURCE = previousSource;
    if (previousSeed === undefined) delete process.env.CATALOGUE_MOCK_SEED;
    else process.env.CATALOGUE_MOCK_SEED = previousSeed;
  });

  assert.equal(await runCatalogueRefresh(), 0);
  const snapshot = JSON.parse(await readFile(path, "utf8"));
  assert.equal(snapshot.source, "mock");
  assert.ok(snapshot.catalogue.length > 0);
});

test("removes the owned lock after success so a second refresh can start", async t => {
  const { store, path } = await temporaryStore(t);
  const first = await refreshCatalogue(store, {
    url: "https://catalogue.test/garages", source: "mock",
    fetch: async () => Response.json([garage]),
  });
  const second = await refreshCatalogue(store, {
    url: "https://catalogue.test/garages", source: "company",
    fetch: async () => Response.json([{ ...garage, name: "Updated Garage" }]),
  });
  assert.equal(first.success, true);
  assert.equal(second.success, true);
  assert.equal(JSON.parse(await readFile(path, "utf8")).source, "company");
  await assert.rejects(stat(`${path}.refresh-target.lock`), { code: "ENOENT" });
});

test("removes the owned lock after failure so a second refresh can start", async t => {
  const { store, path } = await temporaryStore(t);
  const failed = await refreshCatalogue(store, {
    url: "https://catalogue.test/garages", source: "mock",
    fetch: async () => new Response("unavailable", { status: 503 }),
  });
  const second = await refreshCatalogue(store, {
    url: "https://catalogue.test/garages", source: "company",
    fetch: async () => Response.json([garage]),
  });
  assert.equal(failed.success, false);
  assert.equal(second.success, true);
  assert.equal(JSON.parse(await readFile(path, "utf8")).source, "company");
  await assert.rejects(stat(`${path}.refresh-target.lock`), { code: "ENOENT" });
});

test("a separate store instance targeting the same file cannot overlap a refresh", async t => {
  const { store, path } = await temporaryStore(t);
  const otherStore = new CatalogueSnapshotStore(path);
  let release!: (response: Response) => void;
  const firstFetch = refreshCatalogue(store, {
    url: "https://catalogue.test/garages", source: "company",
    fetch: async () => new Promise<Response>(resolve => { release = resolve; }),
  });
  await new Promise(resolve => setTimeout(resolve, 15));

  let secondCalls = 0;
  const second = await refreshCatalogue(otherStore, {
    url: "https://catalogue.test/garages", source: "mock",
    fetch: async () => { secondCalls += 1; return Response.json([{ ...garage, name: "Newer" }]); },
  });
  assert.equal(second.success, false);
  assert.equal(secondCalls, 0);
  release(Response.json([garage]));
  assert.equal((await firstFetch).success, true);
  assert.equal(JSON.parse(await readFile(path, "utf8")).source, "company");
});

test("a process-wide lock directory protects the target path across refresh calls", async t => {
  const { store, path } = await temporaryStore(t);
  const lockfile = await import("proper-lockfile");
  await (await import("node:fs/promises")).open(`${path}.refresh-target`, "a").then(handle => handle.close());
  const release = await lockfile.default.lock(`${path}.refresh-target`);
  const result = await refreshCatalogue(store, {
    url: "https://catalogue.test/garages", source: "mock",
    fetch: async () => { throw new Error("Must not fetch while locked"); },
  });
  assert.equal(result.success, false);
  await release();
});

test("recovers after process termination once the stale lock expires", { timeout: 15_000 }, async t => {
  const { store, path } = await temporaryStore(t);
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { open } from 'node:fs/promises';
    import lockfile from 'proper-lockfile';
    await (await open(${JSON.stringify(`${path}.refresh-target`)}, 'a')).close();
    await lockfile.lock(${JSON.stringify(`${path}.refresh-target`)}, { stale: 5000, update: 1000 });
    console.log('ready');
    setInterval(() => {}, 1000);
  `], { stdio: ["ignore", "pipe", "inherit"] });
  await new Promise<void>((resolve, reject) => {
    child.stdout.on("data", chunk => {
      if (String(chunk).includes("ready")) resolve();
    });
    child.once("error", reject);
    child.once("exit", code => reject(new Error(`lock child exited early: ${code}`)));
  });
  t.after(async () => {
    if (child.exitCode === null) child.kill("SIGKILL");
  });
  child.kill("SIGKILL");
  await new Promise<void>(resolve => child.once("exit", () => resolve()));
  // The library may round mtime up to the next second. Allow for that rounding
  // and filesystem scheduling while bounding how long recovery can take.
  const deadline = performance.now() + 10_000;
  while (performance.now() < deadline) {
    const result = await refreshCatalogue(store, {
      url: "https://catalogue.test/garages", source: "mock",
      fetch: async () => Response.json([garage]),
    });
    if (result.success) {
      return;
    }
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  assert.fail("Refresh did not acquire the expired lock within ten seconds");
});

test("simultaneous acquisition by two processes allows only one refresh", { timeout: 10_000 }, async t => {
  const { path } = await temporaryStore(t);
  const refreshModule = new URL("../dist/catalogue-refresh.js", import.meta.url).href;
  const storeModule = new URL("../dist/catalogue-snapshot.js", import.meta.url).href;
  const script = `
    import { refreshCatalogue } from ${JSON.stringify(refreshModule)};
    import { CatalogueSnapshotStore } from ${JSON.stringify(storeModule)};
    process.once('message', async () => {
      const result = await refreshCatalogue(new CatalogueSnapshotStore(${JSON.stringify(path)}), {
        url: 'https://catalogue.test/garages', source: 'mock',
        fetch: async () => {
          process.send('acquired');
          await new Promise(resolve => process.once('message', resolve));
          return Response.json(${JSON.stringify([garage])});
        }
      });
      process.send(result.success ? 'succeeded' : 'blocked');
      process.disconnect();
    });
    process.send('ready');
  `;
  const children = [0, 1].map(() => spawn(process.execPath, ["--input-type=module", "-e", script], {
    stdio: ["ignore", "ignore", "inherit", "ipc"],
  }));
  t.after(() => {
    for (const child of children) {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    }
  });
  const outcomes = children.map(child => {
    let ready!: () => void;
    let outcome!: (message: string) => void;
    let completed!: (message: string) => void;
    const readiness = new Promise<void>(resolve => { ready = resolve; });
    const acquisition = new Promise<string>(resolve => { outcome = resolve; });
    const completion = new Promise<string>(resolve => { completed = resolve; });
    child.on("message", message => {
      if (message === "ready") ready();
      if (message === "acquired" || message === "blocked") outcome(message);
      if (message === "succeeded" || message === "blocked") completed(message);
    });
    return { readiness, acquisition, completion };
  });
  await Promise.all(outcomes.map(outcome => outcome.readiness));
  for (const child of children) child.send("start");
  const acquisitions = await Promise.all(outcomes.map(outcome => outcome.acquisition));
  assert.deepEqual([...acquisitions].sort(), ["acquired", "blocked"]);
  children[acquisitions.indexOf("acquired")].send("release");
  const completions = await Promise.all(outcomes.map(outcome => outcome.completion));
  assert.deepEqual([...completions].sort(), ["blocked", "succeeded"]);
});

test("loads persisted snapshots through a fresh store and warns only after 24 hours", async t => {
  const directory = await mkdtemp(join(tmpdir(), "garage-clock-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "snapshot.json");
  const savedAt = new Date("2026-01-01T00:00:00.000Z");
  const writer = new CatalogueSnapshotStore(path, () => savedAt);
  await writer.save([garage], "mock");

  const fresh = await new CatalogueSnapshotStore(path, () => new Date(savedAt.getTime() + 24 * 60 * 60 * 1000)).load();
  const stale = await new CatalogueSnapshotStore(path, () => new Date(savedAt.getTime() + 24 * 60 * 60 * 1000 + 1)).load();
  assert.equal(fresh?.stale, false);
  assert.equal(stale?.stale, true);
  assert.equal(stale?.source, "mock");
  assert.deepEqual(stale?.catalogue, [{ ...garage, phone: null }]);
});

test("preserves the previous snapshot and timestamp after HTTP, parsing, validation and timeout failures", async t => {
  const { store } = await temporaryStore(t);
  const originalTime = new Date("2026-01-01T00:00:00.000Z");
  const timedStore = new CatalogueSnapshotStore(store.path, () => originalTime);
  await timedStore.save([garage], "mock");
  const before = await readFile(store.path, "utf8");
  let observedAbort = false;
  const failures: Array<typeof globalThis.fetch> = [
    async () => new Response("failure", { status: 503 }),
    async () => new Response("not-json", { status: 200 }),
    async () => Response.json([]),
    async (_url, request) => new Promise<Response>((_resolve, reject) => {
      assert.ok(request.signal instanceof AbortSignal);
      const keepAlive = setTimeout(() => reject(new Error("Watchdog: refresh signal did not abort")), 100);
      request.signal.addEventListener("abort", () => {
        observedAbort = true;
        clearTimeout(keepAlive);
        reject(new Error("mock timeout"));
      }, { once: true });
      assert.equal(request.signal.aborted, false);
    }),
  ];
  for (const fail of failures) {
    const result = await refreshCatalogue(timedStore, {
      url: "https://catalogue.test/garages", source: "company", timeoutMs: 20, fetch: fail,
    });
    assert.equal(result.success, false);
    assert.equal(await readFile(store.path, "utf8"), before);
  }
  assert.equal(observedAbort, true, "The timeout mock must observe the refresh signal abort");
  const snapshot = await timedStore.load();
  assert.equal(snapshot?.refreshedAt, originalTime.toISOString());
  const subsequent = await refreshCatalogue(timedStore, {
    url: "https://catalogue.test/garages", source: "company",
    fetch: async () => Response.json([{ ...garage, name: "After Timeout" }]),
  });
  assert.equal(subsequent.success, true);
  assert.equal((await timedStore.load())?.catalogue[0].name, "After Timeout");
});

test("serves stale snapshot warnings on matched and needs-information recommendations", async t => {
  const logs = mockOpenRouter(t);
  void logs;
  const directory = await mkdtemp(join(tmpdir(), "garage-warning-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const path = join(directory, "snapshot.json");
  const now = new Date("2026-03-02T00:00:00.000Z");
  const store = new CatalogueSnapshotStore(path, () => now);
  await new CatalogueSnapshotStore(path, () => new Date(now.getTime() - 24 * 60 * 60 * 1000 - 1))
    .save([garage], "company");
  const matched = await recommendGarages({ text: "Volkswagen London engine issue" }, undefined,
    { fetch: mockCompletion({ brand: "Volkswagen", city: "London", problem: "Engine issue", service: "engine_management" }) }, store);
  assert.equal(matched.status, "matched");
  assert.equal(matched.warnings.length, 1);
  const missing = await recommendGarages({ text: "Engine issue" }, undefined,
    { fetch: mockCompletion({ brand: null, city: null, problem: "Engine issue", service: null }) }, store);
  assert.equal(missing.status, "needs_information");
  assert.equal(missing.warnings.length, 1);
});

test("returns data_unavailable for absent and corrupt snapshots without calling the LLM", async t => {
  mockOpenRouter(t);
  for (const mode of ["absent", "corrupt"] as const) {
    const directory = await mkdtemp(join(tmpdir(), "garage-unavailable-"));
    t.after(() => rm(directory, { recursive: true, force: true }));
    const path = join(directory, "snapshot.json");
    if (mode === "corrupt") {
      await (await import("node:fs/promises")).writeFile(path, "not valid JSON");
    }
    const fetch = async () => {
      assert.fail("LLM fetch must not run without a usable snapshot");
    };
    const result = await recommendGarages({ text: "Vehicle issue" }, undefined, { fetch },
      new CatalogueSnapshotStore(path));
    assert.equal(result.status, "data_unavailable");
    assert.deepEqual(result.candidates, []);
    assert.ok(result.issues[0].message.length > 0);
    assert.equal(result.extraction, null);
  }
});

test("runtime snapshots, lock targets, lock directories and temp files are ignored by Git", async () => {
  const { execFileSync } = await import("node:child_process");
  for (const path of ["catalogue-snapshot-prod.json", "var/catalogue-snapshot.json", "var/catalogue.json.refresh-target",
    "var/catalogue.json.refresh-target.lock/lock", "var/catalogue.json.123.tmp"]) {
    execFileSync("git", ["check-ignore", "-q", path]);
  }
});
