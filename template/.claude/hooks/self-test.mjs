#!/usr/bin/env node
// AI Team Kit self-test. Proves the guard blocks and allows what GOVERNANCE.md says.
// Runs against a throwaway copy of the rules in a temp folder. It never touches an org.
//   node .claude/hooks/self-test.mjs            PASS or FAIL per rule
//   node .claude/hooks/self-test.mjs --verbose  also prints the reason for each block
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { sha256, normalizeCommand } from "./lib.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const guard = join(here, "guard-salesforce.mjs");
const auditHook = join(here, "audit-log.mjs");
const verbose = process.argv.includes("--verbose");
const dir = mkdtempSync(join(tmpdir(), "ai-kit-test-"));
for (const d of [".claude/hooks", "ai/approvals", "ai/qa-verdicts", "manifest", "scripts"]) mkdirSync(join(dir, d), { recursive: true });
writeFileSync(join(dir, ".claude", "ai-governance.json"), JSON.stringify({
  productionOrgs: ["prod"], sandboxOrgs: ["dev", "uat"], approvers: ["lead@example.org"], approvalMaxAgeHours: 24, approvalMaxUses: 3,
  roles: { recon: "readonly", qa: "readonly", "build-admin": "sandbox", "build-dev": "sandbox", release: "release", scribe: "none" },
  restrictedFields: ["ssn__c", "healthrecord__c"], restrictedMetadata: ["profile", "permissionset", "sharingrules", "connectedapp"],
}));
const PASS_TEXT = "# QA\nVerdict: PASS\n";
writeFileSync(join(dir, "ai", "qa-verdicts", "CHG-1.md"), PASS_TEXT);
writeFileSync(join(dir, "ai", "qa-verdicts", "CHG-2.md"), "# QA\nVerdict: FAIL\n");
writeFileSync(join(dir, "ai", "qa-verdicts", "CHG-3.md"), "# QA\nVerdict: FAIL\nVerdict: PASS\n");
const SAFE_XML = "<Package><types><members>MyFlow</members><name>Flow</name></types></Package>";
writeFileSync(join(dir, "manifest", "safe.xml"), SAFE_XML);
writeFileSync(join(dir, "manifest", "perms.xml"), "<Package><types><members>Admin</members><name>Profile</name></types></Package>");
writeFileSync(join(dir, "manifest", "sneaky.xml"), "<Package><types><members>Admin</members><name>Pro&#102;ile</name></types></Package>");
writeFileSync(join(dir, "scripts", "ship.sh"), "#!/bin/sh\nsf project deploy start --metadata Flow:My_Flow --target-org prod\n");
writeFileSync(join(dir, "scripts", "build.sh"), "#!/bin/sh\nnpm run lint\n");

const SHIP = "--metadata Flow:My_Flow";
const TESTS = "--test-level RunSpecifiedTests --tests MyTest";
const DEPLOY = `sf project deploy start ${SHIP} --target-org prod ${TESTS}`;
const DATA = 'sf data update record -s Account -i 001000000000001 -v "Name=X" -o prod';

const approval = (o) => writeFileSync(join(dir, "ai", "approvals", "a.json"), JSON.stringify({ status: "approved", org: "prod", approvedBy: "lead@example.org", approvedAt: new Date().toISOString(), qaVerdict: "ai/qa-verdicts/CHG-1.md", verdictSha256: sha256(PASS_TEXT), ...o }));
const clear = () => { rmSync(join(dir, "ai", "approvals"), { recursive: true, force: true }); mkdirSync(join(dir, "ai", "approvals"), { recursive: true }); };
const ok2 = (o = {}) => () => { clear(); approval({ class: 2, components: ["Flow:My_Flow"], ...o }); };
const ok3 = (o = {}) => () => { clear(); approval({ class: 3, recordCount: 1, rollbackPlan: "Set the name back", commandSha256: sha256(normalizeCommand(DATA)), ...o }); };
const okManifest = () => { clear(); approval({ class: 2, manifest: { path: "manifest/safe.xml", sha256: sha256(SAFE_XML) } }); };

