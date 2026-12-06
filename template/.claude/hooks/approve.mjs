#!/usr/bin/env node
// AI Team Kit approval. A PERSON runs this in their own terminal to approve one production change.
// It refuses to run inside an AI session or without a real terminal, and it asks you to type the
// change id to confirm. The approval covers exactly what you name, for a limited time and number of uses.
//
// Class 2, production metadata (name the exact components, or one manifest):
//   node .claude/hooks/approve.mjs --change CHG-142 --org prod --class 2 --requested-by sam@example.org \
//        --summary "Add Re-entry status field and flow" --components "CustomField:Contact.Re_Entry__c,Flow:Re_Entry"
//   ... or --manifest manifest/CHG-142.xml
//   add --destructive path.xml for each destructive manifest that rides along
//   add --removes when the release agent will run "sf project delete source"
//   for a quick deploy, a resumed deploy or a package operation, name the job instead of components:
//        --by-job 0Af000000000001 --verb "project deploy quick"
//
// Class 3, production data (name the exact command the release agent will run):
//   node .claude/hooks/approve.mjs --change CHG-150 --org prod --class 3 --requested-by sam@example.org \
//        --summary "Fix 240 bad phone numbers" --records 240 --rollback "Reload ai/change-log/CHG-150-before.csv" \
//        --command 'sf data update bulk --sobject Contact --file fix.csv --target-org prod'
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { createInterface } from "node:readline/promises";
import { loadConfig, gitEmail, readVerdict, sha256, normalizeCommand, normalizePath, manifestTypes } from "./lib.mjs";

const arg = (n) => { const i = process.argv.indexOf(`--${n}`); return i > 0 ? process.argv[i + 1] : null; };
const fail = (m) => { console.error(`Not approved: ${m}`); process.exit(1); };

if (process.env.CLAUDECODE || process.env.CLAUDE_CODE_ENTRYPOINT || process.env.CLAUDE_PROJECT_DIR) fail("approvals are given by a person in their own terminal, not from inside an AI session.");
if (!process.stdin.isTTY || !process.stdout.isTTY) fail("run this in an interactive terminal.");

const dir = process.cwd();
const cfg = loadConfig(dir);
if (!cfg.ok) fail(cfg.error + " (run this from the project root)");
const me = gitEmail(dir);
const change = arg("change"), org = (arg("org") || "").toLowerCase(), cls = Number(arg("class")), summary = arg("summary"), requestedBy = (arg("requested-by") || "").toLowerCase();

if (!change || !/^[A-Za-z0-9._-]+$/.test(change)) fail("--change is required (letters, numbers, dot, dash, underscore).");
if (!cfg.productionOrgs.includes(org)) fail(`--org must be one of the production orgs: ${cfg.productionOrgs.join(", ") || "(none listed)"}.`);
if (![2, 3].includes(cls)) fail("--class must be 2 (production metadata) or 3 (production data). Class 4 changes are done by a person, not approved for an agent.");
if (!summary) fail("--summary is required: one sentence a manager would understand.");
if (!requestedBy) fail("--requested-by is required (the email of the person who asked for the change).");
if (!me) fail("git user.email is not set, so the approval cannot name you.");
if (!cfg.approvers.includes(me)) fail(`${me} is not in the approvers list in .claude/ai-governance.json.`);
if (cfg.approvers.length > 1 && requestedBy === me) fail("you requested this change, so someone else on the approvers list must approve it.");

const verdictPath = `ai/qa-verdicts/${change}.md`;
const verdict = readVerdict(dir, verdictPath);
if (!verdict.ok) fail(`${verdictPath} is missing, or does not contain exactly one line "Verdict: PASS".`);

