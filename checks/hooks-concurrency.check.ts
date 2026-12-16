import test from "node:test";
import assert from "node:assert/strict";
import { createHooks } from "../src/hooks.ts";

// Regressao achada no teste de integracao REAL (OpenCode 2.4.2): uma sessao manda DUAS
// requisicoes ao mesmo tempo (titulo + principal). O host entrega, no http.response, o MESMO
// objeto Request do http.request (confirmado com sonda). Conta e copia do pedido devem ficar
// atreladas ao Request, nao a sessao.
//
// Escrito pelo architect (nao pelo qa-engineer) porque o cenario veio do log real.

const KEYS: Record<string, string> = { a: "sk-FAKE0123456789abcdef", b: "sk-FAKE0987654321fedcba" };

const config = () => ({
  version: 1,
  providers: { mock: { accounts: [{ name: "a", env: "KA" }, { name: "b", env: "KB" }] } },
});

function setup(fetchImpl: (url: string, init: any) => Promise<Response>) {
  const logs: any[] = [];
  const hooks = createHooks({
    store: { get: config },
    readKey: (_p: string, acc: string) => KEYS[acc] ?? null,
    fetch: fetchImpl as any,
    log: (e: any) => logs.push(e),
  });
  return { hooks, logs };
}

async function start(hooks: any, sid: string, body: string) {
  const headers: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: sid, agent: "ag", model: { providerID: "mock" }, kind: "primary", headers });
  const request = new Request("http://127.0.0.1:9911/v1/chat/completions", { method: "POST", body });
  await hooks.httpRequest({ sessionID: sid, agent: "ag", model: { providerID: "mock" }, request });
  return request;
}

test("duas requisicoes simultaneas na mesma sessao: cada uma reenvia o SEU corpo", async () => {
  const sent: Array<{ key: string; body: string }> = [];
  const { hooks } = setup(async (_url, init) => {
    sent.push({ key: String(init.headers.Authorization ?? init.headers.authorization), body: String(init.body) });
    return new Response("ok", { status: 200 });
  });

  const titulo = await start(hooks, "s1", "CORPO-TITULO");
  const principal = await start(hooks, "s1", "CORPO-PRINCIPAL");

  const evP = { sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: principal, response: new Response("x", { status: 429 }) };
  const evT = { sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: titulo, response: new Response("x", { status: 429 }) };
  await hooks.httpResponse(evP);
  await hooks.httpResponse(evT);

  assert.equal(evP.response.status, 200);
  assert.equal(evT.response.status, 200);
  const bodies = sent.map((s) => s.body).sort();
  assert.deepEqual(bodies, ["CORPO-PRINCIPAL", "CORPO-TITULO"]);
});

test("429 da conta A em duas requisicoes simultaneas NAO poe a conta B em cooldown", async () => {
  const { hooks, logs } = setup(async () => new Response("ok", { status: 200 }));

  const titulo = await start(hooks, "s1", "T");
  const principal = await start(hooks, "s1", "P");

  // o primeiro 429 move a sessao para B; o segundo 429 ainda pertence a requisicao feita com A
  await hooks.httpResponse({ sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: principal, response: new Response("x", { status: 429 }) });
  await hooks.httpResponse({ sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: titulo, response: new Response("x", { status: 429 }) });

  assert.equal(logs.some((l) => l.ev === "exhausted"), false, "B foi tratada como esgotada por engano");
  assert.equal(logs.filter((l) => l.ev === "failover").length >= 1, true);
  assert.equal(logs.every((l) => l.from === undefined || l.from === "a"), true, "falha atribuida a conta errada");

  // B continua utilizavel: uma sessao nova ainda recebe conta (nao vira no_account)
  const h = {} as Record<string, string>;
  await hooks.modelRequest({ sessionID: "s2", agent: "ag", model: { providerID: "mock" }, kind: "primary", headers: h });
  assert.equal(logs.some((l) => l.ev === "no_account"), false);
});

test("a falha e atribuida a conta usada NA requisicao, mesmo se a sessao ja mudou de conta", async () => {
  const { hooks, logs } = setup(async () => new Response("ok", { status: 200 }));

  const r1 = await start(hooks, "s1", "R1"); // feita com A
  // outra requisicao da sessao falha primeiro e leva a sessao para B
  const r2 = await start(hooks, "s1", "R2");
  await hooks.httpResponse({ sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: r2, response: new Response("x", { status: 401 }) });

  // R1 (feita com A) responde 200: nao pode contar como sucesso/falha da conta B
  const ev1 = { sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: r1, response: new Response("fine", { status: 200 }) };
  await hooks.httpResponse(ev1);

  assert.equal(ev1.response.status, 200);
  assert.equal(logs.filter((l) => l.ev === "exhausted").length, 0);
});

test("requisicao sem copia (nunca passou por httpRequest) devolve a resposta original", async () => {
  let fetched = 0;
  const { hooks } = setup(async () => (fetched++, new Response("ok", { status: 200 })));
  const orphan = new Request("http://127.0.0.1:9911/v1/chat/completions", { method: "POST", body: "O" });
  const ev = { sessionID: "s9", agent: "ag", model: { providerID: "mock" }, request: orphan, response: new Response("x", { status: 429 }) };
  await hooks.httpResponse(ev);
  assert.equal(ev.response.status, 429);
  assert.equal(fetched, 0);
});

// Decisao deliberada (achada no teste real): com TODAS as contas em cooldown o plugin nao volta para a chave
// de preenchimento do provider (que nao e valida); o ultimo recurso e reenviar pela ultima conta atribuida
// (o cooldown e so uma estimativa e o retry nativo do OpenCode pode acertar quando a conta voltar).
test("todas as contas em cooldown: loga no_account e ainda envia pela ultima conta atribuida", async () => {
  const { hooks, logs } = setup(async () => new Response("rate", { status: 429 }));

  const req = await start(hooks, "s1", "P");
  const ev = { sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: req, response: new Response("x", { status: 429 }) };
  await hooks.httpResponse(ev); // A e B falham: as duas entram em cooldown
  assert.equal(ev.response.status, 429);
  assert.equal(logs.some((l) => l.ev === "exhausted"), true);

  // proxima tentativa da MESMA sessao (retry nativo do host)
  const headers: Record<string, string> = { authorization: "Bearer PREENCHIMENTO" };
  await hooks.modelRequest({ sessionID: "s1", agent: "ag", model: { providerID: "mock" }, kind: "primary", headers });
  assert.equal(logs.some((l) => l.ev === "no_account"), true);
  assert.equal(headers.authorization, "Bearer PREENCHIMENTO", "model.request nao inventa conta");

  const retry = new Request("http://127.0.0.1:9911/v1/chat/completions", { method: "POST", body: "P2" });
  await hooks.httpRequest({ sessionID: "s1", agent: "ag", model: { providerID: "mock" }, request: retry });
  const auth = retry.headers.get("authorization") ?? "";
  assert.ok(auth === `Bearer ${KEYS.a}` || auth === `Bearer ${KEYS.b}`, "deve usar uma conta real, nao o preenchimento");
});
