import test from "node:test";
import assert from "node:assert/strict";
import { redact, containsSecret } from "../src/redact.ts";
import { createHooks } from "../src/hooks.ts";
import { readKey } from "../src/keys.ts";

// Endurecimentos vindos da revisao (design-patterns) e verificados empiricamente.
// Escrito pelo architect. Chaves abaixo sao FICTICIAS (formato, nao valor); o JWT e montado em partes
// para nao disparar scanners de segredo.

// ---------------------------------------------------------------- redacao
const SAMPLES: Record<string, string> = {
  "Google AIza": "AIza" + "SyA1234567890abcdefghijklmnopqrstuv",
  "JWT": ["eyJ" + "hbGciOiJIUzI1NiJ9", "eyJ" + "zdWIiOiIxMjM0NTY3ODkwIn0", "dBjftJeZ4CVPmB92K27uhbUJU1p1r"].join("."),
  "xAI xai-": "xai-" + "abcdefghijklmnopqrstuvwxyz123456",
  "Groq gsk_": "gsk_" + "abcdefghijklmnopqrstuvwxyz123456",
  "HuggingFace hf_": "hf_" + "abcdefghijklmnopqrstuvwxyz1234",
  "Perplexity pplx-": "pplx-" + "abcdefghijklmnopqrstuvwxyz1234",
};

for (const [nome, chave] of Object.entries(SAMPLES)) {
  test(`redact mascara chave ${nome} e nao deixa nenhum pedaco`, () => {
    const out = redact(`falhou com ${chave} no header`);
    assert.ok(out.includes("<omitido>"), "nao mascarou");
    assert.equal(out.includes(chave), false);
    assert.equal(out.includes(chave.slice(6, 20)), false, "sobrou parte da chave");
  });

  test(`containsSecret detecta ${nome} (config com chave em claro e recusada)`, () => {
    assert.equal(containsSecret(chave), true);
  });
}

test("redact nao mascara nomes comuns parecidos (sem falso positivo)", () => {
  for (const ok of ["hf_main", "conta-xai-principal", "gsk_a", "pplx-1", "eyJ", "AIza", "chave-de-teste", "minha_conta_gh"]) {
    assert.equal(redact(ok), ok, `mascarou indevidamente: ${ok}`);
    assert.equal(containsSecret(ok), false, `falso positivo: ${ok}`);
  }
});

// ---------------------------------------------------------------- reenvio
const KEYS: Record<string, string> = { a: "sk-FAKE0123456789abcdef", b: "sk-FAKE0987654321fedcba" };
const config = () => ({
  version: 1,
  providers: { mock: { accounts: [{ name: "a", env: "KA" }, { name: "b", env: "KB" }] } },
});

async function iniciar(hooks: any, sid: string, body: string, headers: Record<string, string> = {}) {
  await hooks.modelRequest({ sessionID: sid, agent: "ag", model: { providerID: "mock" }, kind: "primary", headers: {} });
  const request = new Request("http://127.0.0.1:9911/v1/chat/completions", { method: "POST", body, headers });
  await hooks.httpRequest({ sessionID: sid, agent: "ag", model: { providerID: "mock" }, request });
  return request;
}

const evento = (sid: string, request: Request, status: number) => ({
  sessionID: sid,
  agent: "ag",
  model: { providerID: "mock" },
  request,
  response: new Response("x", { status }),
});

test("reenvio sem resposta dentro do prazo e abortado e devolve a resposta original (nao pendura)", async () => {
  const hooks = createHooks({
    store: { get: config },
    readKey: (_p: string, acc: string) => KEYS[acc] ?? null,
    resendTimeoutMs: 30,
    fetch: ((_url: string, init: any) =>
      new Promise<Response>((_res, rej) => init.signal.addEventListener("abort", () => rej(new Error("abortado"))))) as any,
  } as any);
  const req = await iniciar(hooks, "s1", "CORPO");
  const ev = evento("s1", req, 429);
  const t0 = Date.now();
  await hooks.httpResponse(ev);
  assert.ok(Date.now() - t0 < 1500, "esperou demais pelo reenvio");
  assert.equal(ev.response.status, 429, "deve manter a resposta original");
});

