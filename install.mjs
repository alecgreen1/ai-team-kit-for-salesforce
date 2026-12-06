#!/usr/bin/env node
// AI Team Kit installer. Copies template/ into a Salesforce project without overwriting your files.
// Works on macOS, Linux and Windows. No dependencies.
//
//   node install.mjs <path-to-your-salesforce-project>            copy the kit in
//   node install.mjs <path> --dry-run                             show what would happen
//   node install.mjs <path> --force                               overwrite files that differ
//
// A file that already exists and differs is never overwritten unless you pass --force. It is written
// next to yours with ".kit" in the name (CLAUDE.kit.md, settings.kit.json) so you can merge by hand.
import { existsSync, mkdirSync, readFileSync, writeFileSync, readdirSync, statSync } from "node:fs";
import { join, dirname, relative, resolve, parse, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";

const here = dirname(fileURLToPath(import.meta.url));
const template = join(here, "template");
const args = process.argv.slice(2);
const dry = args.includes("--dry-run"), force = args.includes("--force");
const targetArg = args.find((a) => !a.startsWith("--"));
if (!targetArg) { console.error("Usage: node install.mjs <path-to-your-salesforce-project> [--dry-run] [--force]"); process.exit(1); }
const target = resolve(targetArg);
if (!existsSync(target) || !statSync(target).isDirectory()) { console.error(`Not a folder: ${target}`); process.exit(1); }
if (resolve(target) === resolve(here) || resolve(target).startsWith(resolve(template) + sep)) { console.error("Point the installer at your Salesforce project, not at the kit itself."); process.exit(1); }

const warnings = [];
if (!existsSync(join(target, "sfdx-project.json"))) warnings.push("No sfdx-project.json here. The kit expects a Salesforce DX project.");
if (!existsSync(join(target, ".git"))) warnings.push("This folder is not a git repository. The audit trail and approvals rely on git.");
const major = Number(process.versions.node.split(".")[0]);
if (major < 22) warnings.push(`Node ${process.versions.node} found. The kit needs Node 22 or later.`);

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)]));
}
const kitName = (file) => { const p = parse(file); return join(p.dir, `${p.name}.kit${p.ext}`); };

const added = [], same = [], conflicts = [], replaced = [];
for (const src of walk(template)) {
  const rel = relative(template, src);
  const dest = join(target, rel);
  const body = readFileSync(src);
  if (!existsSync(dest)) { added.push(rel); if (!dry) { mkdirSync(dirname(dest), { recursive: true }); writeFileSync(dest, body); } continue; }
  if (readFileSync(dest).equals(body)) { same.push(rel); continue; }
  if (force) { replaced.push(rel); if (!dry) writeFileSync(dest, body); continue; }
  const side = kitName(dest);
  conflicts.push([rel, relative(target, side)]);
  if (!dry) writeFileSync(side, body);
}

const show = (p) => p.split(sep).join("/");
console.log(`\nAI Team Kit ${dry ? "(dry run, nothing written) " : ""}-> ${target}\n`);
console.log(`  ${added.length} files added${same.length ? `, ${same.length} already up to date` : ""}${replaced.length ? `, ${replaced.length} replaced` : ""}`);
if (conflicts.length) {
  console.log(`\n  ${conflicts.length} of your files were left alone. The kit's version is next to each one. Merge them by hand:`);
  for (const [mine, kit] of conflicts) console.log(`    ${show(mine)}   (kit version: ${show(kit)})`);
  if (conflicts.some(([m]) => show(m) === ".claude/settings.json")) console.log("\n  IMPORTANT: until you merge the hooks and sandbox sections from settings.kit.json into .claude/settings.json, the guard is NOT active.");
}
for (const w of warnings) console.log(`\n  Warning: ${w}`);
if (process.platform === "win32") console.log("\n  Windows: the operating-system sandbox is not available on native Windows. The guard still runs. Use WSL2 if you want the sandbox as well.");

if (!dry) {
  const selfTest = join(target, ".claude", "hooks", "self-test.mjs");
  if (existsSync(selfTest)) {
    const r = spawnSync(process.execPath, [selfTest], { encoding: "utf8" });
    const last = (r.stdout || "").trim().split("\n").pop() || "(no output)";
    console.log(`\n  Self-test: ${last}${r.status === 0 ? "" : "   <-- fix this before using the kit"}`);
  }
}
console.log(`\nNext:\n  1. Edit .claude/ai-governance.json: your production and sandbox org aliases, and who may approve.\n  2. Fill in the bracketed parts of CLAUDE.md and governance/data-handling.md.\n  3. Read GOVERNANCE.md with your team lead and security owner.\n  4. Commit on a branch and open a pull request.\n`);
