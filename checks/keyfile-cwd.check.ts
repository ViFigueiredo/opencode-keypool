import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseConfig } from "../src/config.ts";
import { createHooks } from "../src/hooks.ts";
import { setupServer } from "../src/server.ts";

// Regressao achada na instalacao limpa (container Docker, `opencode plugin add`): a validacao recusava qualquer
// keyFile DENTRO do process.cwd(). O cwd do servico do OpenCode depende de quem o iniciou; com cwd = $HOME todas as
// chaves em ~/.config/opencode/secrets viravam "inseguras", a config inteira ficava invalida e o plugin ficava
// inerte EM SILENCIO. A validade da config nao pode depender de onde o processo foi iniciado.
// Escrito pelo architect.

const cfg = (keyFile: string) =>
  JSON.stringify({ version: 1, providers: { go: { accounts: [{ name: "a", keyFile }] } } });

function emDiretorio<T>(dir: string, fn: () => T): T {
  const antes = process.cwd();
  process.chdir(dir);
  try {
    return fn();
  } finally {
    process.chdir(antes);
  }
}

test("keyFile DENTRO do cwd e aceito (o servico pode ter sido iniciado no home)", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mk-cwd-"));
  try {
    const key = path.join(dir, "secrets", "go_key");
    const r = emDiretorio(dir, () => parseConfig(cfg(key)));
    assert.equal(r.ok, true, JSON.stringify((r as any).errors));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("a validade nao depende do cwd: o mesmo texto da o mesmo resultado em cwds diferentes", () => {
  const a = fs.mkdtempSync(path.join(os.tmpdir(), "mk-a-"));
  const b = fs.mkdtempSync(path.join(os.tmpdir(), "mk-b-"));
  try {
    const texto = cfg(path.join(a, "k"));
    const ra = emDiretorio(a, () => parseConfig(texto));
    const rb = emDiretorio(b, () => parseConfig(texto));
    assert.equal(ra.ok, rb.ok);
    assert.equal(ra.ok, true);
  } finally {
    fs.rmSync(a, { recursive: true, force: true });
    fs.rmSync(b, { recursive: true, force: true });
  }
});

test("~/ continua aceito, qualquer que seja o cwd", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mk-cwd-"));
  try {
    const r = emDiretorio(dir, () => parseConfig(cfg("~/.config/opencode/secrets/go_key")));
    assert.equal(r.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test("keyFile RELATIVO e recusado (dependeria do cwd), com erro que nao ecoa o valor", () => {
  const r = parseConfig(cfg("secrets/MINHA-CHAVE-RELATIVA"));
  assert.equal(r.ok, false);
  const msg = JSON.stringify((r as any).errors);
  assert.match(msg, /keyFile/);
  assert.equal(msg.includes("MINHA-CHAVE-RELATIVA"), false);
});

test("keyFile com segmento .git continua recusado", () => {
  const r = parseConfig(cfg("/home/u/projeto/.git/secrets/key"));
  assert.equal(r.ok, false);
});

// ---------------------------------------------------------------- diagnostico (nada de silencio)
const store = (errors: string[]) => ({ get: () => null, errors: () => errors });

test("config invalida deixa rastro no log (config_invalid), uma vez por conjunto de erros", async () => {
  const logs: any[] = [];
  const hooks = createHooks({ store: store(["Conta com name inválido"]), log: (e: any) => logs.push(e) } as any);
  const ev = () => ({ sessionID: "s1", agent: "ag", model: { providerID: "go" }, kind: "primary", headers: {} as Record<string, string> });
  await hooks.modelRequest(ev());
  await hooks.modelRequest(ev());
  await hooks.modelRequest(ev());
  const inv = logs.filter((l) => l.ev === "config_invalid");
  assert.equal(inv.length, 1, "deve logar uma vez, nao a cada requisicao");
  assert.deepEqual(inv[0].errors, ["Conta com name inválido"]);
});

test("config_invalid muda de erro -> loga de novo; sem erros nao loga", async () => {
  const logs: any[] = [];
  let errors: string[] = [];
  const hooks = createHooks({ store: { get: () => null, errors: () => errors }, log: (e: any) => logs.push(e) } as any);
  const ev = () => ({ sessionID: "s1", agent: "ag", model: { providerID: "go" }, kind: "primary", headers: {} as Record<string, string> });
  await hooks.modelRequest(ev());
  assert.equal(logs.filter((l) => l.ev === "config_invalid").length, 0);
  errors = ["erro A"];
  await hooks.modelRequest(ev());
  errors = ["erro B"];
  await hooks.modelRequest(ev());
  assert.equal(logs.filter((l) => l.ev === "config_invalid").length, 2);
});

test("config_invalid nunca carrega chave nem trecho de chave", async () => {
  const logs: any[] = [];
  const hooks = createHooks({
    store: store(["valor ruim sk-" + "FAKE0123456789abcdef"]),
    log: (e: any) => logs.push(e),
  } as any);
  await hooks.modelRequest({ sessionID: "s1", agent: "ag", model: { providerID: "go" }, kind: "primary", headers: {} } as any);
  assert.equal(JSON.stringify(logs).includes("FAKE0123456789abcdef"), false);
});

// Achado no teste real: `errors()` do store so reflete a edicao depois que `get()` rele o arquivo. O hook precisa
// atualizar (get) ANTES de consultar os erros, senao a config invalida so aparece na requisicao seguinte (ou nunca).
test("config_invalid aparece na mesma requisicao em que o arquivo mudou (get() antes de errors())", async () => {
  const logs: any[] = [];
  let lido = false;
  const store = {
    get: () => {
      lido = true; // so aqui o store percebe a edicao
      return null;
    },
    errors: () => (lido ? ["Conta com name inválido"] : []),
  };
  const hooks = createHooks({ store, log: (e: any) => logs.push(e) } as any);
  await hooks.modelRequest({ sessionID: "s1", agent: "ag", model: { providerID: "go" }, kind: "primary", headers: {} } as any);
  assert.equal(logs.filter((l) => l.ev === "config_invalid").length, 1);
});

// Achado no teste real: o server.ts repassava so `get` do store aos hooks e descartava `errors`, entao o
// diagnostico de config invalida nunca chegava ao log no host de verdade (os testes dos hooks usavam um store
// falso que ja tinha `errors`).
test("setupServer repassa errors() do store aos hooks (senao a config invalida some em silencio)", async () => {
  let recebido: any;
  await setupServer(
    { session: { hook: async () => {} }, options: {} } as any,
    {
      env: {},
      createStore: (() => ({ get: () => null, errors: () => ["erro X"] })) as any,
      createHooks: ((o: any) => {
        recebido = o;
        return { modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} };
      }) as any,
    } as any,
  );
  assert.equal(typeof recebido.store.errors, "function");
  assert.deepEqual(recebido.store.errors(), ["erro X"]);
});

test("setupServer: errors() do store lancando nao derruba (devolve lista vazia)", async () => {
  let recebido: any;
  await setupServer(
    { session: { hook: async () => {} }, options: {} } as any,
    {
      env: {},
      createStore: (() => ({ get: () => null, errors: () => { throw new Error("boom"); } })) as any,
      createHooks: ((o: any) => {
        recebido = o;
        return { modelRequest: async () => {}, httpRequest: async () => {}, httpResponse: async () => {} };
      }) as any,
    } as any,
  );
  assert.deepEqual(recebido.store.errors(), []);
});
