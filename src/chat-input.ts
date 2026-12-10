import type { ExtractionInput } from "./extraction-contract.js";

type InvalidRequest = { error: string };

export const CHAT_LIMITS = {
  bodyBytes: 64 * 1024,
  textCharacters: 4_000,
  historyMessages: 20,
  historyContentCharacters: 4_000,
} as const;

export function validateChatInput(value: unknown): ExtractionInput | InvalidRequest {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { error: "Supply a JSON object with text and optional history." };
  }
  const body = value as Record<string, unknown>;
  if (typeof body.text !== "string" || body.text.trim() === "") {
    return { error: "Text must be a non-empty string." };
  }
  if (body.text.length > CHAT_LIMITS.textCharacters) {
    return { error: `Text must be at most ${CHAT_LIMITS.textCharacters} characters.` };
  }

  if (body.history === undefined) return { text: body.text.trim() };
  if (!Array.isArray(body.history) || body.history.length > CHAT_LIMITS.historyMessages) {
    return { error: `History must be an array of at most ${CHAT_LIMITS.historyMessages} messages.` };
  }
  const history: { role: "user" | "assistant"; content: string }[] = [];
  for (const message of body.history) {
    if (typeof message !== "object" || message === null || Array.isArray(message)) {
      return { error: "Each history message must have a user or assistant role and string content." };
    }
    const record = message as Record<string, unknown>;
    if ((record.role !== "user" && record.role !== "assistant") || typeof record.content !== "string") {
      return { error: "Each history message must have a user or assistant role and string content." };
    }
    if (record.content.length > CHAT_LIMITS.historyContentCharacters) {
      return { error: `History message content must be at most ${CHAT_LIMITS.historyContentCharacters} characters.` };
    }
    history.push({ role: record.role, content: record.content });
  }
  return { text: body.text.trim(), history };
}

