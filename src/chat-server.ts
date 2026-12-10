import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { CatalogueSnapshotStore } from "./catalogue-snapshot.js";
import { recommendGarages } from "./garage-recommendation.js";
import type { ExtractionOptions, ExtractionInput } from "./openrouter-extraction.js";

import { CHAT_LIMITS, validateChatInput } from "./chat-input.js";
export { CHAT_LIMITS } from "./chat-input.js";

export interface ChatServerOptions {
  catalogueStore: Pick<CatalogueSnapshotStore, "load">;
  extractionOptions?: ExtractionOptions;
}

type InvalidRequest = { error: string };

function send(response: ServerResponse, status: number, value: unknown): void {
  response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(value));
}

function readJson(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolveBody, rejectBody) => {
    const chunks: Buffer[] = [];
    let size = 0;
    let tooLarge = false;
    request.on("data", (chunk: Buffer | string) => {
      if (tooLarge) return;
      const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      size += bytes.length;
      if (size > CHAT_LIMITS.bodyBytes) {
        tooLarge = true;
        chunks.length = 0;
        return;
      }
      chunks.push(bytes);
    });
    request.on("error", rejectBody);
    request.on("end", () => {
      if (tooLarge) {
        rejectBody(new Error("Request body exceeds the size limit."));
        return;
      }
      try {
        resolveBody(JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown);
      } catch {
        rejectBody(new Error("Request body must contain valid JSON."));
      }
    });
  });
}

export async function handleChatRequest(
  request: IncomingMessage,
  response: ServerResponse,
  { catalogueStore, extractionOptions }: ChatServerOptions,
): Promise<void> {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    const staticAssets: Record<string, { file: string; contentType: string }> = {
      "/": { file: resolve(dirname(fileURLToPath(import.meta.url)), "../public/index.html"), contentType: "text/html; charset=utf-8" },
      "/about": { file: resolve(dirname(fileURLToPath(import.meta.url)), "../public/about.html"), contentType: "text/html; charset=utf-8" },
      "/about/": { file: resolve(dirname(fileURLToPath(import.meta.url)), "../public/about.html"), contentType: "text/html; charset=utf-8" },
      "/about.html": { file: resolve(dirname(fileURLToPath(import.meta.url)), "../public/about.html"), contentType: "text/html; charset=utf-8" },
      "/chat.css": { file: resolve(dirname(fileURLToPath(import.meta.url)), "../public/chat.css"), contentType: "text/css; charset=utf-8" },
      "/chat.js": { file: resolve(dirname(fileURLToPath(import.meta.url)), "web/chat.js"), contentType: "text/javascript; charset=utf-8" },
    };
    if (request.method === "GET" && staticAssets[pathname]) {
      try {
        const asset = staticAssets[pathname];
        const content = await readFile(asset.file);
        response.writeHead(200, { "Content-Type": asset.contentType, "X-Content-Type-Options": "nosniff" });
        response.end(content);
      } catch {
        send(response, 404, { error: "Not found." });
      }
      return;
    }
    if (pathname !== "/api/chat") {
      send(response, 404, { error: "Not found." });
      return;
    }
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      send(response, 405, { error: "Method not allowed." });
      return;
    }

    let decoded: unknown;
    try {
      decoded = await readJson(request);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Invalid request body.";
      send(response, 400, { error: message } satisfies InvalidRequest);
      return;
    }
    const input = validateChatInput(decoded);
    if ("error" in input) {
      send(response, 400, input);
      return;
    }

    try {
      const result = await recommendGarages(input, undefined, extractionOptions, catalogueStore);
      send(response, 200, result);
    } catch {
      send(response, 500, { error: "The chat request could not be completed." });
    }
}

export function createChatServer(options: ChatServerOptions): Server {
  return createServer((request, response) => {
    void handleChatRequest(request, response, options);
  });
}

export function createDefaultChatServer(): Server {
  const snapshotPath = process.env.CATALOGUE_SNAPSHOT_PATH ?? "data/catalogue-snapshot.json";
  return createChatServer({ catalogueStore: new CatalogueSnapshotStore(snapshotPath) });
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const port = Number(process.env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65_535) {
    process.stderr.write("PORT must be an integer from 1 to 65535.\n");
    process.exitCode = 1;
  } else {
    createDefaultChatServer().listen(port, () => {
      process.stdout.write(`Chat API listening on port ${port}.\n`);
    });
  }
}
