import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseConfig } from "./config.ts";
import {
  restoreLatest as restoreLatestBackup,
  writeAtomic as writeConfigAtomic,
} from "./jsonc-edit.ts";
import { defaultLogFile } from "./log.ts";
import { containsSecret, redact } from "./redact.ts";
import {
  addAccount,
  diffText,
  ensureKeyFile as createKeyFile,
  removeAccount,
  setAgentFallback,
  setAgentModel,
} from "./tui-actions.ts";

export type TuiPaths = {
  multikey: string;
  fallback: string;
  agentsDir: string;
  secretsDir: string;
};

export type TuiIo = {
  readFile: (file: string) => string | null;
  writeAtomic: (file: string, text: string) => void;
  restoreLatest: (file: string) => boolean;
  ensureKeyFile: (file: string) => { created: boolean; path: string };
  tailLog: (lines: number) => string[];
};

export type TuiFlowDeps = {
  io?: Partial<TuiIo>;
  paths?: Partial<TuiPaths>;
};

export type TuiDialogSelectOption = {
  title: string;
  value: string;
  description?: string;
};

export type TuiDialog = {
  select(options: {
    title: string;
    placeholder?: string;
    options: readonly TuiDialogSelectOption[];
    search?: (
      query: string,
      options: readonly TuiDialogSelectOption[],
    ) => readonly TuiDialogSelectOption[];
  }): Promise<string | undefined>;
  confirm(options: { title: string; message: string }): Promise<boolean | undefined>;
  prompt(options: {
    title: string;
    description?: string;
    placeholder?: string;
  }): Promise<string | undefined>;
  alert(options: { title: string; message: string }): Promise<void>;
};

export type TuiLocationCollection<T> = {
  sync(location?: unknown): Promise<void>;
  list(location?: unknown): T[] | undefined;
};

export type TuiProviderInfo = { id: string; name?: string };
export type TuiModelInfo = { providerID: string; modelID: string; name?: string };
export type TuiAgentInfo = { id: string; name?: string };

export type TuiFlowContext = {
  location?: unknown;
  ui: {
    dialog: TuiDialog;
    toast: {
      show(options: { title?: string; message: string; variant?: string }): void;
    };
  };
  data: {
    location: {
      provider: TuiLocationCollection<TuiProviderInfo>;
      model: TuiLocationCollection<TuiModelInfo>;
      agent: TuiLocationCollection<TuiAgentInfo>;
    };
  };
};

const ACCOUNT_NAME_PATTERN = /^[A-Za-z0-9_-]+$/;
const WRITE_FAILURE = "Falha ao gravar a configuração.";
const RESTART_NOTICE = "Reiniciar o OpenCode para aplicar.";

const defaultIo: TuiIo = {
  readFile: (file) => {
    try {
      return fs.readFileSync(file, "utf8");
    } catch {
      return null;
    }
  },
  writeAtomic: (file, text) => writeConfigAtomic(file, text),
  restoreLatest: (file) => restoreLatestBackup(file),
  ensureKeyFile: (file) => createKeyFile(file),
  tailLog: (lines) => {
    try {
      const content = fs.readFileSync(defaultLogFile(), "utf8");
      const entries = content.split(/\r?\n/).filter((line) => line.trim().length > 0);
      return entries.slice(-lines);
    } catch {
      return [];
    }
  },
};

function defaultPaths(): TuiPaths {
  const configDir = path.join(os.homedir(), ".config", "opencode");
  return {
    multikey: path.join(configDir, "multikey.jsonc"),
    fallback: path.join(configDir, "opencode-fallback.jsonc"),
    agentsDir: path.join(configDir, "agents"),
    secretsDir: path.join(configDir, "secrets"),
  };
}

function resolveDeps(deps?: TuiFlowDeps): { io: TuiIo; paths: TuiPaths } {
  return {
    io: { ...defaultIo, ...(deps?.io ?? {}) },
    paths: { ...defaultPaths(), ...(deps?.paths ?? {}) },
  };
}

async function alertUser(
  ctx: TuiFlowContext,
  title: string,
  message: string,
): Promise<void> {
  await ctx.ui.dialog.alert({ title, message: redact(message) });
}

function notify(ctx: TuiFlowContext, message: string, variant: string): void {
  ctx.ui.toast.show({ title: "multikey", message: redact(message), variant });
}

async function syncCollection(collection: { sync(location?: unknown): Promise<void> }, location: unknown): Promise<void> {
  try {
    await collection.sync(location);
  } catch {
    // Sincronização é melhor esforço: list() decide se há dados disponíveis.
  }
}

