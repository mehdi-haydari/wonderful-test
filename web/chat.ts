export interface ChatMessage {
  role: "user" | "assistant";
  content: string;
  result?: RecommendationResult;
}

export interface GarageCard {
  name: string;
  city: string;
  country: string;
  phone: string | null;
  reasons: string[];
}

export interface RecommendationResult {
  status: string;
  candidates: GarageCard[];
  issues: { message: string }[];
  warnings: string[];
  followUpQuestion?: string;
}

export interface ChatState {
  messages: ChatMessage[];
  draft: string;
  pending: boolean;
  error: string;
  retryAvailable: boolean;
}

export type ChatRequest = (input: {
  text: string;
  history: { role: "user" | "assistant"; content: string }[];
}) => Promise<RecommendationResult>;

interface RetryTurn {
  text: string;
  history: { role: "user" | "assistant"; content: string }[];
}

function assistantText(result: RecommendationResult): string {
  if (result.status === "needs_information" && result.followUpQuestion) return result.followUpQuestion;
  if (result.status === "matched") {
    const count = result.candidates.length;
    return count === 1 ? "I found one suitable garage." : `I found ${count} suitable garages.`;
  }
  if (result.status === "no_match") return result.issues.map(issue => issue.message).join(" ");
  if (result.status === "data_unavailable") return result.issues.map(issue => issue.message).join(" ");
  return result.issues.map(issue => issue.message).join(" ") || "I couldn't complete the recommendation.";
}

export class ChatController {
  readonly state: ChatState = {
    messages: [], draft: "", pending: false, error: "", retryAvailable: false,
  };
  private generation = 0;
  private retryTurn: RetryTurn | undefined;
  private readonly request: ChatRequest;
  private readonly changed: () => void;

  constructor(request: ChatRequest, changed: () => void = () => {}) {
    this.request = request;
    this.changed = changed;
  }

  setDraft(value: string): void {
    this.state.draft = value;
    this.changed();
  }

  async send(text = this.state.draft): Promise<void> {
    const trimmed = text.trim();
    if (!trimmed || this.state.pending) return;
    const history = this.state.messages.map(({ role, content }) => ({ role, content }));
    this.retryTurn = undefined;
    this.state.retryAvailable = false;
    this.state.error = "";
    this.state.messages.push({ role: "user", content: trimmed });
    this.state.draft = trimmed;
    await this.perform({ text: trimmed, history });
  }

  async retry(): Promise<void> {
    if (this.state.pending || !this.retryTurn) return;
    const turn = this.retryTurn;
    this.state.error = "";
    this.state.retryAvailable = false;
    await this.perform(turn);
  }

  newConversation(): void {
    this.generation += 1;
    this.retryTurn = undefined;
    this.state.messages = [];
    this.state.draft = "";
    this.state.pending = false;
    this.state.error = "";
    this.state.retryAvailable = false;
    this.changed();
  }

  private async perform(turn: RetryTurn): Promise<void> {
    const generation = ++this.generation;
    this.state.pending = true;
    this.changed();
    try {
      const result = await this.request(turn);
      if (generation !== this.generation) return;
      if (result.status === "extraction_unavailable") {
        this.retryTurn = turn;
        this.state.retryAvailable = true;
        this.state.error = result.issues.map(issue => issue.message).join(" ")
          || "The provider is unavailable. Your message is saved; retry when ready.";
        return;
      }
      this.retryTurn = undefined;
      this.state.retryAvailable = false;
      this.state.messages.push({ role: "assistant", content: assistantText(result), result });
      this.state.draft = "";
    } catch {
      if (generation !== this.generation) return;
      this.retryTurn = turn;
      this.state.retryAvailable = true;
      this.state.error = "The request failed. Your message is saved; retry when ready.";
    } finally {
      if (generation === this.generation) {
        this.state.pending = false;
        this.changed();
      }
    }
  }
}

