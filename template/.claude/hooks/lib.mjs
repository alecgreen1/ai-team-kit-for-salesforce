// Shared logic for the AI Team Kit guard, audit log and approval tool.
// No dependencies. Node 22+.
//
// Design rule: fail closed. A Salesforce command the guard cannot read plainly is blocked, and
// any Salesforce CLI command that is not on the known-read list is treated as a change.
import { readFileSync, existsSync, readdirSync, mkdirSync, appendFileSync, statSync, realpathSync } from "node:fs";
import { join, resolve, relative, isAbsolute, sep, dirname } from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";

export const projectDir = () => process.env.CLAUDE_PROJECT_DIR || process.cwd();
export const sha256 = (s) => createHash("sha256").update(s).digest("hex");
// A class 3 approval covers one exact command: the same words in the same order. Spacing between
// arguments does not matter. Spacing inside quotes does, because it is data.
export const normalizeCommand = (s) => JSON.stringify(words(String(s ?? "")).map((w) => w.text));
export const normalizePath = (s) => String(s ?? "").replace(/\\/g, "/").replace(/\/\.\//g, "/").replace(/\/{2,}/g, "/").replace(/^\.\//, "");

const DEFAULT_ROLES = { recon: "readonly", qa: "readonly", "build-admin": "sandbox", "build-dev": "sandbox", release: "release", scribe: "none" };

export function loadConfig(dir = projectDir()) {
  const file = join(dir, ".claude", "ai-governance.json");
  if (!existsSync(file)) return { ok: false, error: `missing ${file}` };
  try {
    const c = JSON.parse(readFileSync(file, "utf8"));
    if (!c || typeof c !== "object" || Array.isArray(c)) throw new Error("not an object");
    const lower = (a) => (Array.isArray(a) ? a.map((x) => String(x).toLowerCase().trim()).filter(Boolean) : []);
    const roles = c.roles && typeof c.roles === "object" && !Array.isArray(c.roles) ? c.roles : DEFAULT_ROLES;
    return {
      ok: true,
      productionOrgs: lower(c.productionOrgs),
      sandboxOrgs: lower(c.sandboxOrgs),
      approvers: lower(c.approvers),
      approvalMaxAgeHours: Number(c.approvalMaxAgeHours) > 0 ? Number(c.approvalMaxAgeHours) : 24,
      approvalMaxUses: Number(c.approvalMaxUses) > 0 ? Number(c.approvalMaxUses) : 3,
      restrictedFields: lower(c.restrictedFields),
      restrictedMetadata: expandRestricted(lower(c.restrictedMetadata)),
      productionTestLevels: lower(c.productionTestLevels).length ? lower(c.productionTestLevels) : ["runspecifiedtests", "runrelevanttests"],
      productionRequireExplicitComponents: c.productionRequireExplicitComponents !== false,
      roles: Object.fromEntries(Object.entries(roles).map(([k, v]) => [k.toLowerCase(), String(v).toLowerCase()])),
      verdictWriters: lower(c.verdictWriters).length ? lower(c.verdictWriters) : ["qa"],
    };
  } catch (e) {
    return { ok: false, error: `cannot read ${file}: ${e.message}` };
  }
}

/** The role of an agent. Plugin-namespaced names (kit:scribe) use the last part. Unlisted agents and the main session are "sandbox". */
export function roleOf(cfg, agentType) {
  if (!agentType) return "sandbox";
  const name = String(agentType).toLowerCase().split(":").pop();
  return cfg.roles[name] || cfg.roles[String(agentType).toLowerCase()] || "sandbox";
}

// ---------------------------------------------------------------- shell reading

/** Join backslash-newlines and drop unquoted # comments. */
export function stripComments(line) {
  const s = String(line ?? "").replace(/\\\r?\n/g, " ");
  let out = "", q = null;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q === "'") { out += ch; if (ch === "'") q = null; continue; }
    if (q === '"') { out += ch; if (ch === "\\" && i + 1 < s.length) { out += s[++i]; continue; } if (ch === '"') q = null; continue; }
    if (ch === "\\" && i + 1 < s.length) { out += ch + s[++i]; continue; }
    if (ch === "'" || ch === '"') { q = ch; out += ch; continue; }
    if (ch === "#" && (i === 0 || /\s/.test(s[i - 1]))) { while (i < s.length && s[i] !== "\n") i++; out += "\n"; continue; }
    out += ch;
  }
  return out;
}

