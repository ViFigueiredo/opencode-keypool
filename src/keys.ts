import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export type KeyAccount = {
  name: string;
  keyFile?: string;
  env?: string;
};

export type KeyIo = {
  read: (filePath: string) => string;
  statMode: (filePath: string) => number;
  env: Record<string, string | undefined>;
  home: string;
  /** Padrão: `process.platform`. No Windows os bits de permissão POSIX não se aplicam. */
  platform?: string;
};

export type KeyResult = {
  key: string | null;
  problem?: string;
};

const realIo: KeyIo = {
  read: (filePath) => fs.readFileSync(filePath, "utf8"),
  statMode: (filePath) => fs.statSync(filePath).mode,
  env: process.env,
  home: os.homedir(),
};

function expandHome(filePath: string, home: string): string {
  if (filePath === "~") return home;
  if (filePath.startsWith("~/")) return path.join(home, filePath.slice(2));
  return filePath;
}

/** Lê a chave de uma conta via keyFile (0600) ou variável de ambiente. */
export function readKey(account: KeyAccount, io: KeyIo = realIo): KeyResult {
  if (typeof account.keyFile === "string") {
    if (account.keyFile.length === 0) return { key: null, problem: "missing" };
    const filePath = expandHome(account.keyFile, io.home);
    try {
      // Qualquer permissão de grupo/outros descarta a chave (só faz sentido em POSIX).
      if ((io.platform ?? process.platform) !== "win32" && (io.statMode(filePath) & 0o077) !== 0) {
        return { key: null, problem: "insecure-permissions" };
      }
      const key = io.read(filePath).trim();
      return key.length > 0 ? { key } : { key: null, problem: "empty" };
    } catch {
      return { key: null, problem: "unreadable" };
    }
  }

  if (typeof account.env === "string" && account.env.length > 0) {
    const raw = io.env[account.env];
    if (raw === undefined) return { key: null, problem: "missing" };
    const key = raw.trim();
    return key.length > 0 ? { key } : { key: null, problem: "empty" };
  }

  return { key: null, problem: "missing" };
}
