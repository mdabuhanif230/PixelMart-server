import { afterEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../src/app";
import { env } from "../src/config/env";

const app = createApp();

afterEach(() => {
  vi.unstubAllGlobals();
  env.geminiApiKey = ""; // setup.ts starts every run in fallback mode
});

describe("POST /api/chatbot/chat", () => {
  it("returns a graceful fallback reply when no Gemini key is configured", async () => {
    const res = await request(app)
      .post("/api/chatbot/chat")
      .send({ message: "How do I download my purchases?", history: [] });

    expect(res.status).toBe(200);
    expect(res.body.success).toBe(true);
    expect(res.body.source).toBe("fallback");
    expect(res.body.model).toBeNull();
    expect(res.body.reply.toLowerCase()).toContain("my purchases");
  });

  it("greets a first-time user even in fallback mode", async () => {
    const res = await request(app).post("/api/chatbot/chat").send({ message: "hello" });
    expect(res.status).toBe(200);
    expect(res.body.reply).toMatch(/hello|assistant/i);
  });

  it("validates the message payload", async () => {
    const res = await request(app).post("/api/chatbot/chat").send({ message: "" });
    expect(res.status).toBe(400);
    expect(res.body.success).toBe(false);
  });

  it("reports configuration status", async () => {
    const res = await request(app).get("/api/chatbot/status");
    expect(res.status).toBe(200);
    expect(res.body.configured).toBe(false);
    expect(res.body.model).toBeNull();
  });

  it("returns a catalogue-grounded Gemini reply when the key is configured", async () => {
    env.geminiApiKey = "test-gemini-key";
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: "Try our UI kits." }] } }] }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    );
    vi.stubGlobal("fetch", fetchMock);

    const res = await request(app).post("/api/chatbot/chat").send({
      message: "Do you have UI kits?",
      history: [
        { role: "user", content: "hi" },
        { role: "assistant", content: "Hello!" },
      ],
    });

    expect(res.status).toBe(200);
    expect(res.body.source).toBe("gemini");
    expect(res.body.reply).toBe("Try our UI kits.");
    expect(res.body.model).toBe(env.geminiModel);

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain("/models/");
    expect(url).toContain("key=test-gemini-key");
    const payload = JSON.parse(init.body as string);
    expect(payload.systemInstruction.parts[0].text).toContain("LIVE CATALOG");
    expect(payload.contents.map((c: { role: string }) => c.role)).toEqual(["user", "model", "user"]);
  });
});