/**
 * Split a line into simple commands at ; && || | & newlines and at ( ) { }, respecting quotes.
 * The bodies of $( ... ) and backticks are returned as extra commands, so nothing hides inside them.
 */
export function splitCommands(line) {
  const s = stripComments(line);
  const out = [], inner = [];
  let cur = "", q = null;
  const push = () => { if (cur.trim()) out.push(cur.trim()); cur = ""; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q === "'") { cur += ch; if (ch === "'") q = null; continue; }
    if (ch === "\\" && i + 1 < s.length) { cur += ch + s[++i]; continue; }
    if (ch === "`") { const j = s.indexOf("`", i + 1); const body = j < 0 ? s.slice(i + 1) : s.slice(i + 1, j); inner.push(body); cur += "__SUBST__"; i = j < 0 ? s.length : j; continue; }
    if (ch === "$" && s[i + 1] === "(") {
      let depth = 1, j = i + 2;
      for (; j < s.length && depth > 0; j++) { if (s[j] === "(") depth++; else if (s[j] === ")") depth--; }
      inner.push(s.slice(i + 2, depth === 0 ? j - 1 : s.length)); cur += "__SUBST__"; i = j - 1; continue;
    }
    if (q === '"') { cur += ch; if (ch === '"') q = null; continue; }
    if (ch === "'" || ch === '"') { q = ch; cur += ch; continue; }
    if (ch === "&" && (s[i - 1] === ">" || s[i + 1] === ">")) { cur += ch; continue; } // redirects: >& and &>
    if (ch === "\n" || ch === ";" || ch === "|" || ch === "&" || ch === "(" || ch === ")" || ch === "{" || ch === "}") { push(); continue; }
    cur += ch;
  }
  push();
  for (const body of inner) out.push(...splitCommands(body));
  return out;
}

/** Shell words of one simple command, with quotes removed and adjacent quoted parts joined (s""f becomes sf). */
export function words(cmd) {
  const out = [];
  let cur = "", has = false, q = null, expands = false, glob = false;
  const s = String(cmd ?? "");
  const end = () => { if (has) out.push({ text: cur, expands, glob }); cur = ""; has = false; expands = false; glob = false; };
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (q === "'") { if (ch === "'") q = null; else cur += ch; continue; }
    // $'...' is decoded by the shell (\x73 is s), so the word is not what it looks like.
    if (!q && ch === "$" && s[i + 1] === "'") { expands = true; continue; }
    if (!q && (ch === "*" || ch === "?" || ch === "[")) glob = true;
    if (q === '"') { if (ch === "\\" && i + 1 < s.length && '"\\$`'.includes(s[i + 1])) { cur += s[++i]; continue; } if (ch === '"') { q = null; continue; } if (ch === "$") expands = true; cur += ch; continue; }
    if (ch === "\\" && i + 1 < s.length) { cur += s[++i]; has = true; continue; }
    if (ch === "'" || ch === '"') { q = ch; has = true; continue; }
    if (/\s/.test(ch)) { end(); continue; }
    if (ch === "$") expands = true;
    cur += ch; has = true;
  }
  end();
  return out;
}

const base = (w) => String(w).split(/[\\/]/).pop().toLowerCase();
export const isSfWord = (w) => /^(sf|sfdx)(\.cmd|\.exe|\.ps1|\.bat)?$/.test(base(w)) || /^@salesforce\/cli(@.*)?$/i.test(w);
const SF_TEXT = /(^|[^a-z0-9_.-])(sf|sfdx)\s+[a-z]|@salesforce\/cli|jsforce|simple[_-]salesforce|salesforce\.com|\.force\.com|salesforce-setup\.com|\/services\/(data|soap|async|apexrest)/i;
/** True when a word names or contains a way to reach Salesforce. */
export const mentionsSalesforce = (w) => isSfWord(w) || isSfWord(String(w).split("=").pop()) || SF_TEXT.test(String(w));

const KEYWORDS = new Set(["!", "if", "then", "else", "elif", "do", "while", "until", "time", "command", "exec", "builtin", "nohup", "sudo"]);

/**
 * Reads one simple command. Returns { sf: args[] | null, first, list, assigns, expandsFirst }.
 * sf is the argument list when the command directly runs the Salesforce CLI, after wrappers such as
 * env, timeout, nice, npx and leading VAR=value words.
 */
