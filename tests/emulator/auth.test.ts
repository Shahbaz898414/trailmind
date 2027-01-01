/**
 * Firebase Auth against the Auth Emulator (port 9099) — real REST flows:
 * account creation, password sign-in, token contents, duplicate handling and
 * account deletion. No mocks; the emulator is the server under test.
 */
import assert from "node:assert/strict";
import net from "node:net";
import { describe, it } from "node:test";

const AUTH_BASE = "http://127.0.0.1:9099";
const API_KEY = "demo-api-key";

type AuthResponseBody = {
  localId?: string;
  idToken?: string;
  email?: string;
  registered?: boolean;
  error?: { message?: string };
};

async function authRequest(
  methodPath: string,
  body: Record<string, unknown>,
  idToken?: string
): Promise<{ status: number; json: AuthResponseBody }> {
  // Identity Toolkit authenticates accounts:update / accounts:delete via an
  // `idToken` field in the BODY (not an Authorization: Bearer header — that
  // is rejected with 401 by the emulator and production alike).
  const payload = idToken ? { ...body, idToken } : body;
  const res = await fetch(
    `${AUTH_BASE}/identitytoolkit.googleapis.com/v1/${methodPath}?key=${API_KEY}`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    }
  );
  const json = (await res.json().catch(() => ({}))) as AuthResponseBody;
  return { status: res.status, json };
}

function decodeJwtPayload(token: string): Record<string, unknown> {
  const payload = token.split(".")[1];
  assert.ok(payload, "token has a payload segment");
  return JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
}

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
      throw new Error(`Auth emulator port ${port} did not open in ${timeoutMs}ms`);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
}

const email = `auth-test-${Date.now()}-${Math.random().toString(36).slice(2, 8)}@trailmind.test`;
const password = "Sup3r-Secret!Pass";

describe("auth emulator", () => {
  it("is reachable before any test runs", async () => {
    await waitForPort(9099);
  });

  let localId = "";
  let idToken = "";

  it("creates an account and issues a token whose subject matches the uid", async () => {
    const { status, json } = await authRequest("accounts:signUp", {
      email,
      password,
      returnSecureToken: true,
    });
    assert.equal(status, 200, JSON.stringify(json));
    assert.ok(json.localId, "returns localId");
    assert.ok(json.idToken, "returns idToken");
    localId = json.localId!;
    idToken = json.idToken!;

    const claims = decodeJwtPayload(idToken);
    assert.equal(claims.sub, localId, "token sub == uid");
    assert.equal(claims.email, email);
  });

  it("rejects a duplicate sign-up", async () => {
    const { status, json } = await authRequest("accounts:signUp", {
      email,
      password,
      returnSecureToken: true,
    });
    assert.equal(status, 400);
    assert.match(json.error?.message ?? "", /EMAIL_EXISTS/);
  });

  it("rejects a wrong password", async () => {
    const { status, json } = await authRequest(
      "accounts:signInWithPassword",
      { email, password: "not-the-password", returnSecureToken: true }
    );
    assert.equal(status, 400);
    assert.match(
      json.error?.message ?? "",
      /INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/
    );
  });

  it("accepts the correct password and the emulator honors the token", async () => {
    const { status, json } = await authRequest("accounts:signInWithPassword", {
      email,
      password,
      returnSecureToken: true,
    });
    assert.equal(status, 200, JSON.stringify(json));
    idToken = json.idToken!;
    assert.equal(decodeJwtPayload(idToken).sub, localId);

    // accounts:update presenting the idToken in the body → emulator validates it.
    const profile = await authRequest(
      "accounts:update",
      { displayName: "TrailMind Tester", returnSecureToken: false },
      idToken
    );
    assert.equal(profile.status, 200, JSON.stringify(profile.json));
    assert.equal(profile.json.displayName, "TrailMind Tester");
  });

  it("deletes the account; later sign-in attempts fail", async () => {
    const del = await authRequest("accounts:delete", {}, idToken);
    assert.equal(del.status, 200, JSON.stringify(del.json));

    const again = await authRequest("accounts:signInWithPassword", {
      email,
      password,
      returnSecureToken: true,
    });
    assert.equal(again.status, 400);
    assert.match(
      again.json.error?.message ?? "",
      /USER_NOT_FOUND|EMAIL_NOT_FOUND|INVALID_PASSWORD|INVALID_LOGIN_CREDENTIALS/
    );
  });
});
