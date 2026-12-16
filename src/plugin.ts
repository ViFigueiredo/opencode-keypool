import { Plugin } from "@opencode/plugin";
import { setupServer } from "./server.ts";

export default Plugin.define({
  id: "opencode-keypool",
  async setup(ctx) {
    await setupServer(ctx);
  },
});
