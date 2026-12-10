import { CHAT_LIMITS, validateChatInput } from "../src/chat-input.js";
import { recommendGarages } from "../src/garage-recommendation.js";
import { initialCatalogue } from "../src/initial-catalogue.js";

const json = (value: unknown, status = 200) => Response.json(value, {
  status, headers: { "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" },
});

export default {
  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname !== "/api/chat") return json({ error: "Not found." }, 404);
    if (request.method !== "POST") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    let decoded: unknown;
    try {
      const reader = request.body?.getReader();
      const chunks: Uint8Array[] = [];
      let size = 0;
      if (reader) {
        while (true) {
          const { value, done } = await reader.read();
          if (done) break;
          size += value.byteLength;
          if (size > CHAT_LIMITS.bodyBytes) {
            await reader.cancel();
            return json({ error: "Request body exceeds the size limit." }, 400);
          }
          chunks.push(value);
        }
      }
      const body = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { body.set(chunk, offset); offset += chunk.length; }
      decoded = JSON.parse(new TextDecoder().decode(body));
    } catch { return json({ error: "Request body must contain valid JSON." }, 400); }
    const input = validateChatInput(decoded);
    if ("error" in input) return json(input, 400);
    try {
      // Explicit bundled mock data; no filesystem or pretend live synchronization.
      return json(await recommendGarages(input, initialCatalogue));
    } catch { return json({ error: "The chat request could not be completed." }, 500); }
  },
};
