import test from "node:test";
import assert from "node:assert/strict";
import { failover } from "../src/failover.ts";

test("failover: sucesso imediato na primeira tentativa sem eventos", async () => {
  let attempts = 0;
  const send = async () => {
    attempts++;
    return { status: 200, ok: true } as any;
  };

  const picker = {
    pick: () => "acc1",
    report: () => true,
    assignedTo: () => "acc1",
    cooldownUntil: () => 0
  };

  const events: any[] = [];
  const res = await failover({
    picker,
    sessionID: "s1",
    response: { status: 401, ok: false } as any,
    send,
    onEvent: (e) => events.push(e)
  });

  assert.equal(res.status, 200);
  assert.equal(attempts, 1);
  assert.equal(events.length, 0);
});

test("failover: reenvia na próxima conta e emite evento failover ao receber status na lista", async () => {
  let attempts = 0;
  const send = async (account: string) => {
    attempts++;
    if (account === "acc1") return { status: 429, ok: false } as any;
    return { status: 200, ok: true } as any;
  };

  const picker = {
    pick: (sess: string) => attempts === 0 ? "acc1" : "acc2",
    report: () => true,
    assignedTo: () => "acc1",
    cooldownUntil: () => 0
  };

  const events: any[] = [];
  const res = await failover({
    picker,
    sessionID: "s1",
    response: { status: 429, ok: false } as any,
    send,
    onEvent: (e) => events.push(e)
  });

  assert.equal(res.status, 200);
  assert.equal(events.length, 1);
  assert.equal(events[0].ev, "failover");
  assert.equal(events[0].from, "acc1");
  assert.equal(events[0].to, "acc2");
  assert.equal(events[0].status, 429);
  // Garantir ausência de segredos ou corpo/headers nos eventos
  assert.equal(events[0].body, undefined);
  assert.equal(events[0].headers, undefined);
});

test("failover: esgota tentativas e emite evento exhausted devolvendo a última resposta", async () => {
  const send = async () => ({ status: 502, ok: false } as any);

  const picker = {
    pick: () => "acc-fail",
    report: () => true,
    assignedTo: () => "acc-fail",
    cooldownUntil: () => 0
  };

  const events: any[] = [];
  const res = await failover({
    picker,
    sessionID: "s1",
    response: { status: 502, ok: false } as any,
    send,
    maxAttempts: 2,
    onEvent: (e) => events.push(e)
  });

  assert.equal(res.status, 502);
  const exhaustedEvent = events.find(e => e.ev === "exhausted");
  assert.ok(exhaustedEvent);
  assert.equal(exhaustedEvent.from, "acc-fail");
});

test("failover: status fora da lista passa direto sem failover", async () => {
  let attempts = 0;
  const send = async () => {
    attempts++;
    return { status: 200, ok: true } as any;
  };

  const picker = {
    pick: () => "acc1",
    report: () => true,
    assignedTo: () => "acc1",
    cooldownUntil: () => 0
  };

  const res = await failover({
    picker,
    sessionID: "s1",
    response: { status: 200, ok: true } as any,
    send
  });

  assert.equal(res.status, 200);
  assert.equal(attempts, 0); // Passou direto
});

test("failover: send null devolve a resposta original", async () => {
  const original = { status: 500, ok: false } as any;
  const picker = { pick: () => "acc1", report: () => true, assignedTo: () => "acc1", cooldownUntil: () => 0 };
  const res = await failover({
    picker,
    sessionID: "s1",
    response: original,
    send: () => null as any
  });

  assert.equal(res, original);
});
