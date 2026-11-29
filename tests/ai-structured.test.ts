import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { extractJson, parseStructured } from "../src/lib/ai/structured.ts";

describe("AI structured JSON extraction & validation", () => {
  const schema = z.object({
    phrases: z.array(
      z.object({
        phrase: z.string().min(1),
        pronunciation: z.string().min(1),
      })
    ),
  });

  it("extracts JSON from markdown code fences", () => {
    const raw = [
      "Here is the translation:",
      "```json",
      '{"phrases": [{"phrase": "ありがとう", "pronunciation": "arigatou"}]}',
      "```",
    ].join("\n");

    const extracted = extractJson(raw);
    assert.equal(extracted.ok, true);
    if (extracted.ok) {
      const validated = parseStructured(schema, raw);
      assert.equal(validated.ok, true);
      if (validated.ok) {
        assert.equal(validated.data.phrases[0].phrase, "ありがとう");
      }
    }
  });

  it("extracts balanced JSON surrounded by prose", () => {
    const raw = 'Sure! {"phrases":[{"phrase":"水","pronunciation":"mizu"}]} Hope that helps.';
    const validated = parseStructured(schema, raw);
    assert.equal(validated.ok, true);
    if (validated.ok) {
      assert.equal(validated.data.phrases[0].pronunciation, "mizu");
    }
  });

  it("fails honestly with no-json on empty output", () => {
    const extracted = extractJson("   ");
    assert.equal(extracted.ok, false);
    if (!extracted.ok) {
      assert.equal(extracted.reason, "no-json");
    }
  });

  it("fails honestly with schema-mismatch when required fields are missing", () => {
    const raw = '{"phrases": [{"phrase": "Hello"}]}';
    const validated = parseStructured(schema, raw);
    assert.equal(validated.ok, false);
    if (!validated.ok) {
      assert.equal(validated.reason, "schema-mismatch");
    }
  });
});
