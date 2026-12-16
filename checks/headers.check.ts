import test from "node:test";
import assert from "node:assert/strict";
import { applyAuth, PRESETS } from "../src/headers.ts";

const FAKE_SECRET = "sk-FAKE0123456789abcdef";

test("headers: PRESETS exporta opencode-go", () => {
  assert.ok(Array.isArray(PRESETS));
  assert.ok(PRESETS.includes("opencode-go"));
});

test("headers: aplica Bearer token por padrão sem mutar o objeto de entrada", () => {
  const orig = { "content-type": "application/json", "authorization": "Old" };
  const res = applyAuth(orig, { key: FAKE_SECRET });

  assert.equal(orig["authorization"], "Old");
  assert.equal(res["authorization"], `Bearer ${FAKE_SECRET}`);
  assert.equal(res["content-type"], "application/json");
});

test("headers: remove duplicatas de header em qualquer caixa", () => {
  const orig = { "AUTHORIZATION": "Bearer old", "Authorization": "Bearer older", "authORIZATION": "oldest" };
  const res = applyAuth(orig, { key: FAKE_SECRET });

  assert.equal(res["authorization"], `Bearer ${FAKE_SECRET}`);
  assert.equal(Object.keys(res).filter(k => k.toLowerCase() === "authorization").length, 1);
});

test("headers: suporte a header personalizado sem scheme", () => {
  const res = applyAuth({}, { key: FAKE_SECRET, auth: { header: "x-api-key" } });
  assert.equal(res["x-api-key"], FAKE_SECRET);
  assert.equal(res["authorization"], undefined);
});

test("headers: preset opencode-go adiciona x-opencode-session e User-Agent removendo existentes em qualquer caixa", () => {
  const orig = {
    "X-OPENCODE-SESSION": "old-session",
    "user-agent": "old-agent",
    "Custom": "value"
  };

  const res = applyAuth(orig, {
    key: FAKE_SECRET,
    sessionID: "sess-123",
    preset: "opencode-go"
  });

  assert.equal(res["x-opencode-session"], "sess-123");
  assert.match(res["user-agent"] || "", /^opencode-multikey\//);
  assert.equal(res["Custom"], "value");
  assert.equal(Object.keys(res).filter(k => k.toLowerCase() === "x-opencode-session").length, 1);
});

test("headers: preset desconhecido lança Error com mensagem limpa que NÃO contém a chave", () => {
  assert.throws(
    () => {
      applyAuth({}, { key: FAKE_SECRET, preset: "inexistente" });
    },
    (err: any) => {
      assert.equal(err instanceof Error, true);
      assert.equal(err.message.includes(FAKE_SECRET), false, "Erro não deve vazar segredos!");
      return true;
    }
  );
});
