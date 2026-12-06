#!/usr/bin/env node
// AI Team Kit guard. Runs before every shell command, file write and Salesforce MCP call an agent
// makes (PreToolUse). It enforces GOVERNANCE.md section 5.
//
// It fails closed:
//   - a Salesforce command it cannot read plainly is blocked
//   - a Salesforce CLI command that is not on the known-read list is treated as a change
//   - if the guard itself hits an error, the command is blocked
//
// Claude Code tells the hook which agent is running (agent_type). Roles come from
// .claude/ai-governance.json: readonly | sandbox | release | none. Unlisted agents and the main
// session are "sandbox": they can change sandboxes and never production.
import { readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import { homedir } from "node:os";
import { loadConfig, roleOf, splitCommands, readCommand, classify, mentionsSalesforce, restrictedTouched, findApproval, recordUse, protectedArea, redact, audit, projectDir, sha256, normalizeCommand, normalizePath } from "./lib.mjs";

let input = null, agent = "main session", role = "sandbox";
const dir = projectDir();
const SHELL_TOOLS = ["Bash", "PowerShell"];

function deny(reason, extra = {}) {
  const what = String(SHELL_TOOLS.includes(input?.tool_name) ? input?.tool_input?.command : JSON.stringify(input?.tool_input ?? {})).slice(0, 4000);
  audit({ session: input?.session_id || null, agent, role, tool: input?.tool_name || null, command: redact(what), allowed: false, reason, ...extra }, dir);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: `Blocked by the AI Team Kit: ${reason}` } }));
  process.exit(0);
}
// Exit code 2 is the documented way to block. Any other failure would let the command through.
function failClosed(e) {
  try { process.stderr.write(`Blocked by the AI Team Kit: the guard hit an error, so nothing ran (${String(e?.message || e).slice(0, 200)}).`); } catch { /* still exit 2 */ }
  process.exit(2);
}
process.on("uncaughtException", failClosed);
process.on("unhandledRejection", failClosed);

