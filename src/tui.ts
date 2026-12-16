import { runKeypoolMenu, type TuiFlowContext, type TuiFlowDeps } from "./tui-flows.ts";

const COMMAND_NAME = "keypool";
const COMMAND_TITLE = "Keypool: contas e fallback";
const COMMAND_GROUP = "Keypool";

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

/** Registra o comando `/keypool` no keymap do host TUI. */
export function setupTui(ctx: TuiSetupContext, deps?: TuiFlowDeps): void {
  if (!ctx || !ctx.keymap || typeof ctx.keymap.layer !== "function") return;
  const run = async (): Promise<void> => {
    await runKeypoolMenu(ctx, deps);
  };
  ctx.keymap.layer(() => ({
    // Sem `mode: "global"` a camada fica no modo `base` e o comando não aparece no prompt.
    mode: "global",
    commands: [
      {
        id: "keypool.open",
        title: COMMAND_TITLE,
        group: COMMAND_GROUP,
        palette: true,
        slash: { name: COMMAND_NAME },
        run,
      },
    ],
  }));
}