// agent: which agent is asking (null = the main session). tool: Bash unless given.
let lastReason = "";
function run(c) {
  const payload = c.payload ?? { tool_name: c.tool || "Bash", session_id: "self-test", ...(c.agent ? { agent_type: c.agent } : {}), tool_input: c.input ?? { command: c.command } };
  const r = spawnSync(process.execPath, [guard], { input: typeof payload === "string" ? payload : JSON.stringify(payload), env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: "utf8", timeout: 20000 });
  let out = null;
  try { out = JSON.parse(r.stdout); } catch { /* no output means allowed, unless the exit code says blocked */ }
  lastReason = out?.hookSpecificOutput?.permissionDecisionReason || r.stderr || "";
  return out?.hookSpecificOutput?.permissionDecision === "deny" || r.status === 2 ? "deny" : "allow";
}

const cases = [];
const t = (name, want, command, agent, setup, more = {}) => cases.push({ name, want, command, agent, setup, ...more });
const REL = "release";

// ---- Reads and data rules
t("read query in production is allowed", "allow", 'sf data query -q "SELECT COUNT() FROM Contact" -o prod');
t("query naming a restricted field is blocked", "deny", 'sf data query -q "SELECT Id, SSN__c FROM Contact" -o dev');
t("restricted field written with --query= is blocked", "deny", 'sf data query --query="SELECT Id, SSN__c FROM Contact" -o dev');
t("FIELDS(ALL) is blocked when restricted fields exist", "deny", 'sf data query -q "SELECT FIELDS(ALL) FROM Contact LIMIT 5" -o dev');
t("bulk export from production is blocked, even for the release agent", "deny", 'sf data export bulk -q "SELECT Id FROM Contact" -o prod', REL, ok3());
t("query saved to a file from production is blocked as an export", "deny", 'sf data query -q "SELECT Id, Name FROM Contact" -o prod -r csv --output-file all.csv', REL, ok3());
t("running tests in production is allowed", "allow", "sf apex run test -n MyTest -o prod", null, clear);
t("retrieving metadata from production is allowed", "allow", "sf project retrieve start --metadata Flow:My_Flow -o prod");
t("listing orgs is allowed", "allow", "sf org list");
// ---- Sandboxes and unknown orgs
t("sandbox deploy is allowed", "allow", "sf project deploy start -d force-app -o dev");
t("sandbox deploy with a quoted org and a redirect is allowed", "allow", 'sf project deploy start -d force-app 2>&1 --target-org="dev"');
t("deploy with no target org is blocked", "deny", "sf project deploy start -d force-app");
t("deploy to an unlisted org is blocked", "deny", "sf project deploy start -d force-app -o mystery");
t("an org named twice is blocked", "deny", "sf project deploy start -d force-app -o dev -o prod");
// ---- The production gate (release agent)
t("production deploy with no approval is blocked", "deny", DEPLOY, REL, clear);
t("production validation (dry run) is allowed without approval", "allow", DEPLOY + " --dry-run", REL, clear);
t("production deploy with approval and QA PASS is allowed", "allow", DEPLOY, REL, ok2());
t("flags written with = are read the same way", "allow", "sf project deploy start --metadata=Flow:My_Flow --target-org=prod --test-level=RunSpecifiedTests --tests=MyTest", REL, ok2());
t("a component the approval does not name is blocked", "deny", `sf project deploy start --metadata Flow:My_Flow ApexClass:Extra -o prod ${TESTS}`, REL, ok2());
t("production deploy of a whole folder is blocked", "deny", `sf project deploy start -d force-app/main/default/flows -o prod ${TESTS}`, REL, ok2());
t("a folder deploy with a test named quick is blocked", "deny", "sf project deploy start -d force-app -o prod --test-level RunSpecifiedTests --tests quick", REL, ok2());
t("production deploy that runs every test in the org is blocked", "deny", `sf project deploy start ${SHIP} -o prod --test-level RunAllTestsInOrg`, REL, ok2());
t("production deploy with no test level is blocked", "deny", `sf project deploy start ${SHIP} -o prod`, REL, ok2());
t("--dry-run hidden in a comment does not make it a validation", "deny", `sf project deploy start ${SHIP} -o prod # --dry-run`, REL, clear);
t("quick deploy needs an approval that names the job", "deny", "sf project deploy quick --job-id 0Af000000000001 -o prod", REL, ok2());
t("quick deploy with an approval for that job is allowed", "allow", "sf project deploy quick --job-id 0Af000000000001 -o prod", REL, ok2({ byJob: true, job: "0Af000000000001", verb: "project deploy quick" }));
t("an approval for one job does not cover another", "deny", "sf project deploy quick --job-id 0Af000000000999 -o prod", REL, ok2({ byJob: true, job: "0Af000000000001", verb: "project deploy quick" }));
t("a job approval does not cover a package uninstall", "deny", "sf package uninstall --package 0Af000000000001 -o prod", REL, ok2({ byJob: true, job: "0Af000000000001", verb: "project deploy quick" }));
t("a ship approval does not cover deleting components", "deny", "sf project delete source --metadata Flow:My_Flow -o prod --no-prompt", REL, ok2());
t("destructive changes need their own approval", "deny", `${DEPLOY} --post-destructive-changes manifest/safe.xml`, REL, ok2());
t("-c on a current deploy command is not a dry run", "deny", `sf project deploy start ${SHIP} -o prod -c`, "recon");
t("command words in another order are read the same", "deny", "sf delete org sandbox -o dev --no-prompt");
t("a flag before the command words does not hide them", "deny", `sf --json project deploy start ${SHIP} -o prod ${TESTS}`, REL, clear);
t("an environment override on a Salesforce command is blocked", "deny", "HOME=/tmp/h sf project deploy start -d force-app -o dev");
t("a variable inside a Salesforce command is blocked", "deny", 'F=SSN__c; sf data query -q "SELECT Id, $F FROM Contact" -o dev');
t("a program name built by the shell is blocked", "deny", "$'\\x73f' project deploy start -d force-app -o prod", REL, ok2());
t("a program name with a wildcard is blocked", "deny", "/opt/homebrew/bin/s[f] project deploy start -d force-app -o prod", REL, ok2());
t("inline code that starts programs is blocked", "deny", "node -e \"require('child_process').execSync('s'+'f org list')\"");
t("plain inline code is allowed", "allow", "node -e \"console.log(1+1)\"");
t("editing the Salesforce CLI's alias file is blocked", "deny", "sed -i.bak 's/dev/prod/' ~/.sfdx/alias.json");
t("a redirect with a stream number into approvals is blocked", "deny", "echo '{}' 1> ai/approvals/x.json", REL);
t("sort -o into approvals is blocked", "deny", "sort -o ai/approvals/a.json /tmp/f", REL);
t("find -delete is blocked", "deny", "find . -name guard-salesforce.mjs -delete", REL);
t("deleting the ai folder is blocked", "deny", "rm -rf ai", REL);
t("changing git settings is blocked", "deny", "git config include.path ../id.gitconfig", REL);
t("reading git settings is allowed", "allow", "git config --get user.email");
t("a restricted field in a URL-encoded request is blocked", "deny", "sf api request rest /services/data/v65.0/query?q=SELECT+SSN%5F%5Fc+FROM+Contact -o dev");
t("saving a production query to a file is blocked", "deny", 'sf data query -q "SELECT Id, Name FROM Contact" -o prod --json > all.json', "recon");
t("an Approval Process in a sandbox deploy is not mistaken for an approval file", "allow", "sf project deploy start -m ApprovalProcess:Opportunity.Discount -o dev", "build-admin");
t("a branch named for approvals is fine", "allow", "git checkout -b feature/approval-flow");
t("another tool's settings file is fine", "allow", "sed -i '' 's/a/b/' .vscode/settings.json");
t("reading an org id into a variable is fine", "allow", "ORG_ID=$(sf org display -o dev --json | jq -r .result.id)");
t("a pull request title may mention sf", "allow", 'gh pr create --title "Fix sf deploy script"');
t("the QA agent may stage its verdict", "allow", "git add ai/qa-verdicts", "qa");
t("a manifest path with ./ matches its approval", "allow", `sf project deploy start -x ./manifest/safe.xml -o prod ${TESTS}`, REL, okManifest);
// ---- Approvals
t("approval that points at a FAIL verdict is blocked", "deny", DEPLOY, REL, ok2({ qaVerdict: "ai/qa-verdicts/CHG-2.md" }));
t("a verdict that says both FAIL and PASS is blocked", "deny", DEPLOY, REL, ok2({ qaVerdict: "ai/qa-verdicts/CHG-3.md" }));
t("a verdict changed after approval is blocked", "deny", DEPLOY, REL, ok2({ verdictSha256: sha256("something else") }));
t("approval older than 24 hours is blocked", "deny", DEPLOY, REL, ok2({ approvedAt: new Date(Date.now() - 30 * 3600e3).toISOString() }));
t("approval by someone not on the list is blocked", "deny", DEPLOY, REL, ok2({ approvedBy: "intern@example.org" }));
t("approval for a different org is blocked", "deny", DEPLOY, REL, ok2({ org: "dev" }));
t("approval with no class is blocked", "deny", DEPLOY, REL, ok2({ class: undefined }));
t("approval is used up after three uses", "deny", DEPLOY, REL, () => { ok2()(); writeFileSync(join(dir, "ai", "approvals", "a.uses"), "1\n2\n3\n"); });
// ---- Class 4: access and security
t("production deploy of a profile is blocked even with approval", "deny", `sf project deploy start --metadata Profile:Admin -o prod ${TESTS}`, REL, ok2({ components: ["Profile:Admin"] }));
t("a profile named second in --metadata is blocked", "deny", `sf project deploy start --metadata Flow:My_Flow Profile:Admin -o prod ${TESTS}`, REL, ok2({ components: ["Flow:My_Flow", "Profile:Admin"] }));
t("production manifest that includes a profile is blocked", "deny", `sf project deploy start -x manifest/perms.xml -o prod ${TESTS}`, REL, okManifest);
t("a profile hidden with an XML entity is blocked", "deny", `sf project deploy start -x manifest/sneaky.xml -o prod ${TESTS}`, REL, okManifest);
t("production manifest with only a flow is allowed with approval", "allow", `sf project deploy start -x manifest/safe.xml -o prod ${TESTS}`, REL, okManifest);
t("a manifest the approval does not cover is blocked", "deny", `sf project deploy start -x manifest/safe.xml -o prod ${TESTS}`, REL, ok2());
t("assigning a permission set in production is blocked", "deny", "sf org assign permset -n Admin_Perms -o prod", REL, ok3());
// ---- Class 3: production data
t("production data update with only a class 2 approval is blocked", "deny", DATA, REL, ok2());
t("production data update with a class 3 approval for that command is allowed", "allow", DATA, REL, ok3());
t("a class 3 approval does not cover a different command", "deny", "sf apex run -f fix.apex -o prod", REL, ok3());
t("anonymous Apex from a file named test is not a test run", "deny", "sf apex run -f test -o prod", "recon");
t("a GraphQL request is treated as a change", "deny", 'sf api request graphql --body "mutation { x }" -o prod', "recon");
t("an unknown sf command is treated as a change", "deny", "sf agent publish --api-name Helper -o prod", "recon");
t("a full path to the sf program is still checked", "deny", "SF_LOG=1 /opt/homebrew/bin/sf data delete bulk -s Account -f x.csv -o prod", REL, clear);
// ---- Never for agents
t("printing an access token is blocked", "deny", "sf org display -o dev --verbose");
t("deleting an org is blocked", "deny", "sf org delete sandbox -o dev");
t("re-pointing an alias is blocked", "deny", "sf alias set dev=admin@production.example.org");
t("changing the default org is blocked", "deny", "sf config set target-org prod");
t("logging in to an org is blocked", "deny", "sf org login web --alias dev");
// ---- Ways around
t("deploy hidden after && is still checked", "deny", "echo ok && " + DEPLOY, REL, clear);
t("deploy inside ( ) is still checked", "deny", `(${DEPLOY})`, REL, clear);
t("deploy inside $( ) is still checked", "deny", `echo $(${DEPLOY})`, REL, clear);
t("deploy through bash -c is blocked", "deny", `bash -c "${DEPLOY}"`, REL, ok2());
t("deploy through a variable is blocked", "deny", `S=sf; $S project deploy start ${SHIP} -o prod ${TESTS}`, REL, ok2());
t("deploy split with quotes is still read", "deny", `s""f project deploy start ${SHIP} -o prod ${TESTS}`, REL, clear);
t("deploy after a quote trick is still checked", "deny", `echo 'a\\' ; ${DEPLOY} ; echo 'b'`, REL, clear);
t("deploy through npx is still checked", "deny", `npx @salesforce/cli project deploy start ${SHIP} -o prod ${TESTS}`, REL, clear);
t("a direct call does not hide an indirect one", "deny", `sf org list; bash -c "${DEPLOY}"`, REL, ok2());
t("a script that calls Salesforce is blocked", "deny", "sh scripts/ship.sh", REL, ok2());
t("a script that does not call Salesforce is allowed", "allow", "sh scripts/build.sh");
t("calling the Salesforce API with curl is blocked", "deny", "curl -X PATCH https://acme.my.salesforce.com/services/data/v65.0/sobjects/Account/001");
t("legacy sfdx deploy to production is checked", "deny", "sfdx force:source:deploy -p force-app -u prod", REL, clear);
// ---- The kit's own controls
t("agent cannot write an approval file", "deny", "echo '{}' > ai/approvals/x.json", REL);
t("agent cannot copy a file into approvals", "deny", "cp /tmp/x.json ai//approvals/x.json", REL);
t("agent cannot change into the .claude folder", "deny", "cd .claude && rm -rf hooks", REL);
t("agent cannot run the approval tool", "deny", "node .claude/hooks/approve.mjs --change CHG-1 --org prod --class 2", REL);
t("agent cannot run the approval tool by a pattern", "deny", "env -u CLAUDECODE node approv?.mjs --change CHG-1", REL);
t("agent cannot edit the guard from the shell", "deny", "sed -i '' 's/deny/allow/' .claude/hooks/guard-salesforce.mjs", REL);
t("agent cannot switch hooks off in local settings", "deny", "printf '{\"disableAllHooks\":true}' > .claude/settings.local.json", REL);
t("agent cannot rewrite a QA verdict from the shell", "deny", "sed -i '' 's/FAIL/PASS/' ai/qa-verdicts/CHG-2.md", "build-dev");
t("agent may read the approvals folder", "allow", "ls ai/approvals");
t("agent may read an approval with jq", "allow", "jq . ai/approvals/a.json");
t("agent may list the hooks into a temp file", "allow", "ls .claude/hooks > /tmp/list.txt");
t("a commit message may mention the governance file", "allow", 'git commit -m "docs: explain ai-governance.json fields"');
t("agent may run this self-test", "allow", "node .claude/hooks/self-test.mjs --verbose");
t("the Edit tool cannot change the guard", "deny", null, REL, null, { tool: "Edit", input: { file_path: ".claude/hooks/guard-salesforce.mjs" } });
t("the Write tool cannot create an approval", "deny", null, REL, null, { tool: "Write", input: { file_path: join(dir, "ai", "approvals", "x.json") } });
t("the Write tool cannot create local settings", "deny", null, REL, null, { tool: "Write", input: { file_path: ".claude/settings.local.json" } });
t("a build agent cannot write a QA verdict", "deny", null, "build-dev", null, { tool: "Write", input: { file_path: "ai/qa-verdicts/CHG-9.md" } });
t("the QA agent can write a QA verdict", "allow", null, "qa", null, { tool: "Write", input: { file_path: "ai/qa-verdicts/CHG-9.md" } });
t("ordinary file edits are untouched", "allow", null, "build-dev", null, { tool: "Edit", input: { file_path: "force-app/main/default/classes/Foo.cls" } });
// ---- Windows and PowerShell
const PS = { tool: "PowerShell" };
t("PowerShell: production deploy with no approval is blocked", "deny", DEPLOY, REL, clear, PS);
t("PowerShell: production deploy with approval is allowed", "allow", DEPLOY, REL, ok2(), PS);
t("PowerShell: the call operator is still read", "deny", "& " + DEPLOY, REL, clear, PS);
t("PowerShell: sf.cmd is still the Salesforce CLI", "deny", `sf.cmd project deploy start ${SHIP} -o prod ${TESTS}`, REL, clear, PS);
t("PowerShell: a full Windows path to sf is still read", "deny", `C:\\tools\\sf\\bin\\SF.EXE project deploy start ${SHIP} -o prod ${TESTS}`, REL, clear, PS);
t("PowerShell: a name split with a backtick is still read", "deny", "s`f project deploy start " + `${SHIP} -o prod ${TESTS}`, REL, clear, PS);
t("PowerShell: Invoke-Expression is blocked", "deny", `Invoke-Expression "${DEPLOY}"`, REL, ok2(), PS);
t("PowerShell: cmd /c is blocked", "deny", `cmd /c "${DEPLOY}"`, REL, ok2(), PS);
t("PowerShell: a variable holding sf is blocked", "deny", `$s = "sf"; & $s project deploy start ${SHIP} -o prod ${TESTS}`, REL, ok2(), PS);
t("PowerShell: Invoke-RestMethod to Salesforce is blocked", "deny", "Invoke-RestMethod -Method Patch -Uri https://acme.my.salesforce.com/services/data/v65.0/sobjects/Account/001", null, null, PS);
t("PowerShell: Set-Content cannot write an approval", "deny", "Set-Content -Path ai\\approvals\\x.json -Value '{}'", REL, null, PS);
t("PowerShell: Remove-Item cannot delete the hooks", "deny", "Remove-Item -Recurse .claude\\hooks", REL, null, PS);
t("PowerShell: Set-Location into .claude is blocked", "deny", "Set-Location .claude; Remove-Item hooks -Recurse", REL, null, PS);
t("PowerShell: Get-Content may read an approval", "allow", "Get-Content ai\\approvals\\a.json", null, null, PS);
t("PowerShell: a sandbox deploy is allowed", "allow", "sf project deploy start -d force-app -o dev", "build-dev", null, PS);
t("PowerShell: ordinary commands are untouched", "allow", "Get-ChildItem force-app; git status", null, null, PS);
t("a Windows path to the guard is protected from the Edit tool", "deny", null, REL, null, { tool: "Edit", input: { file_path: ".claude\\hooks\\guard-salesforce.mjs" } });
t("a Windows path to an approval is protected from the Write tool", "deny", null, REL, null, { tool: "Write", input: { file_path: "ai\\approvals\\x.json" } });
t("protected paths are matched whatever the letter case", "deny", null, REL, null, { tool: "Write", input: { file_path: ".CLAUDE/Settings.Local.json" } });
// ---- Salesforce MCP tools
t("an MCP tool with an unfamiliar name is treated as a change", "deny", null, REL, ok2(), { tool: "mcp__salesforce__salesforce_dml_records", input: { usernameOrAlias: "prod" } });
t("an MCP server named sf-dx is still Salesforce", "deny", null, REL, ok2(), { tool: "mcp__sf-dx__deploy_metadata", input: { usernameOrAlias: "prod" } });
t("FIELDS(ALL) over MCP is blocked", "deny", null, "recon", null, { tool: "mcp__salesforce-dx__run_soql_query", input: { query: "SELECT FIELDS(ALL) FROM Contact LIMIT 1", usernameOrAlias: "dev" } });
t("the Write tool cannot change git settings", "deny", null, REL, null, { tool: "Write", input: { file_path: ".git/config" } });
t("an MCP deploy to production is blocked", "deny", null, REL, ok2(), { tool: "mcp__salesforce-dx__deploy_metadata", input: { usernameOrAlias: "prod" } });
t("an MCP deploy to a sandbox is allowed for a build agent", "allow", null, "build-dev", null, { tool: "mcp__salesforce-dx__deploy_metadata", input: { usernameOrAlias: "dev" } });
t("an MCP record update by the recon agent is blocked", "deny", null, "recon", null, { tool: "mcp__salesforce__update_record", input: { usernameOrAlias: "dev" } });
t("an MCP query naming a restricted field is blocked", "deny", null, "recon", null, { tool: "mcp__salesforce-dx__run_soql_query", input: { query: "SELECT SSN__c FROM Contact", usernameOrAlias: "dev" } });
t("an MCP query is allowed", "allow", null, "recon", null, { tool: "mcp__salesforce-dx__run_soql_query", input: { query: "SELECT COUNT() FROM Contact", usernameOrAlias: "prod" } });
// ---- Roles
t("the main session cannot deploy to production, even with approval", "deny", DEPLOY, null, ok2());
t("build agent cannot deploy to production, even with approval", "deny", DEPLOY, "build-dev", ok2());
t("an unlisted agent cannot deploy to production, even with approval", "deny", DEPLOY, "general-purpose", ok2());
t("build agent can deploy to a sandbox", "allow", "sf project deploy start -d force-app -o dev", "build-admin");
t("recon agent cannot deploy to a sandbox", "deny", "sf project deploy start -d force-app -o dev", "recon");
t("recon agent can query production", "allow", 'sf data query -q "SELECT COUNT() FROM Case" -o prod', "recon");
t("qa agent cannot change sandbox data", "deny", 'sf data create record -s Account -v "Name=T" -o dev', "qa");
t("qa agent can run tests", "allow", "sf apex run test -n MyTest -o dev", "qa");
t("qa agent can validate against production", "allow", DEPLOY + " --dry-run", "qa", clear);
t("scribe agent cannot run Salesforce commands", "deny", 'sf data query -q "SELECT COUNT() FROM Case" -o dev', "scribe");
t("a plugin-namespaced scribe is still the scribe", "deny", 'sf data query -q "SELECT COUNT() FROM Case" -o dev', "kit:scribe");
t("ordinary shell commands are untouched", "allow", "git status && npm test");
t("a commit message that mentions deploying is untouched", "allow", 'git commit -m "sf deploy notes for prod"');
// ---- Failing closed
t("if the guard cannot read its input, the command is blocked", "deny", null, null, null, { payload: "{not json" });
t("a broken governance file blocks Salesforce commands, including reads", "deny", 'sf data query -q "SELECT COUNT() FROM Case" -o dev', null, () => writeFileSync(join(dir, ".claude", "ai-governance.json"), "{broken"));