const rec = { changeId: change, summary, class: cls, org, requestedBy, approvedBy: me, approvedAt: new Date().toISOString(), status: "approved", qaVerdict: verdictPath, verdictSha256: verdict.sha };
if (cls === 2) {
  const comps = (arg("components") || "").split(",").map((s) => s.trim()).filter(Boolean);
  const manifest = arg("manifest"), job = arg("by-job");
  const fingerprint = (file) => {
    let body; try { body = readFileSync(join(dir, file), "utf8"); } catch { fail(`cannot read ${file}.`); }
    const types = manifestTypes(dir, file);
    if (!types) fail(`cannot read the types in ${file}.`);
    const bad = types.filter((t) => cfg.restrictedMetadata.includes(t));
    if (bad.length) fail(`${file} includes restricted metadata (${bad.join(", ")}). That is class 4.`);
    return { path: normalizePath(file), sha256: sha256(body) };
  };
  if (job) {
    const verb = (arg("verb") || "").toLowerCase().trim();
    if (job.startsWith("--") || !verb) fail("--by-job needs the job or package id, and --verb with the command it covers, for example --verb \"project deploy quick\".");
    rec.byJob = true; rec.job = job; rec.verb = verb;
  } else if (manifest) {
    rec.manifest = fingerprint(manifest);
  } else if (comps.length) {
    const bad = comps.filter((c) => cfg.restrictedMetadata.includes(c.toLowerCase().split(":")[0]));
    if (bad.length) fail(`${bad.join(", ")} is restricted metadata. That is class 4.`);
    rec.components = comps;
  } else fail("class 2 needs --components \"Type:Name,Type:Name\", or --manifest path, or --by-job id with --verb.");
  if (process.argv.includes("--removes")) rec.removes = true;
  const destructive = process.argv.flatMap((a, i) => (a === "--destructive" ? [process.argv[i + 1]] : [])).filter(Boolean);
  if (destructive.length) rec.destructive = destructive.map(fingerprint);
} else {
  const n = Number(arg("records")), rb = arg("rollback"), command = arg("command");
  if (arg("records") === null || !(n >= 0)) fail("class 3 needs --records (how many records change).");
  if (!rb) fail("class 3 needs --rollback (how the change is undone).");
  if (!command) fail("class 3 needs --command (the exact command the release agent will run).");
  rec.recordCount = n; rec.rollbackPlan = rb; rec.command = normalizeCommand(command); rec.commandSha256 = sha256(normalizeCommand(command));
}

console.log(`\nYou (${me}) are about to approve a production change:\n`);
console.log(`  Change:    ${change}  (class ${cls}, ${org})`);
console.log(`  Summary:   ${summary}`);
console.log(`  Requested: ${requestedBy}`);
if (rec.components) console.log(`  Ships:     ${rec.components.join(", ")}`);
if (rec.manifest) console.log(`  Manifest:  ${rec.manifest.path}`);
if (rec.byJob) console.log(`  Covers:    "sf ${rec.verb}" for ${rec.job}`);
if (rec.removes) console.log("  Removes:   components will be deleted from production");
if (rec.destructive) console.log(`  Destroys:  ${rec.destructive.map((d) => d.path).join(", ")}`);
if (rec.command) console.log(`  Command:   ${rec.command}\n  Records:   ${rec.recordCount}\n  Rollback:  ${rec.rollbackPlan}`);
console.log(`  QA:        ${verdictPath} says PASS`);
console.log(`  Valid:     ${cfg.approvalMaxAgeHours} hours, up to ${cfg.approvalMaxUses} uses\n`);
const rl = createInterface({ input: process.stdin, output: process.stdout });
const typed = (await rl.question(`Type the change id (${change}) to approve, or anything else to cancel: `)).trim();
rl.close();
if (typed !== change) fail("cancelled.");

const folder = join(dir, "ai", "approvals");
mkdirSync(folder, { recursive: true });
const file = join(folder, `${rec.approvedAt.slice(0, 10)}-${change}.json`);
if (existsSync(file)) fail(`${file} already exists.`);
writeFileSync(file, JSON.stringify(rec, null, 2) + "\n");
console.log(`\nApproved. Commit it: git add ai/approvals && git commit -m "Approve ${change}"`);
