import test from "node:test";
import assert from "node:assert/strict";
import { createPicker, MAX_SESSIONS } from "../src/picker.ts";

test("picker: MAX_SESSIONS é exportado como 500", () => {
  assert.equal(MAX_SESSIONS, 500);
});

test("picker: round robin entre sessões novas com contas válidas", () => {
  const accounts = ["acc1", "acc2", "acc3"];
  const p = createPicker({
    accounts,
    hasKey: () => true,
    sticky: "session"
  });

  assert.equal(p.pick("sess-1"), "acc1");
  assert.equal(p.pick("sess-2"), "acc2");
  assert.equal(p.pick("sess-3"), "acc3");
  assert.equal(p.pick("sess-4"), "acc1");
});

test("picker: ignora contas sem chave legível", () => {
  const accounts = ["acc1", "acc2", "acc3"];
  const p = createPicker({
    accounts,
    hasKey: (acc) => acc !== "acc2",
    sticky: "session"
  });

  assert.equal(p.pick("sess-a"), "acc1");
  assert.equal(p.pick("sess-b"), "acc3");
  assert.equal(p.pick("sess-c"), "acc1");
});

test("picker: sticky 'session' mantém a mesma conta para a mesma sessão", () => {
  const p = createPicker({
    accounts: ["acc1", "acc2"],
    hasKey: () => true,
    sticky: "session"
  });

  const first = p.pick("sess-sticky");
  assert.equal(p.pick("sess-sticky"), first);
  assert.equal(p.pick("sess-sticky"), first);
});

test("picker: sticky com contagem de requests troca de conta após N picks", () => {
  const p = createPicker({
    accounts: ["acc1", "acc2"],
    hasKey: () => true,
    sticky: { requests: 2 }
  });

  const first = p.pick("sess-req");
  assert.equal(p.pick("sess-req"), first); // 1º e 2º pick na mesma conta
  const second = p.pick("sess-req");       // 3º pick deve rotacionar
  assert.notEqual(second, first);
});

test("picker: relatório de status 429 coloca conta em cooldown por rateLimit", () => {
  let now = 1000;
  const p = createPicker({
    accounts: ["acc1", "acc2"],
    hasKey: () => true,
    sticky: "session",
    now: () => now,
    failoverStatuses: [401, 429],
    cooldownMs: { rateLimit: 5000, auth: 60000 }
  });

  assert.equal(p.pick("s1"), "acc1");
  assert.equal(p.report("acc1", 429), true);
  assert.equal(p.cooldownUntil("acc1"), 6000);

  // acc1 está em cooldown, deve escolher acc2
  assert.equal(p.pick("s2"), "acc2");
});

test("picker: relatório de status 401 coloca conta em cooldown por auth", () => {
  let now = 2000;
  const p = createPicker({
    accounts: ["acc1", "acc2"],
    hasKey: () => true,
    sticky: "session",
    now: () => now,
    failoverStatuses: [401, 429],
    cooldownMs: { rateLimit: 5000, auth: 10000 }
  });

  assert.equal(p.pick("s1"), "acc1");
  assert.equal(p.report("acc1", 401), true);
  assert.equal(p.cooldownUntil("acc1"), 12000);
});

test("picker: cooldown expira após o tempo estipulado", () => {
  let now = 1000;
  const p = createPicker({
    accounts: ["acc1"],
    hasKey: () => true,
    now: () => now,
    cooldownMs: { rateLimit: 1000, auth: 1000 }
  });

  assert.equal(p.pick("s1"), "acc1");
  p.report("acc1", 429);
  assert.equal(p.pick("s1"), null); // Em cooldown

  now = 2500; // Passou o tempo
  assert.equal(p.pick("s1"), "acc1"); // Cooldown expirado
});

test("picker: status fora da lista de failover retorna false e não altera cooldown", () => {
  const p = createPicker({
    accounts: ["acc1"],
    hasKey: () => true,
    failoverStatuses: [401, 429]
  });

  assert.equal(p.report("acc1", 200), false);
  assert.equal(p.cooldownUntil("acc1"), 0);
});

test("picker: retorna null quando todas as contas estão indisponíveis ou sem chave", () => {
  const p = createPicker({
    accounts: ["acc1"],
    hasKey: () => false
  });

  assert.equal(p.pick("s1"), null);
});

test("picker: assignedTo retorna a conta atribuída à sessão", () => {
  const p = createPicker({
    accounts: ["acc1", "acc2"],
    hasKey: () => true,
    sticky: "session"
  });

  assert.equal(p.assignedTo("s-new"), undefined);
  const picked = p.pick("s-new");
  assert.equal(p.assignedTo("s-new"), picked);
});