async function chooseProvider(
  ctx: TuiFlowContext,
  title: string,
): Promise<string | null> {
  const collection = ctx.data.location.provider;
  await syncCollection(collection, ctx.location);
  const providers = collection.list(ctx.location) ?? [];
  if (providers.length === 0) {
    await alertUser(ctx, title, "Nenhum provider disponível.");
    return null;
  }
  const selected = await ctx.ui.dialog.select({
    title,
    options: providers.map((provider) => ({
      title: provider.name ?? provider.id,
      value: provider.id,
    })),
  });
  return selected ?? null;
}

async function confirmChange(
  ctx: TuiFlowContext,
  title: string,
  diff: string,
): Promise<boolean> {
  const message = `${diff.length > 0 ? diff : "Sem alterações no texto."}\n\n${RESTART_NOTICE}`;
  const accepted = await ctx.ui.dialog.confirm({ title, message });
  return accepted === true;
}

async function writeChanges(
  ctx: TuiFlowContext,
  io: TuiIo,
  writes: Array<{ file: string; text: string }>,
): Promise<boolean> {
  try {
    for (const write of writes) io.writeAtomic(write.file, write.text);
    return true;
  } catch {
    // Erro de I/O pode carregar caminhos/segredos; nunca ecoa o texto do erro.
    await alertUser(ctx, "multikey", WRITE_FAILURE);
    return false;
  }
}

async function promptAccountName(ctx: TuiFlowContext): Promise<string | null> {
  const input = await ctx.ui.dialog.prompt({ title: "Nome da conta" });
  if (input === undefined) return null;
  const name = input.trim();
  if (!ACCOUNT_NAME_PATTERN.test(name) || containsSecret(name)) {
    await alertUser(ctx, "multikey", "Nome de conta inválido.");
    return null;
  }
  return name;
}

async function chooseKeyFilePath(
  ctx: TuiFlowContext,
  paths: TuiPaths,
  providerId: string,
  accountName: string,
): Promise<string | null> {
  const input = await ctx.ui.dialog.prompt({
    title: "Caminho do arquivo",
    description: "Deixe em branco para usar o diretório padrão.",
  });
  if (input === undefined) return null;
  const trimmed = input.trim();
  if (trimmed.length > 0) return trimmed;
  return path.join(paths.secretsDir, `${providerId}_${accountName}_key`);
}

async function runAddAccount(
  ctx: TuiFlowContext,
  io: TuiIo,
  paths: TuiPaths,
): Promise<void> {
  const providerId = await chooseProvider(ctx, "Adicionar conta");
  if (providerId === null) return;

  const accountName = await promptAccountName(ctx);
  if (accountName === null) return;

  const keyType = await ctx.ui.dialog.select({
    title: "Tipo de credencial",
    options: [
      { title: "Arquivo de credencial", value: "keyFile" },
      { title: "Variável de ambiente", value: "env" },
    ],
  });
  if (keyType === undefined) return;

  let account: { name: string; keyFile?: string; env?: string };
  if (keyType === "keyFile") {
    const keyFilePath = await chooseKeyFilePath(ctx, paths, providerId, accountName);
    if (keyFilePath === null) return;
    account = { name: accountName, keyFile: keyFilePath };
  } else if (keyType === "env") {
    const input = await ctx.ui.dialog.prompt({
      title: "Nome da variável de ambiente",
    });
    if (input === undefined) return;
    const envName = input.trim();
    if (envName.length === 0) {
      await alertUser(ctx, "multikey", "Nome de variável inválido.");
      return;
    }
    account = { name: accountName, env: envName };
  } else {
    return;
  }

  const current = io.readFile(paths.multikey) ?? "";
  const result = addAccount(current, providerId, account);
  if (!result.ok) {
    await alertUser(ctx, "multikey", "Não foi possível adicionar a conta.");
    return;
  }

  if (!(await confirmChange(ctx, "Adicionar conta", diffText(current, result.text)))) {
    return;
  }

  if (account.keyFile !== undefined) {
    try {
      io.ensureKeyFile(account.keyFile);
    } catch {
      await alertUser(ctx, "multikey", "Falha ao preparar o arquivo.");
      return;
    }
  }

  const written = await writeChanges(ctx, io, [
    { file: paths.multikey, text: result.text },
  ]);
  if (!written) return;
  notify(ctx, `Conta adicionada. ${RESTART_NOTICE}`, "success");
}

