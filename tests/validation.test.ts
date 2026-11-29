import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { z } from "zod";
import { parseOrThrow, providedFields, validationMessage } from "../src/lib/validation.ts";

describe("validation helpers", () => {
  const sampleSchema = z.object({
    title: z.string().trim().min(1, "Title is required"),
    status: z.enum(["draft", "upcoming"]).default("draft"),
    travelers: z.number().int().min(1).default(1),
  });

  it("parseOrThrow applies defaults and returns typed data", () => {
    const out = parseOrThrow(sampleSchema, { title: "  Kyoto Trek  " });
    assert.deepEqual(out, {
      title: "Kyoto Trek",
      status: "draft",
      travelers: 1,
    });
  });

  it("parseOrThrow throws a UI-safe message on failure", () => {
    assert.throws(
      () => parseOrThrow(sampleSchema, { title: "" }),
      (err: Error) => err.message.includes("title: Title is required")
    );
  });

  it("validationMessage formats nested path cleanly", () => {
    const res = sampleSchema.safeParse({ title: "OK", travelers: 0 });
    assert.equal(res.success, false);
    if (!res.success) {
      const msg = validationMessage(res.error);
      assert.ok(msg.startsWith("travelers:"));
    }
  });

  it("providedFields strips defaulted fields not present in raw patch", () => {
    const rawPatch = { title: "Updated Title" };
    const partialSchema = sampleSchema.partial();
    const parsedWithDefaults = partialSchema.parse(rawPatch);
    // Zod partial still populates default values for omitted fields; providedFields removes them.
    const narrowed = providedFields(rawPatch, parsedWithDefaults);
    assert.deepEqual(narrowed, { title: "Updated Title" });
    assert.equal("status" in narrowed, false);
    assert.equal("travelers" in narrowed, false);
  });

  it("providedFields preserves empty patch as empty object", () => {
    const rawPatch = {};
    const parsed = sampleSchema.partial().parse(rawPatch);
    const narrowed = providedFields(rawPatch, parsed);
    assert.deepEqual(narrowed, {});
  });
});
