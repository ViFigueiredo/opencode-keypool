import { Plugin } from "@opencode/plugin/tui";
import { setupTui } from "./tui.ts";
import type { TuiFlowContext } from "./tui-flows.ts";

export default Plugin.define({
  id: "opencode-multikey",
  setup(ctx) {
    setupTui(ctx as unknown as Parameters<typeof setupTui>[0] & TuiFlowContext);
  },
});