async function runRemoveAccount(
  ctx: TuiFlowContext,
  io: TuiIo,
  paths: TuiPaths,
): Promise<void> {
  const providerId = await chooseProvider(ctx, "Remover conta");
  if (providerId === null) return;

  const current = io.readFile(paths.multikey) ?? "";
  const parsed = parseConfig(current);
  if (!parsed.ok) {
    await alertUser(ctx, "multikey", "Configuração inválida.");
    return;
  }
  const providerConfig = parsed.value.providers?.[providerId];
  const accounts = providerConfig?.accounts;
  if (!Array.isArray(accounts) || accounts.length === 0) {
    await alertUser(ctx, "multikey", "Nenhuma conta encontrada.");
    return;
  }

  const accountOptions = accounts
    .filter(
      (entry): entry is { name: string } =>
        typeof entry === "object" &&
        entry !== null &&
        typeof (entry as { name?: unknown }).name === "string",
    )
    .map((entry) => ({ title: entry.name, value: entry.name }));
  if (accountOptions.length === 0) {
    await alertUser(ctx, "multikey", "Nenhuma conta encontrada.");
    return;
  }

  const accountName = await ctx.ui.dialog.select({
    title: "Remover conta",
    options: accountOptions,
  });
  if (accountName === undefined) return;

  const result = removeAccount(current, providerId, accountName);
  if (!result.ok) {
    await alertUser(ctx, "multikey", "Não foi possível remover a conta.");
    return;
  }

  if (!(await confirmChange(ctx, "Remover conta", diffText(current, result.text)))) {
    return;
  }

  const written = await writeChanges(ctx, io, [
    { file: paths.multikey, text: result.text },
  ]);
  if (!written) return;
  notify(ctx, `Conta removida. ${RESTART_NOTICE}`, "success");
}

async function chooseAgent(ctx: TuiFlowContext): Promise<string | null> {
  const collection = ctx.data.location.agent;
  await syncCollection(collection, ctx.location);
  const agents = collection.list(ctx.location) ?? [];
  if (agents.length === 0) {
    await alertUser(ctx, "Subagentes", "Nenhum agente disponível.");
    return null;
  }
  const selected = await ctx.ui.dialog.select({
    title: "Subagente",
    options: agents.map((agent) => ({
      title: agent.name ?? agent.id,
      value: agent.id,
    })),
  });
  return selected ?? null;
}

async function chooseFallbackChain(
  ctx: TuiFlowContext,
  models: TuiModelInfo[],
): Promise<string[] | null> {
  const options: TuiDialogSelectOption[] = models.map((model) => {
    const value = `${model.providerID}/${model.modelID}`;
    return { title: model.name ?? value, value };
  });
  options.push({ title: "Concluir", value: "__done__" });

  const chain: string[] = [];
  while (true) {
    const picked = await ctx.ui.dialog.select({
      title: "Modelos da cadeia",
      placeholder: "Buscar modelo",
      options,
      search: (query, all) => {
        const needle = query.trim().toLowerCase();
        if (needle.length === 0) return all;
        return all.filter((option) => option.title.toLowerCase().includes(needle));
      },
    });
    if (picked === undefined) return null;
    if (picked === "__done__") break;
    if (!chain.includes(picked)) chain.push(picked);
  }
  return chain;
}

async function runAgentsFlow(
  ctx: TuiFlowContext,
  io: TuiIo,
  paths: TuiPaths,
): Promise<void> {
  const agentId = await chooseAgent(ctx);
  if (agentId === null) return;

  const agentFile = path.join(paths.agentsDir, `${agentId}.md`);
  const markdown = io.readFile(agentFile);
  if (markdown === null) {
    await alertUser(ctx, "Subagentes", "Arquivo do agente não encontrado.");
    return;
  }

  const collection = ctx.data.location.model;
  await syncCollection(collection, ctx.location);
  const models = collection.list(ctx.location) ?? [];
  if (models.length === 0) {
    await alertUser(ctx, "Subagentes", "Nenhum modelo disponível.");
    return;
  }

  const chain = await chooseFallbackChain(ctx, models);
  if (chain === null) return;
  if (chain.length === 0) {
    await alertUser(ctx, "Subagentes", "Nenhum modelo selecionado.");
    return;
  }

  const modelResult = setAgentModel(markdown, chain[0]);
  if (!modelResult.ok) {
    await alertUser(ctx, "Subagentes", "Não foi possível atualizar o agente.");
    return;
  }

  const fallbackText = io.readFile(paths.fallback) ?? "";
  const fallbackResult = setAgentFallback(fallbackText, agentId, chain);
  if (!fallbackResult.ok) {
    await alertUser(ctx, "Subagentes", "Não foi possível atualizar a cadeia de fallback.");
    return;
  }

  const diff = [
    diffText(markdown, modelResult.text),
    diffText(fallbackText, fallbackResult.text),
  ]
    .filter((chunk) => chunk.length > 0)
    .join("\n");

  if (!(await confirmChange(ctx, "Subagente", diff))) return;

  const written = await writeChanges(ctx, io, [
    { file: agentFile, text: modelResult.text },
    { file: paths.fallback, text: fallbackResult.text },
  ]);
  if (!written) return;
  notify(ctx, `Subagente atualizado. ${RESTART_NOTICE}`, "success");
}

