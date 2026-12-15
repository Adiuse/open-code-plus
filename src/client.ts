import { Buffer } from "node:buffer";
import { OpenCode } from "@opencode/client";
import type { BridgeConfig } from "./config.js";

export function createOpenCodeClient(config: BridgeConfig) {
  const authorization = `Basic ${Buffer.from(`opencode:${config.password}`, "utf8").toString("base64")}`;
  return OpenCode.make({
    baseUrl: config.account.baseUrl,
    headers: { authorization },
  });
}
