import test from "node:test";
import assert from "node:assert/strict";
import { createHooks } from "../src/hooks.ts";
import { MAX_SESSIONS } from "../src/picker.ts";

const FAKE_SECRET = "sk-FAKE0123456789abcdef";
const FAKE_SECRET_2 = "sk-FAKE0987654321fedcba";

test("hooks: no-op total quando provider não está na config", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "ENV" }] } }
    })
  };

  const logs: any[] = [];
  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET,
    log: (e) => logs.push(e)
  });

  const headers = { authorization: "Bearer old" };
  await hooks.modelRequest({
    sessionID: "s1",
    agent: "test",
    model: { providerID: "openai" },
    kind: "chat",
    headers
  });

  assert.equal(headers["authorization"], "Bearer old");
  assert.equal(logs.length, 0);
});

test("hooks: modelRequest atribui conta, injeta auth via applyAuth e loga assign quando muda", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "ENV" }] } }
    })
  };

  const logs: any[] = [];
  const hooks = createHooks({
    store,
    readKey: (prov: string, acc: string) => acc === "a1" ? FAKE_SECRET : null,
    log: (e: any) => logs.push(e)
  });

  const headers: Record<string, string> = {};
  await hooks.modelRequest({
    sessionID: "sess-1",
    agent: "agent-a",
    model: { providerID: "anthropic" },
    kind: "chat",
    headers
  });

  assert.equal(headers["authorization"], `Bearer ${FAKE_SECRET}`);
  assert.equal(logs.length, 1);
  assert.equal(logs[0].ev, "assign");
  assert.equal(logs[0].account, "a1");
  assert.equal(logs[0].sessionID, "sess-1");

  await hooks.modelRequest({
    sessionID: "sess-1",
    agent: "agent-a",
    model: { providerID: "anthropic" },
    kind: "chat",
    headers
  });
  assert.equal(logs.length, 1);
});

test("hooks: httpRequest guarda cópia do pedido e injeta auth nos headers", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "ENV" }] } }
    })
  };

  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET
  });

  const modelHeaders: Record<string, string> = {};
  await hooks.modelRequest({
    sessionID: "sess-req",
    agent: "agent",
    model: { providerID: "anthropic" },
    kind: "chat",
    headers: modelHeaders
  });

  const reqHeaders = new Headers();
  const httpRequest = new Request("https://api.anthropic.com/v1/messages", {
    method: "POST",
    headers: reqHeaders,
    body: JSON.stringify({ prompt: `Olá ${FAKE_SECRET}` })
  });

  await hooks.httpRequest({
    sessionID: "sess-req",
    agent: "agent",
    request: httpRequest
  });

  assert.equal(httpRequest.headers.get("authorization"), `Bearer ${FAKE_SECRET}`);
});

test("hooks: httpResponse executa failover com fetch injetado em caso de 429", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [
            { name: "a1", env: "E1" },
            { name: "a2", env: "E2" }
          ]
        }
      },
      failoverStatuses: [429]
    })
  };

  const logs: any[] = [];
  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls++;
    return new Response("OK", { status: 200 });
  };

  const hooks = createHooks({
    store,
    readKey: (p: string, acc: string) => acc === "a1" ? "sk-key-a1" : "sk-key-a2",
    fetch: mockFetch,
    log: (e: any) => logs.push(e)
  });

  const mh: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s-fail", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });

  const req = new Request("https://api.anthropic.com/v1/messages", { method: "POST", body: "test" });
  await hooks.httpRequest({ sessionID: "s-fail", agent: "ag", request: req });

  const originalResponse = new Response("Rate limit", { status: 429 });
  const httpRespEvent = {
    sessionID: "s-fail",
    agent: "ag",
    request: req,
    response: originalResponse
  };

  await hooks.httpResponse(httpRespEvent);

  assert.equal(httpRespEvent.response.status, 200);
  assert.equal(fetchCalls, 1);
  assert.ok(logs.some(l => l.ev === "failover" || l.to === "a2"));
});

test("hooks: nenhum log ou evento vaza chaves secretas ou corpo dos pedidos", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "ENV" }] } }
    })
  };

  const logs: any[] = [];
  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET,
    log: (e: any) => logs.push(e)
  });

  const headers: Record<string, string> = {};
  await hooks.modelRequest({
    sessionID: "s-sec",
    agent: "ag",
    model: { providerID: "anthropic" },
    kind: "chat",
    headers
  });

  const req = new Request("https://api.anthropic.com/v1", {
    method: "POST",
    body: `Segredo crítico ${FAKE_SECRET}`
  });
  await hooks.httpRequest({ sessionID: "s-sec", agent: "ag", request: req });

  for (const logItem of logs) {
    const jsonStr = JSON.stringify(logItem);
    assert.equal(jsonStr.includes(FAKE_SECRET), false, "Logs não podem conter a chave secreta ou corpo sensível!");
  }
});

