import { Plugin } from "@opencode/plugin";
import { setupServer } from "./server.ts";

export default Plugin.define({
  id: "opencode-multikey",
  async setup(ctx) {
    await setupServer(ctx);
  },
});
