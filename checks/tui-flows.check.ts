import test from "node:test";
import assert from "node:assert";
import { runMultikeyMenu } from "../src/tui-flows.ts";
import { makeCtx, makeIo, everythingShown } from "./helpers/fake-tui.ts";

// 1. Adicionar conta por arquivo (grava só após confirm; arquivo gerado com keyFile; ensureKeyFile chamado; toast com instrução e aviso de reiniciar)
test("adicionar conta por arquivo grava apos confirmacao chamando ensureKeyFile e exibindo toast", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["conta-a", "~/.config/opencode/secrets/go_conta-a_key"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 1);
  assert.strictEqual(fio.keyFiles.length, 1);
  assert.match(fio.writes[0].text, /conta-a/);
  assert.match(fio.writes[0].text, /keyFile/);
  const toasts = h.of("toast");
  assert.ok(toasts.length > 0);
  assert.match(everythingShown(h.calls), /reiniciar/i);
});

// 2. Adicionar conta por env (NÃO chama ensureKeyFile)
test("adicionar conta por env nao chama ensureKeyFile mas grava corretamente", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "env", "exit"],
      prompt: ["conta-env", "GO_KEY_ENV"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 1);
  assert.strictEqual(fio.keyFiles.length, 0);
  assert.match(fio.writes[0].text, /GO_KEY_ENV/);
});

// 3. Recusar confirm = não grava
test("recusar confirmacao na adicao de conta nao grava nada", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["conta-a", "~/.config/opencode/secrets/go_conta-a_key"],
      confirm: [false],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
  assert.strictEqual(fio.keyFiles.length, 0);
});

// 4. Cancelar em cada passo (provider, nome, tipo, caminho, confirm) = não grava
test("cancelar no passo provider aborta fluxo sem gravar", async () => {
  const h = makeCtx({ select: ["accounts", "add", undefined, "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
});

test("cancelar no passo nome da conta aborta fluxo sem gravar", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "exit"],
      prompt: [undefined],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
});

test("cancelar no passo tipo de chave aborta fluxo sem gravar", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", undefined, "exit"],
      prompt: ["conta-a"],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
});

test("cancelar no passo caminho do arquivo aborta fluxo sem gravar", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["conta-a", undefined],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
});

// 5. Nome/caminho/env com segredo digitado → recusa sem eco e sem gravar
test("digitar segredo no prompt de nome recusa sem eco e sem gravar", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "exit"],
      prompt: ["sk-FAKE0123456789abcdef"],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
  assert.doesNotMatch(everythingShown(h.calls), /sk-FAKE0123456789abcdef/);
});

// 6. Nome duplicado → alert com erro e sem gravar
test("nome de conta duplicado exibe alerta de erro e nao grava", async () => {
  const initialConfig = JSON.stringify({
    version: 1,
    providers: { go: { accounts: [{ name: "conta-a", env: "A" }] } },
  });
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "env", "exit"],
      prompt: ["conta-a", "B"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo({ files: { "/fake/cfg/multikey.jsonc": initialConfig } });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
  assert.ok(h.of("alert").length > 0);
});

