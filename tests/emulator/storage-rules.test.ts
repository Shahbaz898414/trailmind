/**
 * Firebase Storage security rules against the Storage Emulator (port 9199).
 *
 * Exercises the REAL storage.rules file: owner-only object access, the 10 MB
 * size cap, the PDF/JPEG/PNG/WebP content-type gate, the dot-prefixed
 * file-name ban and the default deny for everything outside
 * `users/{uid}/documents/{documentId}/{fileName}`.
 *
 * Uses @firebase/rules-unit-testing mock auth contexts — no app code, only
 * the rules file the app ships with.
 */
import assert from "node:assert/strict";
import net from "node:net";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it, before, after } from "node:test";

import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from "@firebase/rules-unit-testing";

const RULES_PATH = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../../storage.rules"
);

async function waitForPort(port: number, timeoutMs = 60_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const open = await new Promise<boolean>((resolve) => {
      const socket = net.connect({ host: "127.0.0.1", port }, () => {
        socket.destroy();
        resolve(true);
      });
      socket.on("error", () => resolve(false));
    });
    if (open) return;
    if (Date.now() > deadline) {
      throw new Error(`Storage emulator port ${port} did not open in ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

/** Non-empty bytes for an upload that should pass the size check. */
function bytes(size: number): Uint8Array {
  return new Uint8Array(size).fill(65);
}

const PDF = "application/pdf";
const MB = 1024 * 1024;

describe("storage rules", () => {
  let env: RulesTestEnvironment;

  before(async () => {
    await waitForPort(9199);
    env = await initializeTestEnvironment({
      projectId: "demo-trailmind",
      storage: {
        host: "127.0.0.1",
        port: 9199,
        rules: readFileSync(RULES_PATH, "utf8"),
      },
    });
    // Wipe emulator objects so the suite is re-runnable against a long-lived
    // emulator (an object left by a previous run would turn a create into an
    // update and change what the rules evaluate).
    await env.clearStorage();
  });

  after(async () => {
    await env.cleanup();
  });

  it("denies unauthenticated uploads and downloads", async () => {
    const guest = env.unauthenticatedContext().storage();
    await assertFails(
      guest.ref("users/alice/documents/d1/ticket.pdf").put(bytes(64), {
        contentType: PDF,
      })
    );
    await assertFails(
      guest.ref("users/alice/documents/d1/ticket.pdf").getMetadata()
    );
  });

  it("lets the owner upload, read metadata and delete their own object", async () => {
    const alice = env.authenticatedContext("alice").storage();
    const ref = alice.ref("users/alice/documents/d1/ticket.pdf");

    await assertSucceeds(ref.put(bytes(64), { contentType: PDF }));
    const meta = await assertSucceeds(ref.getMetadata());
    assert.equal(meta.contentType, PDF, "upload stored with the right type");

    await assertSucceeds(ref.delete());
    // Gone: the emulator reports object-not-found (not a rules denial), so
    // assertFails — which only accepts permission errors — does not apply.
    await assert.rejects(ref.getMetadata(), (error: unknown) => {
      const code =
        typeof error === "object" && error !== null && "code" in error
          ? String((error as { code: unknown }).code)
          : "";
      return code.includes("object-not-found");
    });
  });

  it("denies every cross-user read, upload and delete", async () => {
    const alice = env.authenticatedContext("alice").storage();
    await assertSucceeds(
      alice
        .ref("users/alice/documents/d2/keep.pdf")
        .put(bytes(32), { contentType: PDF })
    );

    const bob = env.authenticatedContext("bob").storage();
    const target = bob.ref("users/alice/documents/d2/keep.pdf");
    // read / metadata
    await assertFails(target.getMetadata());
    // delete
    await assertFails(target.delete());
    // write into someone else's folder (the path's uid must match the caller)
    await assertFails(
      bob
        .ref("users/alice/documents/d2/forged.pdf")
        .put(bytes(32), { contentType: PDF })
    );
    // …and reading it back is still denied
    await assertFails(target.getMetadata());
  });

  it("enforces the 10 MB size cap server-side", async () => {
    const alice = env.authenticatedContext("alice").storage();

    await assertFails(
      alice
        .ref("users/alice/documents/big/huge.pdf")
        .put(bytes(10 * MB + 1), { contentType: PDF })
    );
    // exactly at the cap is allowed
    await assertSucceeds(
      alice
        .ref("users/alice/documents/big/at-cap.pdf")
        .put(bytes(10 * MB), { contentType: PDF })
    );
  });

  it("rejects empty uploads and non-document content types", async () => {
    const alice = env.authenticatedContext("alice").storage();

    await assertFails(
      alice
        .ref("users/alice/documents/e/empty.pdf")
        .put(bytes(0), { contentType: PDF })
    );
    await assertFails(
      alice
        .ref("users/alice/documents/z/notes.zip")
        .put(bytes(32), { contentType: "application/zip" })
    );
    // an opaque stream is only accepted when the NAME carries an allowed
    // extension (mirrors validateTravelDocumentFile in the client)
    await assertSucceeds(
      alice
        .ref("users/alice/documents/z/stream.pdf")
        .put(bytes(32), { contentType: "application/octet-stream" })
    );
    await assertFails(
      alice
        .ref("users/alice/documents/z/stream.bin")
        .put(bytes(32), { contentType: "application/octet-stream" })
    );
  });

  it("rejects file names that start with a dot", async () => {
    const alice = env.authenticatedContext("alice").storage();
    await assertFails(
      alice
        .ref("users/alice/documents/dot/.hidden.pdf")
        .put(bytes(32), { contentType: PDF })
    );
  });

  it("denies objects outside the owner's document folder (default deny)", async () => {
    const alice = env.authenticatedContext("alice").storage();
    // outside users/{uid}/documents/…
    await assertFails(
      alice.ref("avatars/alice.png").put(bytes(32), { contentType: "image/png" })
    );
    await assertFails(
      alice
        .ref("users/alice/other/file.pdf")
        .put(bytes(32), { contentType: PDF })
    );
    await assertFails(
      alice.ref("users/alice/other/file.pdf").getMetadata()
    );
  });
});
