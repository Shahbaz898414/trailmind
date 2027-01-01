/**
 * Honest AI error taxonomy — every failure maps to a TYPED error with a real
 * cause; nothing is ever invented to look like a successful answer.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import {
  AiInvalidResponseError,
  AiNetworkError,
  AiRateLimitError,
  AiSafetyBlockError,
  AiUnavailableError,
  AiUnsupportedError,
  aiUserMessage,
  classifyAiError,
} from "../src/lib/ai/errors.ts";

/** Temporarily forces `navigator.onLine`; returns a restore function. */
function setNavigatorOnline(value: boolean): () => void {
  const nav = globalThis.navigator as
    | (Navigator & { onLine?: boolean })
    | undefined;
  if (!nav) return () => {};
  const hadOwn = Object.prototype.hasOwnProperty.call(nav, "onLine");
  const prior = nav.onLine;
  Object.defineProperty(nav, "onLine", {
    value,
    configurable: true,
    writable: true,
  });
  return () => {
    if (hadOwn && prior !== undefined) {
      Object.defineProperty(nav, "onLine", {
        value: prior,
        configurable: true,
        writable: true,
      });
    } else {
      Reflect.deleteProperty(nav, "onLine");
    }
  };
}

/** Builds an error shaped exactly like the SDK's: a real Error carrying a
 *  `code` (FirebaseError style) — plain objects would stringify to
 *  "[object Object]" and hide the message evidence the classifier reads. */
function sdkError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

describe("classifyAiError", () => {
  it("passes typed errors through unchanged", () => {
    const typed = [
      new AiUnavailableError("failed", "x"),
      new AiSafetyBlockError("SAFETY"),
      new AiRateLimitError(),
      new AiNetworkError(),
      new AiInvalidResponseError("schema-mismatch", "x"),
      new AiUnsupportedError("x"),
    ];
    for (const err of typed) {
      assert.equal(classifyAiError(err), err, err.name);
    }
  });

  it("maps missing configuration to not-configured with a real instruction", () => {
    const out = classifyAiError(sdkError("ai/no-api-key", "no API key"));
    assert.ok(out instanceof AiUnavailableError);
    assert.equal(out.reason, "not-configured");
    assert.match(out.message, /\.env\.local/);
  });

  it("distinguishes a missing on-device API from a disabled cloud API", () => {
    const out = classifyAiError(
      sdkError(
        "firebase-ai/api-not-enabled",
        "Local LanguageModel API not available in this environment."
      )
    );
    assert.ok(out instanceof AiUnavailableError);
    assert.equal(out.reason, "on-device-unavailable");
    // …while the cloud-API variant maps to its own honest reason
    const cloud = classifyAiError(
      sdkError(
        "firebase-ai/api-not-enabled",
        "Firebase AI Logic API has not been used or enabled recently."
      )
    );
    assert.ok(cloud instanceof AiUnavailableError);
    assert.equal(cloud.reason, "api-not-enabled");
  });

  it("reports offline as offline when the device says it is offline", () => {
    const restore = setNavigatorOnline(false);
    try {
      const out = classifyAiError(
        sdkError(
          "firebase-ai/api-not-enabled",
          "Local LanguageModel API not available in this environment."
        )
      );
      assert.ok(out instanceof AiUnavailableError);
      assert.equal(out.reason, "offline");
    } finally {
      restore();
    }
  });

  it("classifies genuine rate-limit signals as AiRateLimitError", () => {
    const out = classifyAiError(
      sdkError(
        "ai/fetch-error",
        "Request failed: 429 Too Many Requests (RESOURCE_EXHAUSTED)"
      )
    );
    assert.ok(out instanceof AiRateLimitError, out.name);
  });

  it("classifies transport failures as AiNetworkError", () => {
    const out = classifyAiError(sdkError("ai/fetch-error", "TypeError: Failed to fetch"));
    assert.ok(out instanceof AiNetworkError, out.name);
  });

  it("classifies unparseable model output as an invalid-response error", () => {
    const out = classifyAiError(sdkError("ai/parse-failed", "unexpected token"));
    assert.ok(out instanceof AiInvalidResponseError);
    assert.equal(out.kind, "invalid-json");
  });

  it("preserves the original cause for unknown failures instead of inventing one", () => {
    const out = classifyAiError(new Error("the widget exploded"));
    assert.ok(out instanceof AiUnavailableError);
    assert.equal(out.reason, "failed");
    assert.match(out.message, /the widget exploded/);
  });
});

describe("aiUserMessage", () => {
  it("renders every failure family as a non-empty, honest message", () => {
    const messages = [
      aiUserMessage(new AiUnavailableError("not-configured", "cfg")),
      aiUserMessage(new AiSafetyBlockError(null)),
      aiUserMessage(new AiRateLimitError()),
      aiUserMessage(new AiNetworkError()),
      aiUserMessage(new AiInvalidResponseError("empty-response", "")),
      aiUserMessage(new AiInvalidResponseError("schema-mismatch", "")),
      aiUserMessage(new AiUnsupportedError("session closed")),
      aiUserMessage(new Error("plain failure")),
    ];
    for (const msg of messages) {
      assert.equal(typeof msg, "string");
      assert.ok(msg.length > 0, "message must not be empty");
    }
  });

  it("tells the unconfigured case exactly what to do", () => {
    assert.match(
      aiUserMessage(new AiUnavailableError("not-configured", "x")),
      /\.env\.local/
    );
  });
});