export function readCommand(cmd) {
  const w = words(cmd);
  const list = w.map((x) => x.text);
  const assigns = [];
  let i = 0;
  for (let guardLoop = 0; guardLoop < 50 && i < list.length; guardLoop++) {
    const t = list[i];
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { assigns.push(t); i++; continue; }
    if (KEYWORDS.has(t)) { i++; continue; }
    if (t === "env") { i++; while (i < list.length && (list[i] === "-i" || list[i] === "--" || list[i] === "-" || /^[A-Za-z_][A-Za-z0-9_]*=/.test(list[i]) || list[i] === "-u")) { if (/=/.test(list[i])) assigns.push(list[i]); i += list[i] === "-u" ? 2 : 1; } continue; }
    if (t === "timeout" || t === "gtimeout") { i++; while (i < list.length && list[i].startsWith("-")) i += /^(-s|--signal|-k|--kill-after)$/.test(list[i]) ? 2 : 1; i++; continue; }
    if (t === "nice" || t === "ionice" || t === "stdbuf") { i++; while (i < list.length && list[i].startsWith("-")) i += /^-n$/.test(list[i]) ? 2 : 1; continue; }
    if (t === "npx" || t === "pnpx" || t === "bunx") { i++; while (i < list.length && list[i].startsWith("-")) i += /^(-p|--package|-c|--call)$/.test(list[i]) ? 2 : 1; continue; }
    break;
  }
  const first = list[i] ?? null;
  const sf = first !== null && isSfWord(first) ? list.slice(i + 1) : null;
  const restWords = w.slice(i + 1);
  return {
    sf, first, list, rest: list.slice(i + 1), assigns, raw: cmd,
    // The program name is not written plainly: it comes from a variable, a wildcard, $'...' or command output.
    expandsFirst: !!w[i] && !/^\[{1,2}$/.test(list[i]) && (w[i].expands || w[i].glob || list[i].includes("__SUBST__")),
    // An argument is filled in by the shell at run time, so the guard cannot see its value.
    expandsArgs: restWords.some((x) => x.expands || x.text.includes("__SUBST__")),
  };
}

// ---------------------------------------------------------------- Salesforce CLI classification

const MULTI = new Set(["-m", "--metadata", "-t", "--tests", "-d", "--source-dir", "-x", "--manifest", "-p", "--sourcepath"]);

/** Flags of an sf call: Map name -> values[]. Handles --x=v, --x v, and several values after --metadata, --tests, --source-dir. */
export function readFlags(args) {
  const flags = new Map();
  const add = (k, v) => { if (!flags.has(k)) flags.set(k, []); if (v !== undefined) flags.get(k).push(v); };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (!a.startsWith("-") || a === "-") continue;
    const eq = a.indexOf("=");
    if (a.startsWith("--") && eq > 0) { add(a.slice(0, eq), a.slice(eq + 1).replace(/^["']|["']$/g, "")); continue; }
    add(a);
    if (MULTI.has(a)) { while (i + 1 < args.length && !args[i + 1].startsWith("-")) flags.get(a).push(args[++i]); }
    else if (i + 1 < args.length && !args[i + 1].startsWith("-")) flags.get(a).push(args[++i]);
  }
  return flags;
}
const vals = (flags, names) => names.flatMap((n) => flags.get(n) ?? []);
const present = (flags, names) => names.some((n) => flags.has(n));
const ORG_FLAGS = ["-o", "--target-org", "-u", "--targetusername", "--target-env", "-e"];

// Commands known to change nothing in an org. Anything else is a change.
const READS = [
  ["org", "list"], ["org", "display"], ["sobject"], ["schema"], ["data", "query"], ["data", "search"],
  ["apex", "run", "test"], ["apex", "get"], ["apex", "list"], ["apex", "tail"], ["apex", "generate"], ["logic", "get"], ["logic", "run", "test"],
  ["project", "retrieve"], ["project", "list"], ["project", "convert"], ["project", "generate"], ["project", "deploy", "report"], ["project", "deploy", "cancel"],
  ["lightning", "generate"], ["template", "generate"], ["visualforce", "generate"], ["analytics", "generate"], ["static-resource", "generate"],
  ["config", "get"], ["config", "list"], ["alias", "list"], ["limits"], ["doctor"], ["version"], ["help"], ["which"], ["commands"], ["search"], ["info"], ["whatsnew"],
  ["plugins"], ["package", "installed", "list"], ["package", "list"], ["package", "version", "list"], ["code-analyzer"], ["scanner"], ["agent", "validate"], ["agent", "generate"],
  ["force", "source", "retrieve"], ["force", "source", "status"], ["force", "data", "soql", "query"], ["force", "apex", "test", "run"], ["force", "org", "list"], ["force", "org", "display"],
];
// Never for agents, in any org: these expose credentials, change which org an alias points to, or run outside code.
const BLOCKED = [
  [["org", "delete"], "deleting an org"], [["org", "login"], "logging in to an org (a person does that)"], [["org", "logout"], "logging out of an org"],
  [["org", "open"], "opening a logged-in browser session"], [["org", "generate"], "generating passwords"], [["org", "refresh"], "refreshing a sandbox"],
  [["org", "create"], "creating orgs, sandboxes or users"], [["org", "resume"], "resuming org creation"], [["alias", "set"], "changing which org an alias points to"],
  [["alias", "unset"], "changing aliases"], [["config", "set"], "changing the default org or CLI settings"], [["config", "unset"], "changing CLI settings"],
  [["plugins", "install"], "installing CLI plugins"], [["plugins", "link"], "linking CLI plugins"], [["plugins", "uninstall"], "removing CLI plugins"], [["plugins", "update"], "updating CLI plugins"],
  [["update"], "updating the CLI"], [["force", "auth"], "logging in to an org"], [["auth"], "logging in to an org"], [["force", "org", "delete"], "deleting an org"], [["force", "org", "open"], "opening a logged-in browser session"],
  [["force", "user", "password"], "generating passwords"], [["force", "config", "set"], "changing the default org"], [["force", "alias", "set"], "changing which org an alias points to"],
];
const startsWith = (pos, pat) => pat.every((p, i) => pos[i] === p);

// The Salesforce CLI accepts its command words in any order (sf org delete, sf delete org). Every
// command this file tells apart is listed here, so a reordered command is read as the same command.
const KNOWN = [
  ...READS, ...BLOCKED.map(([p]) => p),
  ["project", "deploy", "start"], ["project", "deploy", "quick"], ["project", "deploy", "resume"], ["project", "deploy", "validate"], ["project", "deploy", "preview"], ["project", "deploy", "pipeline"],
  ["project", "delete", "source"], ["project", "delete", "tracking"], ["project", "reset", "tracking"], ["deploy", "metadata"],
  ["data", "export", "bulk"], ["data", "export", "tree"], ["data", "export", "resume"], ["data", "query", "resume"], ["data", "get", "record"],
  ["data", "create", "record"], ["data", "update", "record"], ["data", "delete", "record"], ["data", "delete", "bulk"], ["data", "update", "bulk"], ["data", "import", "bulk"], ["data", "import", "tree"], ["data", "upsert", "bulk"], ["data", "create", "file"],
  ["api", "request", "rest"], ["api", "request", "graphql"], ["apex", "run"], ["org", "assign", "permset"], ["org", "assign", "permsetlicense"],
  ["org", "display", "user"], ["org", "delete", "sandbox"], ["org", "delete", "scratch"], ["org", "generate", "password"], ["org", "create", "user"], ["org", "create", "sandbox"], ["org", "create", "scratch"],
  ["org", "login", "web"], ["org", "login", "jwt"], ["org", "login", "access-token"], ["org", "login", "sfdx-url"], ["org", "login", "device"], ["org", "refresh", "sandbox"],
  ["package", "install"], ["package", "uninstall"],
];
function canonical(pos) {
  for (let k = Math.min(4, pos.length); k >= 1; k--) {
    const head = new Set(pos.slice(0, k));
    if (head.size !== k) continue;
    const hit = KNOWN.find((p) => p.length === k && p.every((w) => head.has(w)));
    if (hit) return [...hit, ...pos.slice(k)];
  }
  return pos;
}

/**
 * What a Salesforce CLI call does.
 * kind: read | metadata-validate | metadata-write | data-write | data-export | blocked
 */
export function classify(args) {
  const flags = readFlags(args);
  const a = args.map((x) => String(x).toLowerCase());
  let pos = [], start = 0;
  while (start < a.length && a[start].startsWith("-")) start++; // sf --json project deploy ...
  for (let i = start; i < a.length; i++) { if (a[i].startsWith("-")) break; pos.push(a[i]); }
  if (pos[0]?.includes(":")) pos = [...pos[0].split(":"), ...pos.slice(1)]; // legacy force:source:deploy
  const legacy = pos[0] === "force";
  pos = canonical(pos);
  const orgs = vals(flags, ORG_FLAGS).map((x) => x.toLowerCase());
  const out = { org: orgs[0] ?? null, orgCount: orgs.length, args, flags, pos, text: args.join(" ") };
  // -c means "check only" on the legacy force: commands and "ignore conflicts" on the current ones.
  const dry = present(flags, ["--dry-run"]) || (legacy && present(flags, ["--checkonly", "-c"]));

  if (!pos.length) {
    const only = a.every((x) => ["--version", "-v", "--help", "-h", "--json"].includes(x));
    return only ? { ...out, kind: "read" } : { ...out, kind: "data-write", unknown: true };
  }
  if (pos[0] === "org" && pos[1] === "display" && present(flags, ["--verbose"])) return { ...out, kind: "blocked", why: "printing an org's access token" };
  for (const [pat, why] of BLOCKED) if (startsWith(pos, pat)) return { ...out, kind: "blocked", why };
  if (pos[0] === "plugins" && pos.length > 1 && pos[1] !== "inspect" && pos[1] !== "discover") return { ...out, kind: "blocked", why: "changing CLI plugins" };

  // Metadata
  if ((pos[0] === "project" && pos[1] === "deploy") || (pos[0] === "deploy" && pos[1] === "metadata")) {
    const sub = pos[0] === "project" ? pos[2] : pos[2];
    if (sub === "report" || sub === "cancel") return { ...out, kind: "read" };
    if (sub === "validate" || sub === "preview" || (dry && sub !== "quick" && sub !== "resume")) return { ...out, kind: "metadata-validate" };
    const byJob = sub === "quick" || sub === "resume";
    return { ...out, kind: "metadata-write", byJob, verb: pos.slice(0, 3).join(" "), job: byJob ? (vals(flags, ["--job-id", "-i"])[0] ?? null) : null, mostRecent: present(flags, ["--use-most-recent", "-r"]) };
  }
  if (pos[0] === "project" && (pos[1] === "delete" || pos[1] === "reset")) return { ...out, kind: "metadata-write", removes: true, verb: pos.slice(0, 3).join(" ") };
  if (pos[0] === "force" && (pos[1] === "source" || pos[1] === "mdapi") && ["deploy", "push", "delete"].includes(pos[2])) return dry ? { ...out, kind: "metadata-validate" } : { ...out, kind: "metadata-write" };
  if (pos[0] === "package" && !READS.some((r) => startsWith(pos, r))) return { ...out, kind: "metadata-write", byJob: true, packageOp: true, verb: pos.slice(0, 2).join(" "), job: vals(flags, ["--package", "-p", "--request-id", "-i"])[0] ?? null };

  // Data and reads
  if (pos[0] === "api" && pos[1] === "request") {
    const method = (vals(flags, ["-X", "--method"])[0] || "GET").toUpperCase();
    if (pos[2] !== "rest" || method !== "GET" || present(flags, ["--file", "-f", "--body", "-b"])) return { ...out, kind: "data-write" };
    // A GET of one whole record returns every field.
    return { ...out, kind: "read", allFields: /\/sobjects\/[^/?\s]+\/[a-z0-9]{15,18}([/?\s]|$)/i.test(out.text) };
  }
  if (pos[0] === "data" && pos[1] === "export") return { ...out, kind: "data-export" };
  if (pos[0] === "data" && pos[1] === "query" && pos[2] !== "resume") {
    const fmt = (vals(flags, ["-r", "--result-format"])[0] || "").toLowerCase();
    if (present(flags, ["--bulk", "-b", "--output-file", "--all-rows"]) || fmt === "csv") return { ...out, kind: "data-export" };
    return { ...out, kind: "read" };
  }
  if (pos[0] === "data" && pos[1] === "get") return { ...out, kind: "read", allFields: true };
  if (READS.some((r) => startsWith(pos, r))) return { ...out, kind: "read" };
  if (pos[0] === "org" && pos[1] === "assign") return { ...out, kind: "data-write", restricted: "access changes (permission sets and licenses)" };
  if (pos[0] === "force" && pos[1] === "user") return { ...out, kind: "data-write", restricted: "user and access changes" };
  // Everything else changes something, or is unknown. Unknown is treated as a data change (class 3).
  return { ...out, kind: "data-write", unknown: !(["data", "apex", "agent", "flow", "community", "cmdt"].includes(pos[0])) };
}

// ---------------------------------------------------------------- restricted metadata

const CHILDREN = { sharingrules: ["sharingcriteriarule", "sharingownerrule", "sharingguestrule", "sharingterritoryrule"], permissionset: ["mutingpermissionset"], settings: [] };
function expandRestricted(types) { return [...new Set(types.flatMap((t) => [t, ...(CHILDREN[t] || [])]))]; }
const FOLDER_OF = { profile: "profiles", permissionset: "permissionsets", permissionsetgroup: "permissionsetgroups", mutingpermissionset: "mutingpermissionsets", sharingrules: "sharingrules", role: "roles", connectedapp: "connectedapps", externalclientapplication: "externalclientapps", samlssoconfig: "samlssoconfigs", authprovider: "authproviders", namedcredential: "namedcredentials", externalcredential: "externalcredentials", remotesitesetting: "remotesitesettings", settings: "settings", group: "groups", queue: "queues", customsite: "sites", network: "networks" };

const decodeXml = (s) => s.replace(/<!--[\s\S]*?-->/g, "").replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d))).replace(/&amp;/g, "&");

/** Types named by a package.xml style manifest, lower case. null when it cannot be read. */
export function manifestTypes(dir, file) {
  try {
    const p = resolve(dir, file);
    if (statSync(p).size > 2_000_000) return null;
    const xml = decodeXml(readFileSync(p, "utf8")).toLowerCase();
    return [...xml.matchAll(/<name[^>]*>\s*(?:<!\[cdata\[)?\s*([^<\]\s]+)/g)].map((m) => m[1]);
  } catch { return null; }
}

/** Restricted metadata this deploy touches, as far as the command shows. Unreadable manifests count as restricted. */
export function restrictedTouched(cfg, dir, flags) {
  const hit = new Set();
  const types = cfg.restrictedMetadata;
  for (const v of vals(flags, ["-m", "--metadata"])) { const t = v.toLowerCase().split(":")[0]; if (types.includes(t)) hit.add(t); if (t === "*" || t === "") hit.add("wildcard"); }
  for (const v of vals(flags, ["-x", "--manifest", "--pre-destructive-changes", "--post-destructive-changes"])) {
    const found = manifestTypes(dir, v);
    if (!found) { hit.add(`unreadable manifest ${v}`); continue; }
    for (const t of found) if (types.includes(t)) hit.add(t);
  }
  for (const v of vals(flags, ["-d", "--source-dir", "--metadata-dir", "-p", "--sourcepath"])) {
    const low = "/" + v.toLowerCase().replaceAll("\\", "/");
    for (const t of types) { const f = FOLDER_OF[t]; if (f && low.includes(`/${f}`)) hit.add(t); }
  }
  return [...hit];
}

// ---------------------------------------------------------------- approvals

export function gitEmail(dir = projectDir()) {
  try { return execFileSync("git", ["config", "user.email"], { cwd: dir, stdio: ["ignore", "pipe", "ignore"] }).toString().trim().toLowerCase(); }
  catch { return ""; }
}

const inside = (parent, child) => { const r = relative(parent, child); return !!r && !r.startsWith("..") && !isAbsolute(r); };

/** { ok, sha } for a QA verdict: it must sit in ai/qa-verdicts, say PASS exactly once and never say FAIL. */
export function readVerdict(dir, relPath) {
  try {
    if (typeof relPath !== "string" || !relPath) return { ok: false };
    const p = resolve(dir, relPath);
    if (!inside(resolve(dir, "ai", "qa-verdicts"), p) || !statSync(p).isFile()) return { ok: false };
    const text = readFileSync(p, "utf8");
    const lines = [...text.matchAll(/^[ \t]*verdict:[ \t]*(\w+)[ \t]*$/gim)].map((m) => m[1].toLowerCase());
    return { ok: lines.length === 1 && lines[0] === "pass", sha: sha256(text) };
  } catch { return { ok: false }; }
}

export function readApprovals(dir = projectDir()) {
  const folder = join(dir, "ai", "approvals");
  try {
    return readdirSync(folder).filter((f) => f.endsWith(".json")).map((f) => {
      try { const j = JSON.parse(readFileSync(join(folder, f), "utf8")); return j && typeof j === "object" ? { file: `ai/approvals/${f}`, name: f, ...j } : null; } catch { return null; }
    }).filter(Boolean);
  } catch { return []; }
}

const usesFile = (dir, name) => join(dir, "ai", "approvals", name.replace(/\.json$/, "") + ".uses");
export function usesOf(dir, name) { try { return readFileSync(usesFile(dir, name), "utf8").split("\n").filter(Boolean).length; } catch { return 0; } }
export function recordUse(dir, name, what) { try { appendFileSync(usesFile(dir, name), `${new Date().toISOString()} ${what}\n`); } catch { /* counted on the next read */ } }

/**
 * A live approval that covers exactly this production change, or the reasons there is none.
 * want: { org, minClass, components?: string[], manifest?: {path, sha}, byJob?: boolean, command?: string }
 */
export function findApproval(cfg, dir, want, nowMs = Date.now()) {
  const maxAge = cfg.approvalMaxAgeHours * 3600e3;
  const reasons = [];
  for (const a of readApprovals(dir)) {
    if (String(a.org || "").toLowerCase() !== want.org) continue;
    const who = String(a.approvedBy || "").toLowerCase();
    const age = nowMs - Date.parse(a.approvedAt || "");
    const cls = Number(a.class);
    const no = (why) => reasons.push(`${a.file}: ${why}`);
    if (a.status !== "approved") { no("status is not approved"); continue; }
    if (!cfg.approvers.includes(who)) { no(`${who || "nobody"} is not a listed approver`); continue; }
    if (!(age >= 0 && age <= maxAge)) { no(`older than ${cfg.approvalMaxAgeHours} hours`); continue; }
    if (![2, 3].includes(cls) || cls !== want.minClass) { no(`approved as class ${a.class}, this is class ${want.minClass}`); continue; }
    const v = readVerdict(dir, a.qaVerdict);
    if (!v.ok) { no(`QA verdict ${a.qaVerdict || "(none)"} is missing or not a single PASS`); continue; }
    if (!a.verdictSha256 || a.verdictSha256 !== v.sha) { no("the QA verdict changed after it was approved"); continue; }
    if (usesOf(dir, a.name) >= cfg.approvalMaxUses) { no(`already used ${cfg.approvalMaxUses} times`); continue; }
    if (want.minClass === 2 && want.byJob) {
      // A quick deploy, a resumed deploy or a package operation: the approval names the exact job or package and the command.
      if (a.byJob !== true || !a.job || a.job !== want.job || a.verb !== want.verb) { no(`it does not cover "${want.verb}" for ${want.job || "this job"}`); continue; }
    } else if (want.minClass === 2) {
      if (a.byJob === true) { no("it covers a job, not this deploy"); continue; }
      if (!!want.removes !== (a.removes === true)) { no(want.removes ? "it does not cover removing components" : "it covers a removal, not this deploy"); continue; }
      const okList = (Array.isArray(a.components) ? a.components : []).map((c) => String(c).toLowerCase());
      if (want.manifest) { if (!a.manifest || normalizePath(a.manifest.path) !== want.manifest.path || a.manifest.sha256 !== want.manifest.sha) { no("it does not cover this manifest, or the manifest changed after approval"); continue; } }
      else { const extra = (want.components || []).filter((c) => !okList.includes(c.toLowerCase())); if (!want.components?.length || extra.length) { no(`it does not cover ${extra.join(", ") || "these components"}`); continue; } }
      // Destructive manifests ride along only when the approval names each one.
      const wantD = (want.destructive || []).map((d) => `${d.path}#${d.sha}`).sort().join("|");
      const haveD = (Array.isArray(a.destructive) ? a.destructive : []).map((d) => `${normalizePath(d.path)}#${d.sha256}`).sort().join("|");
      if (wantD !== haveD) { no("it does not cover these destructive changes"); continue; }
    }
    if (want.minClass === 3) {
      if (!(Number(a.recordCount) >= 0) || !String(a.rollbackPlan || "").trim()) { no("class 3 needs recordCount and rollbackPlan"); continue; }
      if (!a.commandSha256 || a.commandSha256 !== sha256(want.command)) { no("it approves a different command than this one"); continue; }
    }
    return { approval: a };
  }
  return { approval: null, reasons };
}

// ---------------------------------------------------------------- protected files

/** Which protected area a project path is in: "controls" (.claude, approvals, audit), "verdicts", or null. */
export function protectedArea(dir, filePath) {
  if (!filePath) return null;
  // Git Bash on Windows writes C:\proj as /c/proj. Turn that back into a drive path.
  let given = String(filePath);
  if (process.platform === "win32") given = given.replace(/^\/([a-zA-Z])\//, "$1:/");
  // Follow symbolic links on the part of the path that exists, so a link into a protected folder is seen for what it is.
  const real = (target) => {
    let head = target; const tail = [];
    for (let n = 0; n < 64; n++) {
      // On Windows the native call also expands 8.3 short names (APPROV~1 is approvals).
      try { return join((process.platform === "win32" ? realpathSync.native : realpathSync)(head), ...tail); } catch { const up = dirname(head); if (up === head) return target; tail.unshift(head.slice(up.length).replace(/^[\\/]/, "")); head = up; }
    }
    return target;
  };
  const p = real(resolve(dir, given));
  const raw = relative(real(resolve(dir)), p).split(sep).join("/").toLowerCase();
  if (raw.startsWith("..")) return null;
  // Windows ignores dots and spaces at the end of a folder or file name (".claude." is ".claude"), and reads
  // "name::$DATA" and "name:stream" as the same file. Compare the name Windows would open.
  const rel = raw.split("/").map((s) => (s === "." || s === ".." ? s : s.replace(/:.*$/, "").replace(/[. ]+$/, ""))).join("/");
  // A short name that could not be expanded (the folder is not there yet) cannot be read. Block it inside the project.
  if (process.platform === "win32" && /~\d/.test(rel)) return "controls";
  if (rel === ".git/config" || rel === ".git/hooks" || rel.startsWith(".git/hooks/")) return "controls";
  if (rel === "ai" || rel === ".claude" || rel.startsWith(".claude/") || rel === "ai/approvals" || rel.startsWith("ai/approvals/") || rel === "ai/audit" || rel.startsWith("ai/audit/")) return "controls";
  if (rel === "ai/qa-verdicts" || rel.startsWith("ai/qa-verdicts/")) return "verdicts";
  return null;
}

// ---------------------------------------------------------------- audit

export function redact(s) {
  return String(s ?? "")
    .replace(/00D[A-Za-z0-9]{12,15}![A-Za-z0-9._]+/g, "[token removed]")
    .replace(/force:\/\/[^\s"']+/g, "[auth url removed]")
    .replace(/eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, "[token removed]")
    .replace(/((?:authorization|x-sfdc-session)\s*:\s*)(?:[A-Za-z]+\s+)?[^\s"']+/gi, "$1[removed]")
    .replace(/(\bsid=)[^\s"'&;]+/gi, "$1[removed]")
    .replace(/(\s-u\s+[^\s:"']+:)[^\s"']+/g, "$1[removed]")
    .replace(/((?:--?[a-z-]*(?:password|secret|token|api-?key|client-secret|jwt-key|sfdx-url)[a-z-]*)(?:\s+|=))("[^"]*"|'[^']*'|\S+)/gi, "$1[removed]")
    .replace(/(["']?[A-Za-z0-9_]*(?:password|passwd|pwd|secret|token|api_?key)[A-Za-z0-9_]*["']?\s*[=:]\s*)("[^"]*"|'[^']*'|[^\s,;}]+)/gi, "$1[removed]")
    .slice(0, 2000);
}

export function audit(entry, dir = projectDir()) {
  try {
    const folder = join(dir, "ai", "audit");
    mkdirSync(folder, { recursive: true });
    const now = new Date();
    appendFileSync(join(folder, `${now.toISOString().slice(0, 7)}.jsonl`), JSON.stringify({ at: now.toISOString(), user: gitEmail(dir) || process.env.USER || process.env.USERNAME || "unknown", ...entry }) + "\n");
  } catch { /* an audit failure never blocks work; the quarterly review checks the log exists */ }
}
