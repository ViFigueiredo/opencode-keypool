import fs from "node:fs";
import { parseConfig } from "./config.ts";
import { redact } from "./redact.ts";
import type { Config } from "./types.ts";

export type ConfigStoreIo = {
  read: (filePath: string) => string;
  mtimeMs: (filePath: string) => number;
};

export type ConfigStore = {
  get: () => Config | null;
  errors: () => string[];
};

const realIo: ConfigStoreIo = {
  read: (filePath) => fs.readFileSync(filePath, "utf8"),
  mtimeMs: (filePath) => fs.statSync(filePath).mtimeMs,
};

const READ_FAILURE = redact("Falha ao ler a configuração");

/**
 * Lê o `multikey.jsonc` a quente, relendo somente quando o mtime muda.
 * Config inválida ou falha de leitura mantém a última configuração válida e
 * acumula mensagens sanitizadas em `errors()`.
 */
export function createConfigStore(
  filePath: string,
  io: ConfigStoreIo = realIo,
): ConfigStore {
  let lastMtime: number | null = null;
  let loadedOnce = false;
  let current: Config | null = null;
  let currentErrors: string[] = [];

  function load(): void {
    try {
      const result = parseConfig(io.read(filePath));
      if (result.ok) {
        current = result.value as unknown as Config;
        currentErrors = [];
        return;
      }
      currentErrors = result.errors.map((error) => redact(error));
    } catch {
      // Na primeira falha de leitura o arquivo é tratado como ausente; depois de
      // uma configuração válida, a falha é reportada sem derrubar quem lê.
      currentErrors = current === null ? [] : [READ_FAILURE];
    }
  }

  function get(): Config | null {
    let mtime: number | null = null;
    try {
      mtime = io.mtimeMs(filePath);
    } catch {
      if (current !== null) currentErrors = [READ_FAILURE];
      else currentErrors = [];
      return current;
    }

    if (!loadedOnce || mtime !== lastMtime) {
      loadedOnce = true;
      lastMtime = mtime;
      load();
    }
    return current;
  }

  return {
    get,
    errors: () => [...currentErrors],
  };
}
