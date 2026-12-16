import test from "node:test";
import assert from "node:assert";
import { setupTui } from "../src/tui.ts";
import { makeCtx } from "./helpers/fake-tui.ts";

// API real do host (@opencode/plugin/dist/tui/context.d.ts): `keymap.layer(factory)` recebe uma
// FACTORY que devolve `{ commands: KeymapCommand[] }` e retorna void; o slash fica dentro de cada
// comando (`command.slash.name`). Estes testes usam um keymap falso com esse mesmo formato.
function fakeKeymap() {
  const factories: Array<() => { commands: any[] }> = [];
  return {
    factories,
    keymap: { layer: (factory: () => { commands: any[] }) => void factories.push(factory) },
    commands: () => factories.flatMap((f) => f().commands),
  };
}

test("setupTui registra exatamente um comando /multikey com id, titulo, grupo e run", () => {
  const k = fakeKeymap();
  setupTui({ keymap: k.keymap } as any);
  assert.strictEqual(k.factories.length, 1);
  const commands = k.commands();
  assert.strictEqual(commands.length, 1);
  const [cmd] = commands;
  assert.strictEqual(cmd.slash.name, "multikey");
  assert.ok(typeof cmd.id === "string" && cmd.id.length > 0);
  assert.ok(typeof cmd.title === "string" && cmd.title.length > 0);
  assert.ok(typeof cmd.group === "string" && cmd.group.length > 0);
  assert.strictEqual(typeof cmd.run, "function");
});

test("a factory do layer e pura: chamar duas vezes devolve comandos equivalentes", () => {
  const k = fakeKeymap();
  setupTui({ keymap: k.keymap } as any);
  const a = k.factories[0]!();
  const b = k.factories[0]!();
  assert.strictEqual(a.commands.length, b.commands.length);
  assert.strictEqual(a.commands[0].id, b.commands[0].id);
  assert.strictEqual(a.commands[0].slash.name, b.commands[0].slash.name);
});

test("ctx sem keymap nao lanca e nao registra nada", () => {
  assert.doesNotThrow(() => setupTui({} as any));
  assert.doesNotThrow(() => setupTui({ keymap: {} } as any));
});

test("invocar o run do comando abre o menu (primeiro select aparece)", async () => {
  const h = makeCtx({ select: ["exit"] });
  const k = fakeKeymap();
  setupTui({ ...h.ctx, keymap: k.keymap } as any);
  await k.commands()[0].run();
  assert.ok(h.calls.some((c) => c.kind === "select"));
});

test("chamar setupTui duas vezes em contextos distintos nao compartilha estado", async () => {
  const h1 = makeCtx({ select: ["exit"] });
  const h2 = makeCtx({ select: ["exit"] });
  const k1 = fakeKeymap();
  const k2 = fakeKeymap();
  setupTui({ ...h1.ctx, keymap: k1.keymap } as any);
  setupTui({ ...h2.ctx, keymap: k2.keymap } as any);
  await k1.commands()[0].run();
  assert.ok(h1.calls.some((c) => c.kind === "select"));
  assert.strictEqual(h2.calls.length, 0, "o run do primeiro nao pode tocar o ctx do segundo");
});

// Achado no teste de integracao REAL (OpenCode 2.4.2, tmux): sem `mode: "global"` a camada fica no modo
// `base` e o /multikey nao aparece na lista de slash ("No matching commands"). Documentado em
// https://opencode.ai/docs/build/plugins/cli (exemplo de `keymap.layer`) e em KeymapLayer.mode.
test("a camada do /multikey e global (senao o comando nao aparece no prompt) e entra na paleta", () => {
  const k = fakeKeymap();
  setupTui({ keymap: k.keymap } as any);
  const layer = k.factories[0]!() as any;
  assert.strictEqual(layer.mode, "global");
  assert.strictEqual(layer.commands[0].palette, true);
});
