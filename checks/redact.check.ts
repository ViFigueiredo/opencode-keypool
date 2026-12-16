import test from "node:test";
import assert from "node:assert/strict";
import { redact } from "../src/redact.ts";

const FAKE_SECRET = "sk-FAKE0123456789abcdef";
const FAKE_BEARER = "Bearer ghp_FAKE0123456789abcdef0123";

test("redact: mascara padrões de segredo conhecidos (sk-, oc_, Bearer, ghp_)", () => {
  const input = `Erro ao autenticar com ${FAKE_SECRET} e token ${FAKE_BEARER} e oc_FAKE123.`;
  const result = redact(input);

  assert.equal(result.includes("sk-"), false);
  assert.equal(result.includes("ghp_"), false);
  assert.equal(result.includes("oc_"), false);
  assert.equal(result.includes("Bearer"), false);
  assert.ok(result.includes("<omitido>"));
});

test("redact: colapsa espaços múltiplos e trunca no limite max (padrão 200)", () => {
  const text = "palavra1    palavra2\n\n  " + "a".repeat(300);
  const result = redact(text);

  assert.equal(result.includes("    "), false);
  assert.equal(result.length <= 200, true);
});

test("redact: respeita parâmetro max customizado", () => {
  const text = "1234567890abcdef";
  const result = redact(text, 5);
  assert.equal(result.length <= 5, true);
});