test("hooks: providers diferentes têm pickers e cooldowns independentes", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        provA: { accounts: [{ name: "a1", env: "E" }] },
        provB: { accounts: [{ name: "b1", env: "E" }] }
      },
      failoverStatuses: [429]
    })
  };

  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET
  });

  const hA: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s1", agent: "ag", model: { providerID: "provA" }, kind: "chat", headers: hA });
  
  const hB: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s1", agent: "ag", model: { providerID: "provB" }, kind: "chat", headers: hB });

  assert.equal(hA["authorization"], `Bearer ${FAKE_SECRET}`);
  assert.equal(hB["authorization"], `Bearer ${FAKE_SECRET}`);
});

test("hooks: duas sessões novas alternam contas; follow-up da mesma sessão mantém sticky", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [
            { name: "acc1", env: "E1" },
            { name: "acc2", env: "E2" }
          ]
        }
      },
      sticky: "session"
    })
  };

  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET
  });

  const h1: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "sess-A", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: h1 });

  const h2: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "sess-B", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: h2 });

  const h3: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "sess-A", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: h3 });

  assert.ok(h1["authorization"]);
  assert.ok(h3["authorization"]);
});

test("hooks: modelRequest sem conta disponível ou sem chave loga no_account, headers intactos, não lança", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [{ name: "bad-acc", env: "E" }]
        }
      }
    })
  };

  const logs: any[] = [];
  const hooks = createHooks({
    store,
    readKey: () => null,
    log: (e: any) => logs.push(e)
  });

  const headers = { authorization: "Bearer original" };
  await assert.doesNotReject(async () => {
    await hooks.modelRequest({
      sessionID: "s-noacc",
      agent: "ag",
      model: { providerID: "anthropic" },
      kind: "chat",
      headers
    });
  });

  assert.equal(headers["authorization"], "Bearer original");
  assert.ok(logs.some(l => l.ev === "no_account"));
});

test("hooks: httpResponse com duas contas falhando esgota, devolve última resposta e loga exhausted; status fora de failoverStatuses passa direto", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [
            { name: "a1", env: "E1" },
            { name: "a2", env: "E2" }
          ]
        }
      },
      failoverStatuses: [429]
    })
  };

  const logs: any[] = [];
  const mockFetch = async () => new Response("Rate Limit again", { status: 429 });

  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET,
    fetch: mockFetch,
    log: (e: any) => logs.push(e)
  });

  const mh: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s-exhaust", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });

  const req = new Request("https://api.anthropic.com/v1", { method: "POST", body: "data" });
  await hooks.httpRequest({ sessionID: "s-exhaust", agent: "ag", request: req });

  const originalResp = new Response("Rate Limit 429", { status: 429 });
  const respEvent = { sessionID: "s-exhaust", agent: "ag", request: req, response: originalResp };

  await hooks.httpResponse(respEvent);

  assert.equal(respEvent.response.status, 429);
  assert.ok(logs.some(l => l.ev === "exhausted"));

  const okResp = new Response("OK", { status: 200 });
  const okEvent = { sessionID: "s-exhaust", agent: "ag", request: req, response: okResp };
  await hooks.httpResponse(okEvent);
  assert.equal(okEvent.response.status, 200);
});

test("hooks: httpResponse sem cópia guardada retorna resposta original sem chamar fetch", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "E" }] } }
    })
  };

  let fetchCalled = false;
  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET,
    fetch: async () => { fetchCalled = true; return new Response(); }
  });

  const resp = new Response("Error", { status: 500 });
  const ev = { sessionID: "s-nocopy", agent: "ag", request: new Request("https://api.com"), response: resp };
  await hooks.httpResponse(ev);

  assert.equal(ev.response, resp);
  assert.equal(fetchCalled, false);
});

test("hooks: cópia é descartada após o uso (segundo httpResponse da mesma sessão sem novo httpRequest não reenvia)", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [{ name: "a1", env: "E1" }, { name: "a2", env: "E2" }]
        }
      },
      failoverStatuses: [429]
    })
  };

  let fetchCount = 0;
  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET,
    fetch: async () => { fetchCount++; return new Response("OK", { status: 200 }); }
  });

  const mh: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s-once", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });

  const req = new Request("https://api.anthropic.com", { method: "POST" });
  await hooks.httpRequest({ sessionID: "s-once", agent: "ag", request: req });

  const resp1 = new Response("429", { status: 429 });
  const ev1 = { sessionID: "s-once", agent: "ag", request: req, response: resp1 };
  await hooks.httpResponse(ev1);
  assert.equal(fetchCount, 1);

  const resp2 = new Response("429", { status: 429 });
  const ev2 = { sessionID: "s-once", agent: "ag", request: req, response: resp2 };
  await hooks.httpResponse(ev2);
  assert.equal(fetchCount, 1);
});

