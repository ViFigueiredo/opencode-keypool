import { runMultikeyMenu, type TuiFlowContext, type TuiFlowDeps } from "./tui-flows.ts";

const COMMAND_NAME = "multikey";
const COMMAND_TITLE = "Multikey: contas e fallback";
const COMMAND_GROUP = "Multikey";

type TuiSetupContext = TuiFlowContext & {
  keymap?: {
    /** Tipo real do host: recebe uma factory pura de camada e não devolve nada. */
    layer(factory: () => { mode: string; commands: ReadonlyArray<KeymapCommandSpec> }): void;
  };
};

type KeymapCommandSpec = {
  palette: true;
  id: string;
  title: string;
  group: string;
  slash: { name: string };
  run: () => Promise<void>;
};

/** Registra o comando `/multikey` no keymap do host TUI. */
export function setupTui(ctx: TuiSetupContext, deps?: TuiFlowDeps): void {
  if (!ctx || !ctx.keymap || typeof ctx.keymap.layer !== "function") return;
  const run = async (): Promise<void> => {
    await runMultikeyMenu(ctx, deps);
  };
  ctx.keymap.layer(() => ({
    // Sem `mode: "global"` a camada fica no modo `base` e o comando não aparece no prompt.
    mode: "global",
    commands: [
      {
        id: "multikey.open",
        title: COMMAND_TITLE,
        group: COMMAND_GROUP,
        palette: true,
        slash: { name: COMMAND_NAME },
        run,
      },
    ],
  }));
}
