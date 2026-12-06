#!/usr/bin/env node
// AI Team Kit audit log. Runs after every tool call, whether it worked or failed (PostToolUse and
// PostToolUseFailure), and writes one line per Salesforce action to ai/audit/YYYY-MM.jsonl.
// Blocked calls are logged by the guard. An audit problem never blocks work.
import { readFileSync } from "node:fs";
import { splitCommands, readCommand, classify, redact, audit } from "./lib.mjs";

try {
  const input = JSON.parse(readFileSync(0, "utf8").replace(/^﻿/, ""));
  const tool = String(input?.tool_name ?? "");
  const common = { session: input.session_id || null, agent: input.agent_type || "main session", tool, allowed: true, failed: input.hook_event_name === "PostToolUseFailure" || undefined };
  if (tool === "Bash" || tool === "PowerShell") {
    let line = String(input?.tool_input?.command ?? "");
    if (tool === "PowerShell") line = line.replace(/`\r?\n/g, " ").replace(/`/g, "").replace(/\\/g, "/");
    const calls = splitCommands(line).map(readCommand).filter((c) => c.sf).map((c) => classify(c.sf));
    if (calls.length) audit({ ...common, command: redact(line), org: calls.map((c) => c.org).filter(Boolean).join(",") || null, kind: [...new Set(calls.map((c) => c.kind))].join(",") });
  } else if (/^mcp__.*(salesforce|sfdx|(^|_)sf(_|$))/i.test(tool)) {
    const ti = input.tool_input ?? {};
    audit({ ...common, command: redact(JSON.stringify(ti)), org: ti.usernameOrAlias || ti.targetOrg || ti.target_org || ti.org || null, kind: "mcp" });
  }
} catch { /* never block on audit */ }
process.exit(0);
