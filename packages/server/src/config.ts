import { createHash, randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import {
  DEFAULT_BRIDGE_HOST,
  DEFAULT_BRIDGE_PORT,
} from "@webmcp-bridge/protocol";

export interface BridgeConfig {
  host: string;
  port: number;
  token: string;
  tokenPath: string;
  mutatingPermissionMode: "ask" | "allow" | "deny";
  requestTimeoutMs: number;
  /** WebSocket ping interval. 0 disables. */
  heartbeatIntervalMs: number;
}

function defaultTokenPath(): string {
  return join(homedir(), ".webmcp-bridge", "token");
}

function generateToken(): string {
  return randomBytes(24).toString("base64url");
}

function loadOrCreateToken(tokenPath: string, envToken?: string): string {
  if (envToken && envToken.length > 0) return envToken;
  try {
    if (existsSync(tokenPath)) {
      const existing = readFileSync(tokenPath, "utf8").trim();
      if (existing.length > 0) return existing;
    }
  } catch {
    // fall through to create
  }
  const token = generateToken();
  mkdirSync(join(tokenPath, ".."), { recursive: true });
  writeFileSync(tokenPath, `${token}\n`, { mode: 0o600 });
  return token;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): BridgeConfig {
  const port = Number(env.WEBMCP_BRIDGE_PORT ?? DEFAULT_BRIDGE_PORT);
  const host = env.WEBMCP_BRIDGE_HOST ?? DEFAULT_BRIDGE_HOST;
  const tokenPath = env.WEBMCP_BRIDGE_TOKEN_PATH ?? defaultTokenPath();
  const token = loadOrCreateToken(tokenPath, env.WEBMCP_BRIDGE_TOKEN);
  const mode = (env.WEBMCP_BRIDGE_MUTATING_MODE ?? "allow") as
    | "ask"
    | "allow"
    | "deny";

  if (host !== "127.0.0.1" && host !== "localhost") {
    throw new Error(
      `Refusing to bind bridge to non-localhost host: ${host}. Use 127.0.0.1.`,
    );
  }

  const heartbeatIntervalMs = Number(env.WEBMCP_BRIDGE_HEARTBEAT_MS ?? 20_000);

  return {
    host: "127.0.0.1",
    port: Number.isFinite(port) ? port : DEFAULT_BRIDGE_PORT,
    token,
    tokenPath,
    mutatingPermissionMode: ["ask", "allow", "deny"].includes(mode)
      ? mode
      : "allow",
    requestTimeoutMs: Number(env.WEBMCP_BRIDGE_TIMEOUT_MS ?? 30_000),
    heartbeatIntervalMs: Number.isFinite(heartbeatIntervalMs)
      ? heartbeatIntervalMs
      : 20_000,
  };
}

export function tokenFingerprint(token: string): string {
  return createHash("sha256").update(token).digest("hex").slice(0, 8);
}