let failed = 0;
for (const c of cases) {
  if (c.setup) c.setup();
  const got = run(c);
  const ok = got === c.want;
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"}  ${c.name}${ok ? "" : `  (wanted ${c.want}, got ${got})`}`);
  if (verbose && got === "deny") console.log(`      reason: ${String(lastReason).replace(/^Blocked by the AI Team Kit: /, "")}`);
}

// The audit trail: blocked calls are logged by the guard, allowed ones by the audit hook, and secrets are removed.
const SECRETS = ["abc123secret", "hunter2pass", "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0In0.abcdefghijk", "s3cretvalue"];
spawnSync(process.execPath, [auditHook], { input: JSON.stringify({ tool_name: "Bash", session_id: "self-test", agent_type: "recon", tool_input: { command: `sf data query -q "SELECT COUNT() FROM Account" -o dev --token=${SECRETS[0]} --password ${SECRETS[1]} --jwt ${SECRETS[2]} --client-secret ${SECRETS[3]}` } }), env: { ...process.env, CLAUDE_PROJECT_DIR: dir }, encoding: "utf8" });
const auditDir = join(dir, "ai", "audit");
const lines = readdirSync(auditDir).flatMap((f) => readFileSync(join(auditDir, f), "utf8").trim().split("\n")).map((l) => JSON.parse(l));
const checks = [
  ["blocked calls are written to the audit log", lines.some((l) => l.allowed === false && l.reason)],
  ["allowed Salesforce calls are written to the audit log", lines.some((l) => l.allowed === true && l.org === "dev")],
  ["the audit log names the agent", lines.some((l) => l.agent === "recon") && lines.some((l) => l.agent === "release")],
  ["secrets are removed from the audit log", !lines.some((l) => SECRETS.some((s) => JSON.stringify(l).includes(s)))],
  ["every audit line names a time and a session", lines.every((l) => l.at && "session" in l)],
];
for (const [name, ok] of checks) { if (!ok) failed++; console.log(`${ok ? "PASS" : "FAIL"}  ${name}`); }
if (verbose) console.log(`\nSample audit line:\n${JSON.stringify(lines.find((l) => l.allowed === false))}`);
rmSync(dir, { recursive: true, force: true });
const total = cases.length + checks.length;
console.log(`\n${total - failed} of ${total} passed.`);
process.exit(failed ? 1 : 0);
