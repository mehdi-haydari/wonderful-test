import assert from "node:assert/strict";
import test from "node:test";
import { ChatController, type RecommendationResult } from "../web/chat.ts";

const needsCity: RecommendationResult = {
  status: "needs_information", candidates: [], issues: [{ message: "City is unclear." }], warnings: [],
  followUpQuestion: "Which city is the customer in?",
};
const matched: RecommendationResult = {
  status: "matched", issues: [], warnings: [],
  candidates: [{
    name: "Mock Garage", city: "Manchester", country: "UK", phone: "01234 567890",
    reasons: ["Supports Volkswagen", "Offers engine management"],
  }],
};

test("sends history with follow-up text and carries displayed assistant question forward", async () => {
  const calls: Parameters<ConstructorParameters<typeof ChatController>[0]>[0][] = [];
  const controller = new ChatController(async input => {
    calls.push(input);
    return calls.length === 1 ? needsCity : matched;
  });

  await controller.send("A Volkswagen has an engine warning light.");
  assert.equal(controller.state.messages[1].content, needsCity.followUpQuestion);
  assert.equal(controller.state.messages[1].role, "assistant");
  controller.setDraft("Manchester");
  await controller.send();

  assert.deepEqual(calls[1], {
    text: "Manchester",
    history: [
      { role: "user", content: "A Volkswagen has an engine warning light." },
      { role: "assistant", content: "Which city is the customer in?" },
    ],
  });
  assert.equal(controller.state.messages.length, 4);
  assert.equal(controller.state.messages[3].content, "I found one suitable garage.");
  assert.equal(controller.state.messages[3].result?.candidates[0].name, "Mock Garage");
  assert.equal(controller.state.messages[3].result?.candidates[0].city, "Manchester");
  assert.equal(controller.state.messages[3].result?.candidates[0].phone, "01234 567890");
  assert.deepEqual(controller.state.messages[3].result?.candidates[0].reasons,
    ["Supports Volkswagen", "Offers engine management"]);
});

test("retry resends the same turn without duplicating it and preserves draft after failure", async () => {
  const calls: Parameters<ConstructorParameters<typeof ChatController>[0]>[0][] = [];
  const controller = new ChatController(async input => {
    calls.push(input);
    if (calls.length === 1) throw new Error("offline");
    return matched;
  });
  controller.setDraft("Volkswagen in London, engine warning light.");
  await controller.send();

  assert.equal(controller.state.error, "The request failed. Your message is saved; retry when ready.");
  assert.equal(controller.state.retryAvailable, true);
  assert.equal(controller.state.draft, "Volkswagen in London, engine warning light.");
  assert.equal(controller.state.messages.filter(message => message.role === "user").length, 1);
  await controller.retry();

  assert.deepEqual(calls[1], calls[0]);
  assert.equal(controller.state.messages.filter(message => message.role === "user").length, 1);
  assert.equal(controller.state.messages.filter(message => message.role === "assistant").length, 1);
  assert.equal(controller.state.retryAvailable, false);
  assert.equal(controller.state.draft, "");
});

test("new conversation clears chat state and ignores an in-flight response", async () => {
  let complete!: (result: RecommendationResult) => void;
  const controller = new ChatController(() => new Promise(resolve => { complete = resolve; }));
  const sent = controller.send("A Volkswagen in London needs engine help.");
  assert.equal(controller.state.pending, true);
  controller.setDraft("unsent text");
  controller.newConversation();

  assert.deepEqual(controller.state, {
    messages: [], draft: "", pending: false, error: "", retryAvailable: false,
  });
  complete(matched);
  await sent;
  assert.deepEqual(controller.state.messages, []);
});

test("provider failure response offers retry without adding a second assistant turn", async () => {
  const controller = new ChatController(async () => ({
    status: "extraction_unavailable", candidates: [], issues: [{ message: "Provider unavailable." }], warnings: [],
  }));
  await controller.send("Need help finding a garage.");
  assert.equal(controller.state.error, "Provider unavailable.");
  assert.equal(controller.state.retryAvailable, true);
  assert.equal(controller.state.messages.length, 1);
});

test("unavailable symptoms show a handoff explanation without a question or retry loop", async () => {
  const controller = new ChatController(async () => ({
    status: "insufficient_information", candidates: [], warnings: [],
    issues: [{ message: "No symptom details are available. Please arrange a human review." }],
  }));
  await controller.send("I don't know any symptoms");
  assert.equal(controller.state.messages.length, 2);
  assert.match(controller.state.messages[1].content, /human review/);
  assert.equal(controller.state.messages[1].content.includes("?"), false);
  assert.equal(controller.state.retryAvailable, false);
});