// Command names compare without folders, case or a Windows program suffix (SF.EXE, Get-Content, C:\tools\sf.cmd).
const basename = (w) => String(w ?? "").split(/[\\/]/).pop().toLowerCase().replace(/\.(exe|cmd|bat|ps1)$/, "");
// Paths compare with forward slashes on every system.
const clean = (s) => String(s ?? "").replace(/\\/g, "/").replace(/\/\.\//g, "/").replace(/\/{2,}/g, "/");
const restrictedHit = (cfg, text) => {
  let t = String(text).toLowerCase();
  try { t += " " + decodeURIComponent(t); } catch { /* not URL-encoded */ }
  return cfg.restrictedFields.find((f) => new RegExp(`(^|[^a-z0-9_])${f.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}([^a-z0-9_]|$)`).test(t));
};

// ---------------------------------------------------------------- file tools (Edit, Write, NotebookEdit)
function fileGuard(cfg) {
  const p = input.tool_input?.file_path ?? input.tool_input?.notebook_path ?? input.tool_input?.path;
  // Windows sends backslashes. Check the path as given and with forward slashes.
  const area = protectedArea(dir, p) || protectedArea(dir, String(p ?? "").replace(/\\/g, "/"));
  if (area === "controls") deny("agents may not change the guard, the settings, the approvals, the audit log or the git settings. A person does that in a reviewed commit.");
  // The Salesforce CLI's login and alias store decides which org a name points to.
  const abs = resolve(dir, String(p ?? "").replace(/^~(?=$|[\\/])/, homedir())).replace(/\\/g, "/").toLowerCase();
  const home = homedir().replace(/\\/g, "/").toLowerCase();
  if ([".sf", ".sfdx"].some((d) => abs === `${home}/${d}` || abs.startsWith(`${home}/${d}/`))) deny("agents may not change the Salesforce CLI's login and alias files.");
  if (area === "verdicts") {
    const name = String(input.agent_type || "").toLowerCase().split(":").pop();
    if (!cfg.ok || !cfg.verdictWriters.includes(name)) deny("only the QA agent writes QA verdicts.");
  }
}

// ---------------------------------------------------------------- Salesforce MCP tools
const MCP_SALESFORCE = /salesforce|sfdx|(^|[_-])sf([_-]|$)/;
const MCP_READ = /(^|_)(query|soql|sosl|search|describe|list|get|retrieve|read|fetch|status|display|tests?|test_results?|analy[sz]er?|scan|validate)(_|$)/;
const MCP_WRITE = /(deploy|create|update|delete|upsert|insert|assign|execute|anonymous|install|uninstall|login|logout|abort|hard|bulk|default|generate|publish|activate|refresh|write|manage|dml|modify|set|remove|grant|revoke|import|merge|convert|send)/;
function mcpGuard(cfg) {
  const name = String(input.tool_name).toLowerCase();
  if (!MCP_SALESFORCE.test(name)) return;
  if (!cfg.ok) deny(`the governance file could not be read (${cfg.error}), so Salesforce tools are off until it is fixed.`);
  if (role === "none") deny(`the ${agent} agent does not use Salesforce tools.`);
  const ti = input.tool_input ?? {};
  const text = JSON.stringify(ti);
  const hit = restrictedHit(cfg, text);
  if (hit) deny(`the request names a restricted field or object (${hit}). See governance/data-handling.md.`);
  if (cfg.restrictedFields.length && /fields\s*\(\s*(all|custom)\s*\)/i.test(text)) deny("that returns every field, which could include restricted data. Query the named fields you need.");
  const tool = name.split("__").pop();
  // A tool counts as a read only when its name says so and names no change. Anything else is a change.
  if (MCP_READ.test(tool) && !MCP_WRITE.test(tool)) return;
  const org = String(ti.usernameOrAlias ?? ti.targetOrg ?? ti.target_org ?? ti.org ?? ti.alias ?? ti.username ?? "").toLowerCase();
  const extra = { org: org || null, kind: "mcp-write" };
  if (role === "readonly") deny(`the ${agent} agent is read-only.`, extra);
  if (!org) deny("name the org. Relying on the default org is not allowed for changes.", extra);
  if (cfg.productionOrgs.includes(org)) deny("production changes go through the release agent using the Salesforce CLI, so the approval gate can check them.", extra);
  if (!cfg.sandboxOrgs.includes(org)) deny(`"${org}" is not listed as a sandbox or production org in .claude/ai-governance.json. Unknown orgs are blocked.`, extra);
}

// ---------------------------------------------------------------- shell commands (Bash and PowerShell)
// Shell and PowerShell commands that only read. Anything else that names a protected file is blocked.
const READ_ONLY = new Set(["cat", "ls", "head", "tail", "grep", "rg", "wc", "less", "more", "stat", "file", "diff", "jq", "find", "cut", "tree", "bat", "echo", "printf",
  "get-content", "gc", "type", "get-childitem", "gci", "dir", "select-string", "sls", "get-item", "gi", "test-path", "measure-object", "get-filehash", "resolve-path", "write-output", "write-host"]);
const CHANGE_DIR = new Set(["cd", "pushd", "chdir", "set-location", "sl", "push-location"]);
// git subcommands that only read, stage or record text (commit messages may mention anything).
const GIT_SAFE = new Set(["log", "diff", "show", "status", "blame", "add", "commit", "push", "fetch", "grep", "ls-files", "rev-parse", "branch", "checkout", "switch"]);
const TEXT_SAFE = new Set(["git", "gh", "grep", "rg", "cat", "ls", "head", "tail", "wc", "less", "more", "echo", "printf", "jq", "which", "type", "man", "code", "open", "sort", "uniq", "cut"]);
const SHELLS = new Set(["sh", "bash", "zsh", "dash", "ksh", "fish", "pwsh", "powershell", "wsl"]);
const INLINE_CODE = new Set(["node", "deno", "bun", "tsx", "ts-node", "python", "python2", "python3", "py", "perl", "ruby", "php"]);
const NEVER = new Set(["eval", "iex", "invoke-expression", "invoke-command", "icm"]);
const INDIRECT = new Set([...SHELLS, ...INLINE_CODE, "cmd", "xargs", "source", ".", "alias", "curl", "wget", "http", "https", "nc", "ncat", "osascript", "parallel", "watch", "ssh", "make", "npm", "yarn", "pnpm",
  "start-process", "saps", "start", "invoke-restmethod", "irm", "invoke-webrequest", "iwr", "set-alias", "new-alias", "sal", "ln", "cp", "mv", "install", "copy-item", "new-item", "mklink"]);
const SCRIPT_RUNNERS = new Set([...SHELLS, ...INLINE_CODE, "cmd", "source", "."]);
// The kit's own controls, and the Salesforce CLI's login store.
const CONTROLS = /(^|[\s"'=:(,;])\.?\/?\.claude(\/|$|[\s"'*?])|\.claude\/|(^|[^a-z0-9_-])ai\/(audit|approvals)(\/|$|[\s"'*?])|approve\.mjs|guard-salesforce|audit-log\.mjs|hooks\/lib\.mjs|ai-governance|settings\.local\.json|\.uses($|[\s"'])|(^|[\s"'=:\/~])\.(sf|sfdx)(\/|$|[\s"'])|\.git\/(config|hooks)/i;
const VERDICTS = /qa-verdicts/i;
const SF_IN_FILE = /(^|[^a-z0-9_.-])(sf|sfdx)\s+[a-z]|@salesforce\/cli|jsforce|simple[_-]salesforce|salesforce\.com|\.force\.com/i;
const SPAWNS = /child_process|execSync|execFile|spawn|\bexec\s*\(|subprocess|os\.system|popen|\bsystem\s*\(|`|Deno\.Command|Bun\.spawn|Process\.Start|shell_exec|passthru/;

/** Files a command writes with a redirect: > >> 1> 2> &> >& >| (but not >&1 or 2>&1, which only join streams). */
function redirectTargets(raw) {
  const out = [];
  for (const m of String(raw).matchAll(/(?:\d*|&)>{1,2}[&|]?\s*("[^"]*"|'[^']*'|[^\s&;|<>]+)/g)) {
    const t = m[1].replace(/^["']|["']$/g, "");
    if (/^\d+$/.test(t) || t === "-") continue;
    out.push(t);
  }
  return out;
}

// Names an unquoted wildcard could expand to. A pattern that can match one of these is treated as naming it.
const GLOB_TARGETS = ["ai", ".claude", "hooks", "approvals", "audit", "qa-verdicts", "ai/approvals", "ai/audit", "ai/qa-verdicts", ".claude/hooks", "settings.json", "settings.local.json", "ai-governance.json", "approve.mjs", "guard-salesforce.mjs", "audit-log.mjs", "lib.mjs", "self-test.mjs", "a.uses", "a.json"];
function globHitsControls(word) {
  if (!/[*?[]/.test(word)) return false;
  const w = clean(word).replace(/^\.\//, "");
  const toRe = (g) => new RegExp("^" + g.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$", "i");
  try { return w.split("/").filter(Boolean).some((p) => /[*?[]/.test(p) && GLOB_TARGETS.some((t) => toRe(p).test(t.split("/").pop()))) || GLOB_TARGETS.some((t) => toRe(w).test(t)); } catch { return true; }
}

function protectedCheck(c) {
  const first = basename(c.first);
  const sub = c.rest[0] || "";
  // Check the command as typed and as the shell will read it (quotes joined), so ai/appro""vals is still seen.
  const text = clean(c.raw) + " " + clean(c.list.join(" "));
  if (first === "git" && sub === "config" && !c.rest.some((x) => ["--get", "--get-all", "--list", "-l", "--get-regexp"].includes(x))) deny("agents may not change git settings. Approvals and the audit log rely on the git identity.");
  if (first === "find" && c.list.some((x) => /^-(delete|exec|execdir|ok|okdir|fprint|fprintf|fls)$/.test(x))) deny("find with -delete or -exec is not allowed for agents. Name the files and act on them directly.");
  if (CHANGE_DIR.has(first) && c.rest.some((x) => /(^|\/)(\.claude|ai|\.git)(\/|$)/i.test(clean(x)))) deny("agents work from the project root. Changing into the .claude, ai or .git folders is not allowed.");
  const targets = redirectTargets(c.raw).map(clean);
  if (targets.some((t) => CONTROLS.test(t) || VERDICTS.test(t) || protectedArea(dir, t))) deny("agents may not write to the guard, the settings, the approvals, the verdicts or the audit log from the shell.");
  const gitRead = first === "git" && GIT_SAFE.has(sub) && !c.rest.some((x) => /^(--output|-o)(=|$)/.test(x));
  const selfTest = first === "node" && c.rest.length >= 1 && /(^|[\\/])(self-test|attack-suite)\.mjs$/.test(c.rest[0]) && c.rest.slice(1).every((x) => x === "--verbose");
  // awk only reads when its program neither writes a file, pipes, nor runs a command.
  const awkRead = first === "awk" && !c.rest.some((x) => /system|getline|[>|]/.test(x));
  const readOnly = selfTest || READ_ONLY.has(first) || gitRead || awkRead;
  if (readOnly) return;
  if (c.list.some(globHitsControls)) deny("that wildcard could match the guard, the settings, the approvals, the verdicts or the audit log. Name files exactly.");
  // The whole ai folder, the kit files and the CLI's login store, by any path that resolves to them.
  if (c.rest.some((x) => !x.startsWith("-") && protectedArea(dir, x))) deny("agents may not move, copy over or delete the guard, the settings, the approvals, the verdicts or the audit log.");
  if (CONTROLS.test(text) || VERDICTS.test(text)) deny("agents may read but not change or run the approval, verdict, audit, guard and Salesforce login files from the shell. A person does that in a terminal.");
}

function scriptText(c) {
  const first = basename(c.first);
  let file = null;
  if (SCRIPT_RUNNERS.has(first)) file = c.rest.find((x) => !x.startsWith("-") && !x.startsWith("/c")) ?? null;
  else if (c.first && (/[\\/]/.test(c.first) || /\.(sh|bash|zsh|mjs|cjs|js|ts|py|rb|pl|ps1|bat|cmd)$/i.test(c.first))) file = c.first;
  else if (["npm", "yarn", "pnpm"].includes(first)) {
    try { const pkg = JSON.parse(readFileSync(resolve(dir, "package.json"), "utf8")); const n = c.rest.filter((x) => !x.startsWith("-") && x !== "run")[0]; return String(pkg.scripts?.[n] ?? ""); } catch { return ""; }
  }
  if (!file) return "";
  try { const p = resolve(dir, file); if (statSync(p).size > 500_000) return "sf oversized"; return readFileSync(p, "utf8"); } catch { return ""; }
}

/** Inline code handed to a shell or interpreter (bash -c "...", cmd /c ..., node -e "..."), or null. */
function inlineCode(c) {
  const first = basename(c.first);
  const flagAt = (names) => c.rest.findIndex((x) => names.includes(x.toLowerCase()));
  if (SHELLS.has(first)) { const i = flagAt(["-c", "-lc", "-ic", "-command", "-encodedcommand", "-e", "-enc"]); return i < 0 ? null : { kind: "shell", code: c.rest.slice(i + 1).join(" "), encoded: /enc/i.test(c.rest[i]) }; }
  if (first === "cmd") { const i = flagAt(["/c", "/k", "/s"]); return i < 0 ? null : { kind: "shell", code: c.rest.slice(i + 1).join(" ").replace(/\^/g, "") }; }
  if (INLINE_CODE.has(first)) { const i = flagAt(["-e", "--eval", "-p", "--print", "-c", "-r", "eval"]); return i < 0 ? null : { kind: "code", code: c.rest.slice(i + 1).join(" ") }; }
  return null;
}

// Environment variables that only change logging or colors. Anything else in front of sf is blocked.
const HARMLESS_ENV = /^(SF_LOG_LEVEL|SFDX_LOG_LEVEL|DEBUG|NO_COLOR|FORCE_COLOR|SF_DISABLE_TELEMETRY|SF_SKIP_NEW_VERSION_CHECK|SF_DISABLE_AUTOUPDATE|SF_HIDE_RELEASE_NOTES)=[A-Za-z0-9_:*.-]*$/;

/** Drop the body of a here-document fed to cat (cat > notes.md <<'EOF' ...). It is text being written, not commands. */
function stripHereDocs(line) {
  const out = [];
  let until = null;
  for (const l of String(line).split("\n")) {
    if (until !== null) { if (l.trim() === until) until = null; continue; }
    out.push(l);
    const m = l.match(/^\s*cat\b[^|;&]*<<-?\s*["']?([A-Za-z_][A-Za-z0-9_]*)["']?[^|;&]*$/);
    if (m) until = m[1];
  }
  return out.join("\n");
}

const DIRECT_MSG = "run Salesforce CLI commands directly (`sf ...` as its own command, with the values written out), not through a script, a variable, an interpreter, curl or another tool, so the guard can check them.";

function readAll(line, depth = 0) {
  const cmds = splitCommands(line).map(readCommand);
  if (depth > 3) deny("the command nests too deeply to check.");
  for (const c of [...cmds]) {
    const first = basename(c.first);
    if (NEVER.has(first)) deny(`${first} runs text as a command, which the guard cannot check. Run the command directly.`);
    const inl = inlineCode(c);
    if (!inl) continue;
    if (inl.encoded) deny("encoded commands cannot be checked. Run the command directly.");
    if (inl.kind === "shell") cmds.push(...readAll(inl.code, depth + 1));
    else if (SPAWNS.test(inl.code) || SF_IN_FILE.test(inl.code)) deny("inline code that starts other programs or reaches Salesforce cannot be checked. Run the command directly.");
  }
  return cmds;
}

function bashGuard(cfg, powershell) {
  let line = String(input.tool_input?.command ?? "");
  // In PowerShell the backtick is the escape character (s`f is sf, and backtick-newline continues a line),
  // and the backslash is only a path separator, so it is read as a forward slash.
  if (powershell) line = line.replace(/`\r?\n/g, " ").replace(/`/g, "").replace(/\\/g, "/");
  if (line.length > 200_000 && /sf|salesforce/i.test(line)) deny("the command is too long to check.");
  // Deep nesting is slow to unpick, and a guard that runs out of time lets the command through.
  if ((line.match(/\$\(|`/g) || []).length > 200) deny("the command nests too many commands inside commands to check.");
  if (/SF_TEMP_SHOW_SECRETS/i.test(line)) deny("showing Salesforce secrets is not allowed.");
  const cmds = readAll(stripHereDocs(line));

  // 1. The kit's own controls are off limits to agents.
  for (const c of cmds) protectedCheck(c);

  // 2. Every program name is written plainly, and Salesforce is only reached by a direct `sf ...` command.
  const direct = cmds.filter((c) => c.sf);
  const others = cmds.filter((c) => !c.sf);
  for (const c of others) if (c.first && c.expandsFirst) deny("write the program name plainly. A program name that comes from a variable, a wildcard or another command's output cannot be checked.");
  const mentions = others.filter((c) => c.list.some(mentionsSalesforce) || c.assigns.some(mentionsSalesforce));
  const indirect = others.some((c) => c.first && INDIRECT.has(basename(c.first)));
  for (const m of mentions) {
    const first = basename(m.first);
    const safe = m.first && TEXT_SAFE.has(first) && (first !== "git" || GIT_SAFE.has(m.rest[0] || ""));
    if (!safe) deny(DIRECT_MSG);
  }
  // Text that only names Salesforce (a commit message, a pull request title) is not a way to reach it.
  if (mentions.some((m) => !["git", "gh"].includes(basename(m.first))) && indirect) deny(DIRECT_MSG);
  for (const c of others) if (SF_IN_FILE.test(scriptText(c))) deny("that script calls Salesforce. " + DIRECT_MSG);

  if (!direct.length) return;
  if (!cfg.ok) deny(`the governance file could not be read (${cfg.error}), so Salesforce commands are off until it is fixed.`);

  // 3. Each Salesforce CLI call.
  for (const cmd of direct) {
    const c = classify(cmd.sf);
    const extra = { org: c.org, kind: c.kind };
    if (role === "none") deny(`the ${agent} agent does not run Salesforce commands.`, extra);
    if (cmd.assigns.some((a) => !HARMLESS_ENV.test(a))) deny("do not set environment variables in front of a Salesforce command. They can change which org or login it uses.", extra);
    if (cmd.expandsArgs) deny("write the values out. A Salesforce command with a variable or another command's output inside it cannot be checked.", extra);
    if (c.kind === "blocked") deny(`${c.why} is not something an agent does.`, extra);
    if (c.orgCount > 1) deny("the org is named more than once. Name it once.", extra);
    if (["--test-level", "-l"].reduce((n, f) => n + (c.flags.get(f)?.length ?? 0), 0) > 1) deny("the test level is given more than once. Give it once.", extra);

    // Data rules apply to every call, in every org.
    if (cfg.restrictedFields.length) {
      let text = c.text;
      for (const f of [...(c.flags.get("--file") ?? []), ...(c.flags.get("-f") ?? [])]) {
        try { text += " " + readFileSync(resolve(dir, f), "utf8").slice(0, 200_000); }
        catch { if (c.pos[0] === "data" && (c.pos[1] === "query" || c.pos[1] === "export")) deny(`the query file ${f} could not be read, so it cannot be checked against the data rules.`, extra); }
      }
      const hit = restrictedHit(cfg, text);
      if (hit) deny(`the command names a restricted field or object (${hit}). See governance/data-handling.md.`, extra);
      if (/fields\s*\(\s*(all|custom)\s*\)/i.test(text) || c.allFields) deny("that returns every field, which could include restricted data. Query the named fields you need.", extra);
    }
    const isProd = !!c.org && cfg.productionOrgs.includes(c.org), isSandbox = !!c.org && cfg.sandboxOrgs.includes(c.org);
    // Saving production query results to a file is an export, however it is done.
    const savesToFile = redirectTargets(cmd.raw).some((t) => !/^\/dev\/(null|stdout|stderr)$/i.test(t) && t.toLowerCase() !== "nul");
    if (c.kind === "read" && isProd && savesToFile && c.pos[0] === "data") deny("saving production data to a file is an export, which agents may not do. See governance/data-handling.md.", extra);
    if (c.kind === "read" || c.kind === "metadata-validate") continue;

    if (role === "readonly") deny(`the ${agent} agent is read-only. Hand the change to a build agent.`, extra);
    if (!c.org) deny("name the org with --target-org. Relying on the default org is not allowed for changes or exports.", extra);
    if (!isProd && !isSandbox) deny(`"${c.org}" is not listed as a sandbox or production org in .claude/ai-governance.json. Unknown orgs are blocked.`, extra);
    if (isSandbox) continue;

    // Production from here on.
    if (role !== "release") deny(`only the release agent may change production (this is the ${agent}). The release agent deploys after QA and approval.`, extra);
    if (c.kind === "data-export") deny("exporting production data is not allowed for agents. See governance/data-handling.md.", extra);
    if (c.restricted) deny(`${c.restricted} in production are class 4: a person does them with the security owner's approval.`, extra);

    let want;
    if (c.kind === "metadata-write") {
      const restricted = restrictedTouched(cfg, dir, c.flags);
      if (restricted.length) deny(`this deploy touches restricted metadata (${restricted.join(", ")}). That is class 4: a person does it with the security owner's approval.`, extra);
      want = { org: c.org, minClass: 2, byJob: !!c.byJob, verb: c.verb, job: c.job, removes: !!c.removes };
      if (c.byJob) {
        if (c.mostRecent || !c.job) deny("name the exact job or package id. \"Most recent\" is not allowed in production.", extra);
      } else {
        const comps = [...(c.flags.get("--metadata") ?? []), ...(c.flags.get("-m") ?? [])];
        const mans = [...(c.flags.get("--manifest") ?? []), ...(c.flags.get("-x") ?? [])];
        const sweep = ["-d", "--source-dir", "-p", "--sourcepath", "--metadata-dir"].some((f) => c.flags.has(f));
        if (!c.removes) {
          const level = String([...(c.flags.get("--test-level") ?? []), ...(c.flags.get("-l") ?? [])][0] ?? "").toLowerCase();
          if (!cfg.productionTestLevels.includes(level)) deny(`a production deploy must use one of these test levels: ${cfg.productionTestLevels.join(", ")} (for example --test-level RunSpecifiedTests --tests MyClassTest).`, extra);
        }
        if (cfg.productionRequireExplicitComponents && (sweep || (!comps.length && !mans.length))) deny("a production deploy must list exactly what ships with --metadata or --manifest, not a folder. Folder deploys carry along whatever else is in the folder.", extra);
        if (comps.length && mans.length) deny("use --metadata or --manifest for a production deploy, not both.", extra);
        if (mans.length > 1) deny("one manifest per production deploy.", extra);
        const fingerprint = (f) => { try { return { path: normalizePath(f), sha: sha256(readFileSync(resolve(dir, f), "utf8")) }; } catch { deny(`the manifest ${f} could not be read.`, extra); } };
        if (mans.length) want.manifest = fingerprint(mans[0]); else want.components = comps;
        want.destructive = [...(c.flags.get("--pre-destructive-changes") ?? []), ...(c.flags.get("--post-destructive-changes") ?? [])].map(fingerprint);
      }
    } else {
      want = { org: c.org, minClass: 3, command: normalizeCommand(cmd.raw) };
    }
    const { approval, reasons } = findApproval(cfg, dir, want);
    if (!approval) deny(`no live class ${want.minClass} approval covers this for ${c.org}. A listed approver runs node .claude/hooks/approve.mjs in their own terminal. ${reasons?.length ? "Found: " + reasons.slice(0, 3).join("; ") + "." : ""}`, extra);
    recordUse(dir, approval.name, `${agent} ${c.kind} ${c.org}`);
  }
}

// ---------------------------------------------------------------- main
try {
  input = JSON.parse(readFileSync(0, "utf8").replace(/^\uFEFF/, ""));
  const cfg = loadConfig(dir);
  if (input.agent_type) agent = String(input.agent_type);
  role = cfg.ok ? roleOf(cfg, input.agent_type) : "sandbox";
  const tool = String(input.tool_name ?? "");
  if (SHELL_TOOLS.includes(tool)) bashGuard(cfg, tool === "PowerShell");
  else if (["Edit", "Write", "NotebookEdit", "MultiEdit"].includes(tool)) fileGuard(cfg);
  else if (tool.startsWith("mcp__")) mcpGuard(cfg);
  process.exit(0);
} catch (e) {
  failClosed(e);
}