async function runStatusFlow(
  ctx: TuiFlowContext,
  io: TuiIo,
  paths: TuiPaths,
): Promise<void> {
  const current = io.readFile(paths.multikey);
  const logLines = io.tailLog(20).map((line) => redact(line));
  const logSection =
    logLines.length > 0
      ? logLines.join("\n")
      : "Nenhum evento recente.";

  if (current === null || current.trim().length === 0) {
    await alertUser(ctx, "Estado", `Configuração não encontrada.\n\n${logSection}`);
    return;
  }

  const parsed = parseConfig(current);
  if (!parsed.ok) {
    await alertUser(ctx, "Estado", `Configuração inválida.\n\n${logSection}`);
    return;
  }

  const accountLines: string[] = [];
  for (const [providerId, providerConfig] of Object.entries(parsed.value.providers ?? {})) {
    const accounts = (providerConfig as { accounts?: unknown })?.accounts;
    if (!Array.isArray(accounts)) continue;
    const names = accounts
      .map((entry) =>
        typeof entry === "object" && entry !== null
          ? (entry as { name?: unknown }).name
          : undefined,
      )
      .filter((name): name is string => typeof name === "string");
    accountLines.push(`${providerId}: ${names.length > 0 ? names.join(", ") : "-"}`);
  }
  const accountsSection =
    accountLines.length > 0 ? accountLines.join("\n") : "Nenhuma conta configurada.";

  await alertUser(ctx, "Estado", `${accountsSection}\n\n${logSection}`);
}

async function runUndoFlow(
  ctx: TuiFlowContext,
  io: TuiIo,
  paths: TuiPaths,
): Promise<void> {
  const target = await ctx.ui.dialog.select({
    title: "Desfazer",
    options: [
      { title: "Configuração multikey", value: "multikey" },
      { title: "Fallback de modelos", value: "fallback" },
    ],
  });
  if (target === undefined) return;

  let file: string;
  if (target === "multikey") file = paths.multikey;
  else if (target === "fallback") file = paths.fallback;
  else {
    await alertUser(ctx, "multikey", "Opção inválida.");
    return;
  }

  const accepted = await ctx.ui.dialog.confirm({
    title: "Desfazer",
    message: `Restaurar o último backup?\n\n${RESTART_NOTICE}`,
  });
  if (accepted !== true) return;

  let restored: boolean;
  try {
    restored = io.restoreLatest(file);
  } catch {
    await alertUser(ctx, "multikey", "Falha ao restaurar o backup.");
    return;
  }
  if (!restored) {
    notify(ctx, "Nenhum backup encontrado.", "warning");
    return;
  }
  notify(ctx, `Backup restaurado. ${RESTART_NOTICE}`, "success");
}

async function runAccountsMenu(
  ctx: TuiFlowContext,
  io: TuiIo,
  paths: TuiPaths,
): Promise<void> {
  while (true) {
    const action = await ctx.ui.dialog.select({
      title: "Contas",
      options: [
        { title: "Adicionar conta", value: "add" },
        { title: "Remover conta", value: "remove" },
        { title: "Voltar", value: "back" },
      ],
    });
    if (action === undefined || action === "back") return;
    if (action === "add") await runAddAccount(ctx, io, paths);
    else if (action === "remove") await runRemoveAccount(ctx, io, paths);
    else return;
  }
}

/** Executa o menu principal do `/multikey` até o usuário sair ou cancelar. */
export async function runMultikeyMenu(
  ctx: TuiFlowContext,
  deps?: TuiFlowDeps,
): Promise<void> {
  const { io, paths } = resolveDeps(deps);
  while (true) {
    const action = await ctx.ui.dialog.select({
      title: "Multikey",
      options: [
        { title: "Contas e providers", value: "accounts" },
        { title: "Subagentes e fallback", value: "agents" },
        { title: "Estado", value: "status" },
        { title: "Desfazer alteração", value: "undo" },
        { title: "Sair", value: "exit" },
      ],
    });
    if (action === undefined || action === "exit") return;
    if (action === "accounts") await runAccountsMenu(ctx, io, paths);
    else if (action === "agents") await runAgentsFlow(ctx, io, paths);
    else if (action === "status") await runStatusFlow(ctx, io, paths);
    else if (action === "undo") await runUndoFlow(ctx, io, paths);
    else return;
  }
}
