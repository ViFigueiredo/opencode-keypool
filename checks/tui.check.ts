import test from "node:test";
import assert from "node:assert";
import { setupTui } from "../src/tui.ts";
import { makeCtx } from "./helpers/fake-tui.ts";

// 1. setupTui registra exatamente um comando com slash name 'multikey', title, group e run função
test("setupTui registra comando slash multikey com propriedades corretas", () => {
  let capturedSpec: any = null;
  const ctx: any = {
    keymap: {
      layer: (spec: any) => {
        capturedSpec = spec;
        return "DISP_LAYER";
      },
    },
  };
  const result = setupTui(ctx);
  assert.strictEqual(result, "DISP_LAYER");
  assert.ok(capturedSpec);
  assert.strictEqual(capturedSpec.slash.name, "multikey");
  assert.strictEqual(capturedSpec.slash.title.length > 0, true);
  assert.strictEqual(capturedSpec.slash.group.length > 0, true);
  assert.strictEqual(capturedSpec.slash.run.constructor.name, "AsyncFunction");
});

// 2. setupTui retorna resultado de ctx.keymap.layer
test("setupTui retorna o resultado da chamada keymap.layer", () => {
  const ctx: any = {
    keymap: {
      layer: () => "CUSTOM_RETURN",
    },
  };
  const res = setupTui(ctx);
  assert.strictEqual(res, "CUSTOM_RETURN");
});

// 3. ctx.keymap ausente não lança e não registra nada (retorna undefined)
test("ctx keymap ausente nao lanca excecao e retorna undefined", () => {
  const ctx: any = {};
  const res = setupTui(ctx);
  assert.strictEqual(res, undefined);
});

// 4. Invocar run() com ctx completo dispara o menu (primeiro select aparece em calls)
test("invocar a funcao run do comando aciona o menu e executa o select", async () => {
  let capturedSpec: any = null;
  const baseH = makeCtx({ select: ["exit"] });
  const ctx: any = {
    ...baseH.ctx,
    keymap: {
      layer: (spec: any) => {
        capturedSpec = spec;
      },
    },
  };
  setupTui(ctx);
  assert.ok(capturedSpec);
  await capturedSpec.slash.run();
  assert.ok(baseH.calls.some((c) => c.kind === "select"));
});

// 5. Chamar setupTui duas vezes não compartilha estado de forma incorreta
test("chamar setupTui multiplas vezes registra corretamente sem conflitos", () => {
  const layers: any[] = [];
  const ctx: any = {
    keymap: {
      layer: (spec: any) => {
        layers.push(spec);
        return `DISP_${layers.length}`;
      },
    },
  };
  const r1 = setupTui(ctx);
  const r2 = setupTui(ctx);
  assert.strictEqual(r1, "DISP_1");
  assert.strictEqual(r2, "DISP_2");
  assert.strictEqual(layers.length, 2);
  assert.strictEqual(layers[0].slash.name, "multikey");
  assert.strictEqual(layers[1].slash.name, "multikey");
});

// 6. Export default do plugin (se houver) ou comportamento equivalente compatível