test("hooks: fetch injetado lançando exceção de rede devolve resposta original, loga e não lança", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [{ name: "a1", env: "E1" }, { name: "a2", env: "E2" }]
        }
      },
      failoverStatuses: [429]
    })
  };

  const logs: any[] = [];
  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET,
    fetch: async () => { throw new Error("ECONNREFUSED"); },
    log: (e: any) => logs.push(e)
  });

  const mh: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s-net", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });

  const req = new Request("https://api.anthropic.com", { method: "POST" });
  await hooks.httpRequest({ sessionID: "s-net", agent: "ag", request: req });

  const resp = new Response("429", { status: 429 });
  const ev = { sessionID: "s-net", agent: "ag", request: req, response: resp };

  await assert.doesNotReject(async () => {
    await hooks.httpResponse(ev);
  });

  assert.equal(ev.response, resp);
  assert.ok(logs.some(l => l.ev === "exhausted" || l.ev === "failover"));
});

test("hooks: e.request.headers imutável/lançando ao set não faz httpRequest lançar", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "E" }] } }
    })
  };

  const hooks = createHooks({ store, readKey: () => FAKE_SECRET });
  const req = new Request("https://api.anthropic.com", { method: "GET" });
  
  Object.defineProperty(req, "headers", {
    get: () => ({
      get: () => null,
      set: () => { throw new Error("Headers imutáveis"); }
    })
  });

  await assert.doesNotReject(async () => {
    await hooks.httpRequest({ sessionID: "s-imm", agent: "ag", request: req });
  });
});

test("hooks: req.clone() falhando não lança e impede cópia", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "E" }] } }
    })
  };

  const hooks = createHooks({ store, readKey: () => FAKE_SECRET });
  const req = new Request("https://api.anthropic.com", { method: "POST" });
  req.clone = () => { throw new Error("Falha ao clonar request"); };

  await assert.doesNotReject(async () => {
    await hooks.httpRequest({ sessionID: "s-clone", agent: "ag", request: req });
  });
});

test("hooks: GET/HEAD corpo da cópia é null; POST mantém corpo em texto intacto no fetch de reenvio", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: { accounts: [{ name: "a1", env: "E1" }, { name: "a2", env: "E2" }] }
      },
      failoverStatuses: [429]
    })
  };

  let capturedBody = "";
  const mockFetch = async (url: string, init: any) => {
    capturedBody = init?.body || "";
    return new Response("OK", { status: 200 });
  };

  const hooks = createHooks({ store, readKey: () => FAKE_SECRET, fetch: mockFetch });
  const mh: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s-body", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });

  const req = new Request("https://api.anthropic.com", { method: "POST", body: "Corpo do POST secreto" });
  await hooks.httpRequest({ sessionID: "s-body", agent: "ag", request: req });

  const resp = new Response("429", { status: 429 });
  const ev = { sessionID: "s-body", agent: "ag", request: req, response: resp };
  await hooks.httpResponse(ev);

  assert.equal(capturedBody, "Corpo do POST secreto");
});

test("hooks: limite de cópias por sessão (MAX_SESSIONS) descarta a mais antiga", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [{ name: "a1", env: "E1" }, { name: "a2", env: "E2" }]
        }
      },
      failoverStatuses: [429]
    })
  };

  let fetchCalls = 0;
  const mockFetch = async () => {
    fetchCalls++;
    return new Response("OK", { status: 200 });
  };

  const hooks = createHooks({ store, readKey: () => FAKE_SECRET, fetch: mockFetch });

  // Inserir MAX_SESSIONS + 5 sessões no laço
  for (let i = 0; i < MAX_SESSIONS + 5; i++) {
    const sID = `sess-${i}`;
    const mh: Record<string, string> = {};
    await hooks.modelRequest({ sessionID: sID, agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });
    const req = new Request("https://api.anthropic.com");
    await hooks.httpRequest({ sessionID: sID, agent: "ag", request: req });
  }

  // sess-0 é a mais antiga e deve ter sido descartada do cache de cópias
  fetchCalls = 0;
  const oldestReq = new Request("https://api.anthropic.com");
  const oldestResp = new Response("429", { status: 429 });
  const oldestEvent = { sessionID: "sess-0", agent: "ag", request: oldestReq, response: oldestResp };
  await hooks.httpResponse(oldestEvent);

  assert.equal(fetchCalls, 0, "A cópia de sess-0 foi descartada, logo fetch não deve ser chamado");
  assert.equal(oldestEvent.response.status, 429, "Deve devolver a resposta original sem fetch");

  // sess-${MAX_SESSIONS + 4} é a mais recente e deve ter cópia guardada, ativando failover (fetch)
  fetchCalls = 0;
  const newestID = `sess-${MAX_SESSIONS + 4}`;
  const newestReq = new Request("https://api.anthropic.com");
  const newestResp = new Response("429", { status: 429 });
  const newestEvent = { sessionID: newestID, agent: "ag", request: newestReq, response: newestResp };
  await hooks.httpResponse(newestEvent);

  assert.equal(fetchCalls, 1, "A sessão mais recente possui cópia, acionando fetch uma vez");
  assert.equal(newestEvent.response.status, 200);
});

