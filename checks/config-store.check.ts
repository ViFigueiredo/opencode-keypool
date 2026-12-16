import test from "node:test";
import assert from "node:assert/strict";
import { createConfigStore } from "../src/config-store.ts";

const FAKE_SECRET = "sk-FAKE0123456789abcdef";

test("config-store: arquivo ausente retorna get() null e errors() []", () => {
  const store = createConfigStore("missing.jsonc", {
    read: () => { throw new Error("ENOENT"); },
    mtimeMs: () => 0
  });

  assert.equal(store.get(), null);
  assert.deepEqual(store.errors(), []);
});

test("config-store: arquivo criado depois passa a valer quando o mtime muda", () => {
  let content: string | null = null;
  let mtime = 0;

  const store = createConfigStore("dynamic.jsonc", {
    read: () => {
      if (!content) throw new Error("ENOENT");
      return content;
    },
    mtimeMs: () => mtime
  });

  assert.equal(store.get(), null);

  // Criado depois
  content = JSON.stringify({ version: 1, providers: { p: { accounts: [{ name: "a1", env: "E" }] } } });
  mtime = 150;

  const cfg = store.get();
  assert.ok(cfg);
  assert.equal(cfg.version, 1);
});

test("config-store: mtime igual não relê do io (contador de chamadas)", () => {
  let reads = 0;
  const store = createConfigStore("cached.jsonc", {
    read: () => {
      reads++;
      return JSON.stringify({ version: 1, providers: { p: { accounts: [{ name: "a1", env: "E" }] } } });
    },
    mtimeMs: () => 1000
  });

  store.get();
  store.get();
  store.get();
  assert.equal(reads, 1, "Deve ler apenas uma vez com mtime fixo");
});

test("config-store: config inválida após uma válida mantém a última válida e errors() não vaza segredo", () => {
  let currentContent = JSON.stringify({ version: 1, providers: { p: { accounts: [{ name: "a1", env: "E" }] } } });
  let mtime = 100;

  const store = createConfigStore("valid-then-invalid.jsonc", {
    read: () => currentContent,
    mtimeMs: () => mtime
  });

  const validCfg = store.get();
  assert.ok(validCfg);

  // Torna inválida com chave em claro FAKE_SECRET
  currentContent = JSON.stringify({
    version: 1,
    providers: {
      p: {
        accounts: [{ name: "acc", env: FAKE_SECRET }]
      }
    }
  });
  mtime = 200;

  const keptCfg = store.get();
  assert.deepEqual(keptCfg, validCfg, "Deve manter a última config válida");

  const errs = store.errors();
  assert.ok(errs.length > 0);
  for (const err of errs) {
    assert.equal(err.includes(FAKE_SECRET), false, "Erro não pode vazar o segredo fictício!");
  }
});

test("config-store: io.read lançando exceção não lança e mantém a última válida", () => {
  let shouldThrow = false;
  let mtime = 100;

  const store = createConfigStore("throw.jsonc", {
    read: () => {
      if (shouldThrow) throw new Error("Erro catastrófico no disco");
      return JSON.stringify({ version: 1, providers: { p: { accounts: [{ name: "a1", env: "E" }] } } });
    },
    mtimeMs: () => mtime
  });

  const c1 = store.get();
  assert.ok(c1);

  shouldThrow = true;
  mtime = 200;

  assert.doesNotThrow(() => {
    const c2 = store.get();
    assert.deepEqual(c2, c1);
  });
  assert.ok(store.errors().length > 0);
});