async function postChat(input: Parameters<ChatRequest>[0]): Promise<RecommendationResult> {
  const response = await fetch("/api/chat", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  if (!response.ok) throw new Error("Chat request failed.");
  return await response.json() as RecommendationResult;
}

function element<K extends keyof HTMLElementTagNameMap>(tag: K, className?: string): HTMLElementTagNameMap[K] {
  const node = document.createElement(tag);
  if (className) node.className = className;
  return node;
}

function appendDetails(parent: HTMLElement, result: RecommendationResult): void {
  if (result.status === "matched") {
    const list = element("div", "garage-list");
    for (const candidate of result.candidates.slice(0, 3)) {
      const card = element("article", "garage-card");
      const name = element("h3");
      name.textContent = candidate.name;
      card.append(name);
      const location = element("p");
      location.textContent = `${candidate.city}, ${candidate.country}`;
      card.append(location);
      if (candidate.phone) {
        const phone = element("p");
        phone.textContent = `Phone: ${candidate.phone}`;
        card.append(phone);
      }
      const reasons = element("ul");
      for (const reason of candidate.reasons) {
        const item = element("li");
        item.textContent = reason;
        reasons.append(item);
      }
      card.append(reasons);
      list.append(card);
    }
    parent.append(list);
  } else if (result.status !== "needs_information" && result.issues.length > 0) {
    const issues = element("ul", "issue-list");
    for (const issue of result.issues) {
      const item = element("li");
      item.textContent = issue.message;
      issues.append(item);
    }
    parent.append(issues);
  }
  if (result.warnings.length > 0) {
    const warnings = element("ul", "warning");
    for (const warning of result.warnings) {
      const item = element("li");
      item.textContent = warning;
      warnings.append(item);
    }
    parent.append(warnings);
  }
}

export function mountChat(root: Document = document, request: ChatRequest = postChat): ChatController {
  const conversation = root.querySelector<HTMLElement>("#conversation");
  const status = root.querySelector<HTMLElement>("#status");
  const form = root.querySelector<HTMLFormElement>("#composer");
  const input = root.querySelector<HTMLTextAreaElement>("#message");
  const sendButton = root.querySelector<HTMLButtonElement>("#send");
  const newButton = root.querySelector<HTMLButtonElement>("#new-conversation");
  if (!conversation || !status || !form || !input || !sendButton || !newButton) {
    throw new Error("Chat page is missing a required control.");
  }

  let controller: ChatController;
  const render = () => {
    const state = controller.state;
    conversation.replaceChildren();
    if (state.messages.length === 0) {
      const welcome = element("section", "welcome");
      welcome.textContent = "Describe the customer's vehicle, city and symptoms. I can ask a follow-up and suggest suitable garages from the saved catalogue.";
      conversation.append(welcome);
    }
    for (const message of state.messages) {
      const bubble = element("article", `message message-${message.role}`);
      const label = element("p", "message-label");
      label.textContent = message.role === "user" ? "You" : "Assistant";
      const content = element("p", "message-content");
      content.textContent = message.content;
      bubble.append(label, content);
      if (message.result) appendDetails(bubble, message.result);
      conversation.append(bubble);
    }
    if (state.retryAvailable) {
      const retry = element("button", "button button-retry");
      retry.type = "button";
      retry.textContent = "Retry";
      retry.addEventListener("click", () => { void controller.retry(); });
      conversation.append(retry);
    }
    status.textContent = state.pending ? "Sending your message…"
      : state.error || "";
    input.value = state.draft;
    input.disabled = state.pending;
    sendButton.disabled = state.pending || state.draft.trim() === "";
  };

  controller = new ChatController(request, render);
  form.addEventListener("submit", event => {
    event.preventDefault();
    void controller.send(input.value);
  });
  input.addEventListener("input", () => controller.setDraft(input.value));
  input.addEventListener("keydown", event => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      form.requestSubmit();
    }
  });
  newButton.addEventListener("click", () => controller.newConversation());
  render();
  return controller;
}

if (typeof document !== "undefined" && document.querySelector("#conversation")) mountChat();