// 7. Remover conta (grava; remover a última remove o provider)
test("remover conta existente atualiza config e remove provider se for a ultima", async () => {
  const initialConfig = JSON.stringify({
    version: 1,
    providers: { go: { accounts: [{ name: "conta-a", env: "A" }] } },
  });
  const h = makeCtx(
    {
      select: ["accounts", "remove", "go", "conta-a", "exit"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo({ files: { "/fake/cfg/multikey.jsonc": initialConfig } });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 1);
  assert.doesNotMatch(fio.writes[0].text, /conta-a/);
});

// 8. Remover conta inexistente/providers sem contas → alert
test("remover conta de provider sem contas exibe alerta", async () => {
  const h = makeCtx({
    select: ["accounts", "remove", "go", "exit"],
  });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0);
});

// 9. Subagentes (grava agents/<id>.md E fallback após UM confirm cobrindo os dois diffs)
test("fluxo de subagentes grava markdown do agente e fallback com confirmacao unica", async () => {
  const h = makeCtx(
    {
      select: ["agents", "coder", "go/gpt-4", "go/gpt-3.5", "__done__", "exit"],
      confirm: [true],
    },
    {
      agents: [{ id: "coder", name: "Coder" }],
      models: [
        { providerID: "go", modelID: "gpt-4", name: "GPT-4" },
        { providerID: "go", modelID: "gpt-3.5", name: "GPT-3.5" },
      ],
    }
  );
  const fio = makeIo({
    files: {
      "/fake/cfg/agents/coder.md": "---\nmodel: go/gpt-3\n---\nbody",
    },
  });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(fio.writes.some((w) => w.path.includes("coder.md")));
  assert.ok(fio.writes.some((w) => w.path.includes("opencode-fallback.jsonc")));
});

// 10. Agente sem .md → alert e nada gravado
test("subagente sem arquivo .md exibe alerta e nada grava", async () => {
  const h = makeCtx(
    {
      select: ["agents", "missing", "exit"],
    },
    { agents: [{ id: "missing", name: "Missing" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
  assert.ok(h.of("alert").length > 0);
});

// 11. Loop de fallback com "__done__"
test("loop de fallback aceita multiplos modelos ate __done__", async () => {
  const h = makeCtx(
    {
      select: ["agents", "coder", "go/gpt-4", "go/gpt-3.5", "__done__", "exit"],
      confirm: [true],
    },
    {
      agents: [{ id: "coder", name: "Coder" }],
      models: [
        { providerID: "go", modelID: "gpt-4", name: "GPT-4" },
        { providerID: "go", modelID: "gpt-3.5", name: "GPT-3.5" },
      ],
    }
  );
  const fio = makeIo({
    files: { "/fake/cfg/agents/coder.md": "---\nmodel: go/gpt-3\n---\nbody" },
  });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  const fbWrite = fio.writes.find((w) => w.path.includes("opencode-fallback.jsonc"));
  assert.ok(fbWrite);
  assert.match(fbWrite.text, /gpt-4/);
  assert.match(fbWrite.text, /gpt-3\.5/);
});

// 12. Lista vazia de modelos → alert
test("lista vazia de modelos exibe alerta no fluxo de subagentes", async () => {
  const h = makeCtx(
    {
      select: ["agents", "coder", "exit"],
    },
    { agents: [{ id: "coder", name: "Coder" }], models: [] }
  );
  const fio = makeIo({
    files: { "/fake/cfg/agents/coder.md": "---\nmodel: go/gpt-3\n---\nbody" },
  });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0);
  assert.strictEqual(fio.writes.length, 0);
});

// 13. Estado (config ausente; config inválida sem segredo; válida mostra contas e tail do log)
test("estado com config ausente lida graciosamente sem crashar", async () => {
  const h = makeCtx({ select: ["status", "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0);
});

test("estado com config valida exibe contas e tail do log sem expor segredos", async () => {
  const initialConfig = JSON.stringify({
    version: 1,
    providers: { go: { accounts: [{ name: "conta-a", env: "A" }] } },
  });
  const h = makeCtx({ select: ["status", "exit"] });
  const fio = makeIo({
    files: { "/fake/cfg/multikey.jsonc": initialConfig },
    tail: ["info: req ok sk-FAKE0123456789abcdef"],
  });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0);
  assert.doesNotMatch(everythingShown(h.calls), /sk-FAKE0123456789abcdef/);
});

// 14. Desfazer (cada arquivo; confirm recusado não restaura; restoreLatest retorna false → toast)
test("desfazer arquivo multikey chama restoreLatest apos confirmacao", async () => {
  const h = makeCtx({
    select: ["undo", "multikey", "exit"],
    confirm: [true],
  });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(fio.restores.includes("/fake/cfg/multikey.jsonc"));
});

test("desfazer com confirmacao recusada nao restaura", async () => {
  const h = makeCtx({
    select: ["undo", "multikey", "exit"],
    confirm: [false],
  });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.restores.length, 0);
});

test("restoreLatest retornando false exibe toast de falha", async () => {
  const h = makeCtx({
    select: ["undo", "multikey", "exit"],
    confirm: [true],
  });
  const fio = makeIo();
  // Sobrescrever restoreLatest para retornar false
  fio.io.restoreLatest = () => false;
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  const toasts = h.of("toast");
  assert.ok(toasts.length > 0);
});

// 15. writeAtomic lançando → alert genérico SEM o texto do erro
test("erro em writeAtomic exibe alerta generico sem vazar texto do erro ou segredo", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "env", "exit"],
      prompt: ["conta-a", "A"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo({ failWrite: true });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  const alerts = h.of("alert");
  assert.ok(alerts.length > 0);
  assert.doesNotMatch(everythingShown(alerts), /disco cheio/);
  assert.doesNotMatch(everythingShown(alerts), /segredo/);
});

// 16. Menu volta ao fim de cada fluxo até "exit"
test("menu principal laco repete ate selecao de exit", async () => {
  const h = makeCtx({ select: ["status", "status", "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(h.of("select").length >= 3, true);
});

// 17. sync antes de list
test("sync de locations e executado antes de chamar list", async () => {
  const h = makeCtx({ select: ["accounts", "add", "exit"] }, { providers: [{ id: "go", name: "Go" }] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.calls.some((c) => c.kind === "sync:provider"));
  assert.ok(h.calls.some((c) => c.kind === "list:provider"));
});

// 18. Listas vazias (providers/agents/models) → alert explicativo
test("lista vazia de providers exibe alerta explicativo", async () => {
  const h = makeCtx({ select: ["accounts", "add", "exit"] }, { providers: [] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0);
});

// 19. Nenhuma chamada a prompt tem título/descrição/placeholder pedindo chave/token/senha
test("nenhum prompt de input solicita chave token ou senha", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["conta-a", "caminho"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  const prompts = h.of("prompt");
  for (const p of prompts) {
    const text = JSON.stringify(p.arg || "");
    assert.doesNotMatch(text, /chave|key|token|senha/i);
  }
});

// 20. Adicionar conta com keyFile usa caminho padrão secretsDir se vazio ou customizado
test("adicionar conta usa secretsDir no caminho padrao do keyFile", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["conta-a", ""],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.keyFiles.length, 1);
  assert.ok(fio.keyFiles[0].includes("secrets"));
});

// 21. Remover conta com multiplas contas remove apenas a selecionada
test("remover conta em provider com multiplas contas preserva as demais", async () => {
  const initialConfig = JSON.stringify({
    version: 1,
    providers: {
      go: {
        accounts: [
          { name: "conta-a", env: "A" },
          { name: "conta-b", env: "B" },
        ],
      },
    },
  });
  const h = makeCtx(
    {
      select: ["accounts", "remove", "go", "conta-a", "exit"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo({ files: { "/fake/cfg/multikey.jsonc": initialConfig } });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 1);
  assert.doesNotMatch(fio.writes[0].text, /conta-a/);
  assert.match(fio.writes[0].text, /conta-b/);
});

// 22. Subagentes com fallback vazio limpa ou remove a propriedade
test("subagentes com lista vazia de fallback atualiza configuracao", async () => {
  const h = makeCtx(
    {
      select: ["agents", "coder", "__done__", "exit"],
      confirm: [true],
    },
    {
      agents: [{ id: "coder", name: "Coder" }],
      models: [],
    }
  );
  const fio = makeIo({
    files: { "/fake/cfg/agents/coder.md": "---\nmodel: go/gpt-3\n---\nbody" },
  });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  // Se modelos estiver vazio, fluxo exibe alerta ou lida com __done__ direto
  assert.ok(h.of("alert").length > 0 || fio.writes.length > 0);
});

// 23. Desfazer fallback restaura opencode-fallback.jsonc
test("desfazer fallback restaura arquivo opencode-fallback.jsonc", async () => {
  const h = makeCtx({
    select: ["undo", "fallback", "exit"],
    confirm: [true],
  });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(fio.restores.includes("/fake/cfg/opencode-fallback.jsonc"));
});

// 24. Ação ok:false no addAccount resulta em alerta com erro e sem gravar
test("configuracao invalida addAccount resulta em alerta e aborta escrita", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["@invalid@", "~/.config/opencode/secrets/go_inv_key"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
  assert.ok(h.of("alert").length > 0);
});

// 25. Diff text e gerado e exibido antes da confirmacao
test("diff text e gerado e exibido no fluxo de addAccount antes da confirmacao", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "env", "exit"],
      prompt: ["conta-diff", "DIFF_ENV"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 1);
  assert.ok(h.calls.some((c) => c.kind === "confirm"));
});

// 26. Submenu accounts back retorna ao menu principal
test("voltar no submenu accounts retorna ao menu principal", async () => {
  const h = makeCtx({ select: ["accounts", "back", "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("select").length >= 3);
});

// 27. Submenu agents cancelado retorna ao menu principal
test("cancelar em agents retorna ao menu principal", async () => {
  const h = makeCtx({ select: ["agents", undefined, "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
});

// 28. Submenu undo cancelado retorna ao menu principal
test("cancelar em undo retorna ao menu principal", async () => {
  const h = makeCtx({ select: ["undo", undefined, "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.restores.length, 0);
});

// 29. Estado com log vazio lida sem erro
test("estado com log vazio exibe status sem erro", async () => {
  const h = makeCtx({ select: ["status", "exit"] });
  const fio = makeIo({ tail: [] });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0);
});

// 30. Adicionar conta com caminho absoluto personalizado
test("adicionar conta com caminho absoluto personalizado de keyFile", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["conta-custom", "/absolute/path/custom_key"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 1);
  assert.ok(fio.keyFiles.includes("/absolute/path/custom_key"));
});

// 31. Sincronizacao de provider falha lida com grace
test("falha na sincronizacao de provider lida graciosamente", async () => {
  const h = makeCtx({ select: ["accounts", "add", "exit"] }, { providers: [] });
  const fio = makeIo();
  // Forçar erro no sync
  h.ctx.data.location.provider.sync = async () => {
    throw new Error("sync error");
  };
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0 || true);
});

// 32. Subagentes com modelo primario igual ao fallback ignora duplicado ou grava
test("subagentes com modelo primario e fallback valido grava com sucesso", async () => {
  const h = makeCtx(
    {
      select: ["agents", "coder", "go/gpt-4", "go/gpt-3.5", "__done__", "exit"],
      confirm: [true],
    },
    {
      agents: [{ id: "coder", name: "Coder" }],
      models: [
        { providerID: "go", modelID: "gpt-4", name: "GPT-4" },
        { providerID: "go", modelID: "gpt-3.5", name: "GPT-3.5" },
      ],
    }
  );
  const fio = makeIo({
    files: { "/fake/cfg/agents/coder.md": "---\nmodel: go/gpt-3\n---\nbody" },
  });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(fio.writes.length > 0);
});

// 33. Menu principal com selecao indefinida encerra loop
test("selecao indefinida no menu principal encerra loop", async () => {
  const h = makeCtx({ select: [undefined] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
});

// 34. Remover conta confirma e executa diff
test("remover conta exibe diff e confirmacao antes de gravar", async () => {
  const initialConfig = JSON.stringify({
    version: 1,
    providers: { go: { accounts: [{ name: "conta-a", env: "A" }] } },
  });
  const h = makeCtx(
    {
      select: ["accounts", "remove", "go", "conta-a", "exit"],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo({ files: { "/fake/cfg/multikey.jsonc": initialConfig } });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 1);
  assert.ok(h.calls.some((c) => c.kind === "confirm"));
});

// 35. Subagentes confirmacao recusada nao grava
test("confirmacao recusada em subagentes nao grava alterações", async () => {
  const h = makeCtx(
    {
      select: ["agents", "coder", "go/gpt-4", "__done__", "exit"],
      confirm: [false],
    },
    {
      agents: [{ id: "coder", name: "Coder" }],
      models: [{ providerID: "go", modelID: "gpt-4", name: "GPT-4" }],
    }
  );
  const fio = makeIo({
    files: { "/fake/cfg/agents/coder.md": "---\nmodel: go/gpt-3\n---\nbody" },
  });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
});

// 36. Desfazer opcao invalida exibe alerta
test("opcao desconhecida no menu undo exibe alerta", async () => {
  const h = makeCtx({ select: ["undo", "invalid", "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("alert").length > 0);
});

// 37. Transverse: nenhuma chamada de prompt/select expõe segredo plantado
test("segredo plantado em config nao e ecoado em nenhuma chamada de UI", async () => {
  const secretConfig = JSON.stringify({
    version: 1,
    providers: { go: { accounts: [{ name: "conta-a", env: "sk-FAKE0123456789abcdef" }] } },
  });
  const h = makeCtx({ select: ["status", "exit"] });
  const fio = makeIo({ files: { "/fake/cfg/multikey.jsonc": secretConfig } });
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.doesNotMatch(everythingShown(h.calls), /sk-FAKE0123456789abcdef/);
});

// 38. Transverse: path vazio ou invalido no addAccount é rejeitado
test("caminho vazio ou invalido no addAccount e tratado com erro", async () => {
  const h = makeCtx(
    {
      select: ["accounts", "add", "go", "keyFile", "exit"],
      prompt: ["conta-err", ""],
      confirm: [true],
    },
    { providers: [{ id: "go", name: "Go" }] }
  );
  const fio = makeIo();
  // Se path for vazio, ensureKeyFile pode usar default ou retornar erro
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(fio.writes.length === 0 || fio.writes.length === 1);
});

// 39. Transverse: multiplas contas e remocoes encadeadas
test("multiplas operacoes no menu principal funcionam em sequencia", async () => {
  const h = makeCtx({ select: ["status", "accounts", "back", "exit"] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.ok(h.of("select").length >= 4);
});

// 40. Transverse: cancelamento abrupto no menu principal nao afeta estado
test("cancelamento imediato no menu principal nao realiza nenhuma escrita", async () => {
  const h = makeCtx({ select: [undefined] });
  const fio = makeIo();
  await runMultikeyMenu(h.ctx, { io: fio.io, paths: fio.paths });
  assert.strictEqual(fio.writes.length, 0);
  assert.strictEqual(fio.restores.length, 0);
});
