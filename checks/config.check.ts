import test from "node:test";
import assert from "node:assert/strict";
import { parseConfig } from "../src/config.ts";

const FAKE_SECRET = "sk-FAKE0123456789abcdef";

test("config: aceita JSONC válido com comentários e todas as opções do SDD §4", () => {
  const jsonc = `
    // Comentário de exemplo
    {
      "version": 1,
      "providers": {
        "anthropic": {
          "accounts": [
            { "name": "acc-1", "keyFile": "~/.config/key1" }
          ]
        }
      },
      "sticky": { "requests": 5 },
      "failoverStatuses": [401, 429],
      "cooldownMs": { "rateLimit": 120000, "auth": 3600000 }
    }
  `;

  const res = parseConfig(jsonc);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.value.version, 1);
    assert.equal(res.value.sticky.requests, 5);
  }
});

test("config: rejeita versão diferente de 1", () => {
  const jsonc = JSON.stringify({ version: 2, providers: { p: { accounts: [{ name: "a", env: "E" }] } } });
  const res = parseConfig(jsonc);
  assert.equal(res.ok, false);
});

test("config: rejeita nome de conta inválido ou duplicado", () => {
  const jsonc = JSON.stringify({
    version: 1,
    providers: {
      p: {
        accounts: [
          { name: "invalid name!", env: "E" },
          { name: "acc1", env: "E1" },
          { name: "acc1", env: "E2" } // duplicado
        ]
      }
    }
  });
  const res = parseConfig(jsonc);
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.ok(res.errors.some(e => e.includes("name")));
  }
});

test("config: rejeita conta sem keyFile nem env, ou com ambos", () => {
  const c1 = JSON.stringify({ version: 1, providers: { p: { accounts: [{ name: "acc" }] } } });
  assert.equal(parseConfig(c1).ok, false);

  const c2 = JSON.stringify({ version: 1, providers: { p: { accounts: [{ name: "acc", keyFile: "k", env: "e" }] } } });
  assert.equal(parseConfig(c2).ok, false);
});

test("config: rejeita sticky inválido", () => {
  const c = JSON.stringify({
    version: 1,
    providers: { p: { accounts: [{ name: "acc", env: "E" }] } },
    sticky: "invalid-mode"
  });
  assert.equal(parseConfig(c).ok, false);
});

test("config: rejeita failoverStatuses ou cooldownMs inválidos", () => {
  const c = JSON.stringify({
    version: 1,
    providers: { p: { accounts: [{ name: "acc", env: "E" }] } },
    failoverStatuses: [999] // fora de 100-599
  });
  assert.equal(parseConfig(c).ok, false);
});

test("config: REJEITA chaves em claro em qualquer string e NÃO ecoa o valor no erro", () => {
  const malicious = JSON.stringify({
    version: 1,
    providers: {
      p: {
        accounts: [
          { name: "acc", env: FAKE_SECRET } // chave em claro no campo env
        ]
      }
    }
  });

  const res = parseConfig(malicious);
  assert.equal(res.ok, false);
  if (!res.ok) {
    for (const err of res.errors) {
      assert.equal(err.includes(FAKE_SECRET), false, "Mensagem de erro não deve ecoar a chave secreta!");
    }
  }
});