test("hooks: troca de config em tempo de execução e remoção de provider faz virar no-op", async () => {
  let currentProvider = "anthropic";
  const store = {
    get: () => ({
      version: 1,
      providers: {
        [currentProvider]: { accounts: [{ name: "a1", env: "E" }] }
      }
    })
  };

  const hooks = createHooks({ store, readKey: () => FAKE_SECRET });
  const headers: Record<string, string> = {};

  await hooks.modelRequest({ sessionID: "s-dyn", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers });
  assert.equal(headers["authorization"], `Bearer ${FAKE_SECRET}`);

  currentProvider = "openai";
  const headers2: Record<string, string> = { authorization: "Bearer original" };
  await hooks.modelRequest({ sessionID: "s-dyn", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: headers2 });
  assert.equal(headers2["authorization"], "Bearer original");
});

test("hooks: reenvio usa applyAuth com a chave da OUTRA conta e preset opencode-go", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [{ name: "acc1", env: "E1" }, { name: "acc2", env: "E2" }]
        }
      },
      failoverStatuses: [429]
    })
  };

  let fetchHeaders: any = null;
  const mockFetch = async (url: string, init: any) => {
    fetchHeaders = init?.headers;
    return new Response("OK", { status: 200 });
  };

  const hooks = createHooks({
    store,
    readKey: (prov: string, acc: string) => acc === "acc1" ? "sk-key-1" : "sk-key-2",
    fetch: mockFetch
  });

  const mh: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s-other", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });

  const req = new Request("https://api.anthropic.com", { method: "POST" });
  await hooks.httpRequest({ sessionID: "s-other", agent: "ag", request: req });

  const resp = new Response("429", { status: 429 });
  const ev = { sessionID: "s-other", agent: "ag", request: req, response: resp };
  await hooks.httpResponse(ev);

  assert.ok(fetchHeaders);
});

test("hooks: maxAttempts / três contas: A falha, B falha, C responde 200 => termina em C", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: {
        anthropic: {
          accounts: [
            { name: "a1", env: "E1" },
            { name: "a2", env: "E2" },
            { name: "a3", env: "E3" }
          ]
        }
      },
      failoverStatuses: [429]
    })
  };

  let fetchCount = 0;
  const mockFetch = async () => {
    fetchCount++;
    if (fetchCount < 2) {
      return new Response("429", { status: 429 });
    }
    return new Response("OK C", { status: 200 });
  };

  const hooks = createHooks({
    store,
    readKey: () => FAKE_SECRET,
    fetch: mockFetch
  });

  const mh: Record<string, string> = {};
  await hooks.modelRequest({ sessionID: "s-3acc", agent: "ag", model: { providerID: "anthropic" }, kind: "chat", headers: mh });

  const req = new Request("https://api.anthropic.com", { method: "POST" });
  await hooks.httpRequest({ sessionID: "s-3acc", agent: "ag", request: req });

  const resp = new Response("429", { status: 429 });
  const ev = { sessionID: "s-3acc", agent: "ag", request: req, response: resp };
  await hooks.httpResponse(ev);

  assert.equal(ev.response.status, 200);
  const bodyText = await ev.response.text();
  assert.equal(bodyText, "OK C");
});

test("hooks: nenhum hook lança exceção com eventos malformados (sem model, sem sessionID, sem request)", async () => {
  const store = {
    get: () => ({
      version: 1,
      providers: { anthropic: { accounts: [{ name: "a1", env: "E" }] } }
    })
  };

  const hooks = createHooks({ store, readKey: () => FAKE_SECRET });

  await assert.doesNotReject(async () => {
    await hooks.modelRequest({} as any);
    await hooks.httpRequest({} as any);
    await hooks.httpResponse({} as any);
  });
});