test("o prazo vale so ate os headers: um corpo em streaming mais lento que o prazo NAO e cortado", async () => {
  const hooks = createHooks({
    store: { get: config },
    readKey: (_p: string, acc: string) => KEYS[acc] ?? null,
    resendTimeoutMs: 25,
    fetch: (async () => {
      const stream = new ReadableStream({
        async start(c) {
          await new Promise((r) => setTimeout(r, 120)); // bem depois do prazo
          c.enqueue(new TextEncoder().encode("resposta-completa"));
          c.close();
        },
      });
      return new Response(stream, { status: 200 });
    }) as any,
  } as any);
  const req = await iniciar(hooks, "s1", "CORPO");
  const ev = evento("s1", req, 429);
  await hooks.httpResponse(ev);
  assert.equal(ev.response.status, 200);
  assert.equal(await ev.response.text(), "resposta-completa", "o streaming foi abortado pelo prazo");
});

test("o reenvio respeita o sinal de cancelamento do host", async () => {
  const host = new AbortController();
  let visto: AbortSignal | undefined;
  const hooks = createHooks({
    store: { get: config },
    readKey: (_p: string, acc: string) => KEYS[acc] ?? null,
    resendTimeoutMs: 5000,
    fetch: (async (_u: string, init: any) => {
      visto = init.signal;
      return new Response("ok", { status: 200 });
    }) as any,
  } as any);
  const req = new Request("http://127.0.0.1:9911/v1/chat/completions", { method: "POST", body: "C", signal: host.signal });
  await hooks.modelRequest({ sessionID: "s1", agent: "ag", model: { providerID: "mock" }, kind: "primary", headers: {} });
  await hooks.httpRequest({ sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: req });
  await hooks.httpResponse(evento("s1", req, 429));
  assert.ok(visto, "fetch nao recebeu signal");
  host.abort();
  assert.equal(visto!.aborted, true, "cancelar no host deve cancelar o reenvio");
});

// ---------------------------------------------------------------- corpo grande
test("corpo maior que o limite nao e copiado: sem copia, sem reenvio, sem erro", async () => {
  let fetches = 0;
  const hooks = createHooks({
    store: { get: config },
    readKey: (_p: string, acc: string) => KEYS[acc] ?? null,
    maxCopyBytes: 16,
    fetch: (async () => (fetches++, new Response("ok", { status: 200 }))) as any,
  } as any);
  const req = await iniciar(hooks, "s1", "x".repeat(200));
  const ev = evento("s1", req, 429);
  await hooks.httpResponse(ev);
  assert.equal(fetches, 0);
  assert.equal(ev.response.status, 429);
});

test("corpo dentro do limite continua com failover", async () => {
  let fetches = 0;
  const hooks = createHooks({
    store: { get: config },
    readKey: (_p: string, acc: string) => KEYS[acc] ?? null,
    maxCopyBytes: 1024,
    fetch: (async () => (fetches++, new Response("ok", { status: 200 }))) as any,
  } as any);
  const req = await iniciar(hooks, "s1", "pequeno");
  const ev = evento("s1", req, 429);
  await hooks.httpResponse(ev);
  assert.equal(fetches, 1);
  assert.equal(ev.response.status, 200);
});

test("o limite usa BYTES, nao caracteres (acentos e emoji contam inteiro)", async () => {
  let fetches = 0;
  const hooks = createHooks({
    store: { get: config },
    readKey: (_p: string, acc: string) => KEYS[acc] ?? null,
    maxCopyBytes: 10,
    fetch: (async () => (fetches++, new Response("ok", { status: 200 }))) as any,
  } as any);
  const req = await iniciar(hooks, "s1", "ção😀ção"); // 8 caracteres, bem mais de 10 bytes
  await hooks.httpResponse(evento("s1", req, 429));
  assert.equal(fetches, 0);
});

// ---------------------------------------------------------------- permissoes (Windows)
const ioBase = (mode: number, platform: string) => ({
  read: () => "chave-ficticia\n",
  statMode: () => mode,
  env: {},
  home: "/home/u",
  platform,
});

test("keys: em Linux, arquivo legivel por outros e recusado", () => {
  const r = readKey({ name: "a", keyFile: "/x/k" }, ioBase(0o644, "linux") as any);
  assert.equal(r.key, null);
  assert.equal(r.problem, "insecure-permissions");
});

test("keys: em Windows os bits POSIX nao significam nada: nao recusa por permissao", () => {
  const r = readKey({ name: "a", keyFile: "C:/k" }, ioBase(0o666, "win32") as any);
  assert.equal(r.key, "chave-ficticia");
  assert.equal(r.problem, undefined);
});
