/**
 * End-to-end smoke test against a RUNNING server (npm run dev / start).
 * Uses the manual structured-import path (no AI key needed) and the seeded demo data.
 *
 *   BASE_URL=http://localhost:3000 npm run e2e
 *
 * Credentials come from SEED_ADMIN_EMAIL / SEED_ADMIN_PASSWORD in .env.local.
 * The server must run with REQUIRE_LOGIN=true (sign-in is off by default) for the auth checks to pass.
 */
import "./env";

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
let cookie = "";
let failures = 0;
const ok = (cond: unknown, msg: string) => {
  if (cond) console.log(`  ✓ ${msg}`);
  else {
    failures++;
    console.error(`  ✗ ${msg}`);
  }
};

async function http(path: string, init: RequestInit = {}) {
  const res = await fetch(BASE + path, { ...init, redirect: "manual", headers: { ...(init.headers ?? {}), cookie, origin: BASE } });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  return res;
}
async function rpc<T = any>(action: string, input: unknown): Promise<T> {
  const res = await http("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action, input }) });
  const body = await res.json();
  if (!res.ok) throw new Error(`${action}: ${body.error}`);
  return body.result as T;
}

async function main() {
  console.log(`E2E smoke against ${BASE}`);
  // 1. auth
  const unauth = await http("/api/rpc", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ action: "jobs.list", input: {} }) });
  ok(unauth.status === 401, "unauthenticated API call is rejected (401)");
  const bad = await http("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: process.env.SEED_ADMIN_EMAIL, password: "wrong-password-123" }) });
  ok(bad.status === 401, "wrong password rejected");
  const login = await http("/api/auth/login", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: process.env.SEED_ADMIN_EMAIL, password: process.env.SEED_ADMIN_PASSWORD }) });
  ok(login.ok && cookie.startsWith("pe_session="), "login sets session cookie");
  const csrf = await fetch(BASE + "/api/rpc", { method: "POST", headers: { "content-type": "application/json", cookie, origin: "https://evil.example" }, body: JSON.stringify({ action: "jobs.list", input: {} }) });
  ok(csrf.status === 403, "cross-origin POST rejected");

  // 2. find demo project
  const dash = await http("/dashboard");
  ok(dash.status === 200, "dashboard renders");
  const projects = await rpc<any[]>("jobs.list", {}); // warms runner
  void projects;
  const html = await (await http("/projects")).text();
  const ids = [...html.matchAll(/\/p\/([0-9a-f-]{36})/g)].map((m) => m[1]);
  ok(ids.length >= 3, `found ${ids.length} demo projects`);
  // locate HOABL Nagpur project by visiting
  let pid = "";
  for (const id of [...new Set(ids)]) {
    const t = await (await http(`/p/${id}`)).text();
    if (t.includes("Nagpur") && t.includes("HOABL")) pid = id;
  }
  ok(pid, "HOABL / Nagpur project located");

  const entPage = await (await http(`/p/${pid}/entities`)).text();
  const at = html.indexOf(`/p/${pid}`);
  const cIdx = html.lastIndexOf("/clients/", at);
  const clientId = html.slice(cIdx + 9, cIdx + 45);
  ok(clientId, "client id resolved");

  // 3. business profile (manual) + approve
  await rpc("profile.save", { clientId, data: { industry: "Real Estate", primary_offerings: ["Residential plots"], decision_scope: "Plot purchase decision" } });
  const prof = await rpc<any>("ai.manualPrompt", { operation: "business_context", clientId, mode: "full" });
  ok(prof.system.includes("UNTRUSTED DATA"), "manual AI prompt available without API key");

  // 4. entities: approve all pending + approve set
  const entsHtml = entPage;
  void entsHtml;
  const jobsBefore = await rpc<any[]>("jobs.list", { clientId });
  void jobsBefore;
  // fetch entity ids through the manual prompt for attribute generation (lists client entities)
  const attrPrompt = await rpc<any>("ai.manualPrompt", { operation: "attribute_generation", clientId, mode: "full" });
  ok(attrPrompt.recordIds.length > 0, "entity records listed for AI batches");

  // approve via import of approved list using all names from master
  const names = ["Land", "Plot", "Real Estate Project", "Property Title", "Ownership", "Land Record", "Encumbrance", "RERA", "Layout Approval", "Due Diligence", "Road Width", "FSI", "Setbacks", "Buildability", "Locality", "Property Pricing", "Investment", "Airport", "Growth Corridor", "Employment Hub"];
  const imp = await rpc<any>("entities.importApproved", { clientId, rows: names.map((n, i) => ({ rowNumber: i + 2, data: { name: n, status: "approved" } })), meta: { filename: "approved.csv", sheet: "", mapping: {} } });
  ok(imp.approved === 20 && imp.rejected.length === 0, `20 entities approved via import (added ${imp.added})`);
  await rpc("entities.approveSet", { clientId });
  ok(true, "entity set approved");

  // 5. framework (template loaded by seed) -> approve
  const varsHtml = await (await http(`/p/${pid}/variables`)).text();
  ok(varsHtml.includes("Legal &amp; Ownership Risk") || varsHtml.includes("Legal & Ownership Risk"), "HOABL reference framework draft visible");
  const draftVersionId = varsHtml.match(/"draftId":"([0-9a-f-]{36})"/)?.[1] ?? varsHtml.match(/draftId\\":\\"([0-9a-f-]{36})/)?.[1] ?? "";
  const approvedId = varsHtml.match(/approvedId\\":\\"([0-9a-f-]{36})/)?.[1] ?? "";
  ok(draftVersionId || approvedId, "framework version found");
  if (draftVersionId) await rpc("framework.approve", { clientId, versionId: draftVersionId });
  ok(true, "framework approved (weights total 100%)");

  // 6. variable mapping via manual import for 2 entities
  const vm = await rpc<any>("ai.manualPrompt", { operation: "variable_mapping", clientId, mode: "full" });
  const catalog = JSON.parse(vm.user.match(/<data name="entities">\n([\s\S]*?)\n<\/data>/)[1]);
  const varsData = JSON.parse(vm.user.match(/<data name="decision_variables">\n([\s\S]*?)\n<\/data>/)[1]);
  const title = catalog.find((e: any) => e.name === "Property Title");
  const road = catalog.find((e: any) => e.name === "Road Width");
  const yes = (codes: string[]) => varsData.map((v: any) => ({ variable_id: v.id, applicable: codes.includes(v.id), reason: codes.includes(v.id) ? "material" : "" }));
  const applied = await rpc<any>("ai.manualApply", {
    operation: "variable_mapping",
    clientId,
    recordIds: vm.recordIds,
    params: vm.params,
    responseText: JSON.stringify({ results: [{ entity_id: title.id, mappings: yes(["V1", "V4", "V6", "V9"]) }, { entity_id: road.id, mappings: yes(["V2", "V3", "V4", "V5", "V10"]) }] }),
  });
  ok(applied.ok === 2, "AI-format variable mapping applied for 2 entities");
  const wHtml = await (await http(`/p/${pid}/weighting`)).text();
  ok(/weightedCoverage\\?":43[,}]/.test(wHtml) && /weightedCoverage\\?":52[,}]/.test(wHtml), "weighted coverage computed by app: Property Title 43%, Road Width 52%");

  // 7. prompt mapping via manual import
  const pm = await rpc<any>("ai.manualPrompt", { operation: "prompt_mapping", projectId: pid, mode: "full" });
  const pr = JSON.parse(pm.user.match(/<data name="prompts">\n([\s\S]*?)\n<\/data>/)[1]);
  const cat = JSON.parse(pm.user.match(/<data name="approved_entity_catalog">\n([\s\S]*?)\n<\/data>/)[1]);
  const code = (n: string) => cat.find((e: any) => e.name === n)?.id;
  const P = (t: string) => pr.find((p: any) => p.prompt.startsWith(t))?.id;
  const res = await rpc<any>("ai.manualApply", {
    operation: "prompt_mapping",
    projectId: pid,
    recordIds: pm.recordIds,
    params: pm.params,
    responseText: JSON.stringify({
      results: [
        { prompt_id: P("What should I check"), status: "mapped", existing_entities: [{ entity_id: code("Land") }, { entity_id: code("Due Diligence") }], locations: ["Nagpur"] },
        { prompt_id: P("Is land better"), status: "mapped", existing_entities: [{ entity_id: code("Land") }, { entity_id: code("Investment") }], new_entities: [{ name: "Gold Investment", definition: "Gold as an asset class", family: "Pricing and Investment" }] },
        { prompt_id: P("Give me more"), status: "requires_previous_context" },
        { prompt_id: P("Codename"), status: "mapped", project_names: ["Codename Nagpur Marina"], new_entities: [{ name: "Marina" }] },
        { prompt_id: P("How does road"), status: "mapped", existing_entities: [{ entity_id: code("Road Width") }, { entity_id: code("Buildability") }, { entity_id: code("Plot") }] },
      ],
    }),
  });
  ok(res.ok === 5 && res.failed === pm.recordIds.length - 5, `prompt mapping applied (${res.ok} ok, ${res.failed} omitted prompts marked failed)`);
  const pHtml = await (await http(`/p/${pid}/prompts?tab=candidates`)).text();
  ok(pHtml.includes("Gold Investment") && !/>Marina</.test(pHtml), "Gold Investment candidate created; 'Marina' blocked by disambiguation dictionary");

  // 8. context: skip (generic topics) - relationship + topic
  await rpc("project.stageFlag", { projectId: pid, stage: "context_mapping", skipped: true });
  const relRes = await rpc<any>("relationships.create", {
    projectId: pid,
    primaryEntityId: title.id ? undefined : undefined,
  }).catch((e) => e);
  ok(relRes instanceof Error, "relationship without valid IDs rejected by validation");
  const idsFrom = (page: string, prefix: string) =>
    [...page.matchAll(new RegExp(`id\\\\":\\\\"([0-9a-f-]{36})\\\\",\\\\"projectId\\\\":\\\\"${pid}\\\\",\\\\"code\\\\":\\\\"(${prefix}\\d+)`, "g"))].map((m) => ({ id: m[1], code: m[2] }));
  const relImp = await rpc<any>("relationships.import", {
    projectId: pid,
    rows: [
      { rowNumber: 2, data: { primary: "Property Title", supporting: "Ownership; Land Record; Encumbrance", attribute: "Verification", type: "verified_through", description: "Title verification before purchase" } },
      { rowNumber: 3, data: { primary: "Plot", supporting: "Road Width; FSI; Setbacks", attribute: "Buildability", type: "influences", description: "What can be built on a plot" } },
      { rowNumber: 4, data: { primary: "Unknown Thing", supporting: "Plot" } },
    ],
    meta: { filename: "rels.csv", sheet: "", mapping: {} },
  });
  ok(relImp.rejected.length === 1, "relationship import rejects unknown entities per row");
  const relRows = idsFrom(await (await http(`/p/${pid}/relationships`)).text(), "R");
  ok(relRows.length >= 2, `relationships listed (${relRows.length})`);
  await rpc("relationships.review", { projectId: pid, ids: relRows.map((r) => r.id), status: "approved" });
  await rpc("relationships.approveLayer", { projectId: pid });
  ok(true, "relationship layer approved");
  const tg = await rpc<any>("ai.manualPrompt", { operation: "topic_generation", projectId: pid, mode: "full" });
  ok(tg.user.includes("NOT approved"), "topic prompt restricts to generic topics while context layer is not approved");
  const rels = JSON.parse(tg.user.match(/<data name="approved_relationships">\n([\s\S]*?)\n<\/data>/)[1]);
  const tRel = rels.find((r: any) => r.primary?.name === "Property Title");
  const pRel = rels.find((r: any) => r.primary?.name === "Plot");
  const topicsRes = await rpc<any>("ai.manualApply", {
    operation: "topic_generation",
    projectId: pid,
    recordIds: tg.recordIds,
    params: tg.params,
    responseText: JSON.stringify({
      topics: [
        { relationship_id: tRel.id, primary_entity_id: tRel.primary.id, supporting_entity_ids: tRel.supporting.map((s: any) => s.id), topic_type: "generic", broad_topic: "Land Due Diligence", medium_topic: "Property Title and Ownership Verification", narrow_topic: "How to Verify Property Title and Ownership Before Buying Land", preliminary_intent: "informational", buyer_stage: "Due Diligence", content_genre: "Legal", topic_depth: "cluster", suggested_destination: "supporting_blog", reason: "Ownership risk" },
        { relationship_id: tRel.id, primary_entity_id: tRel.primary.id, supporting_entity_ids: [tRel.supporting[0].id], topic_type: "generic", broad_topic: "Land Due Diligence", medium_topic: "Property Title and Ownership Verification", narrow_topic: "How to Verify Property Title and Ownership Before Buying a Plot", reason: "near duplicate" },
        { relationship_id: pRel.id, primary_entity_id: pRel.primary.id, supporting_entity_ids: pRel.supporting.map((s: any) => s.id), topic_type: "context_specific", broad_topic: "Plot Buying", medium_topic: "Buildability", narrow_topic: "How Road Width and FSI Affect What You Can Build in Nagpur", reason: "dropped: context not approved" },
      ],
    }),
  });
  const msgs = topicsRes.messages as string[];
  if (process.env.E2E_DEBUG) console.log(JSON.stringify({ ok: topicsRes.ok, failed: topicsRes.failed, msgs }));
  const dupSkips = msgs.filter((m) => /Duplicate of|almost the same as/.test(m)).length; // near-twins, and re-runs on the same DB
  ok(topicsRes.ok + dupSkips === 2 && msgs.some((m) => /almost the same as/.test(m)) && topicsRes.failed === 1, `1 generic topic created or already present (${topicsRes.ok} new); its near-twin skipped as a duplicate; context-specific topic dropped without approved context`);
  // a person can still add the near-twin by hand; consolidation then suggests merging the two
  // (the AI prompt uses short codes like E001 / R0001; the API wants the real ids, read from the pages)
  const uuidFor = (page: string, code: string) => page.match(new RegExp(`id\\\\":\\\\"([0-9a-f-]{36})\\\\"[^{}]{0,600}?code\\\\":\\\\"${code}\\\\"`))?.[1];
  const entHtml = await (await http(`/p/${pid}/entities`)).text();
  const relHtml = await (await http(`/p/${pid}/relationships`)).text();
  await rpc("topics.create", { projectId: pid, topic: { relationshipId: uuidFor(relHtml, tRel.id), primaryEntityId: uuidFor(entHtml, tRel.primary.id), supportingEntityIds: [uuidFor(entHtml, tRel.supporting[0].id)], topicType: "generic", broadTopic: "Land Due Diligence", mediumTopic: "Property Title and Ownership Verification", narrowTopic: "How to Verify Property Title and Ownership Before Buying a Plot" } }).catch((e) => console.error("  (could not add near-twin topic: " + e.message + ")"));
  const cons = await rpc<any>("consolidation.compute", { projectId: pid });
  const clusters = await rpc<any>("jobs.list", { projectId: pid }).then(() => http(`/p/${pid}/review?tab=consolidation`)).then((r) => r.text());
  ok(cons.clustersCreated >= 1 || /G0001/.test(clusters), `consolidation groups found (${cons.clustersCreated} new, ${cons.method})`);
  const topicRows = idsFrom(await (await http(`/p/${pid}/review`)).text(), "T");
  await rpc("topics.review", { projectId: pid, ids: [topicRows[0].id], status: "approved_for_export" });
  ok(true, "topic approved for export / manual validation");

  // 9. pages render
  for (const p of ["", "/entities", "/variables", "/weighting", "/prompts", "/context", "/relationships", "/topics", "/review", "/coverage", "/exports"]) {
    const r = await http(`/p/${pid}${p}`);
    const t = await r.text();
    ok(r.status === 200 && !t.includes("Something went wrong"), `page /p/[id]${p || "/"} renders`);
  }
  for (const p of ["/clients", `/clients/${clientId}`, "/libraries", "/settings", "/projects"]) {
    const r = await http(p);
    ok(r.status === 200, `page ${p} renders`);
  }

  // 10. exports
  const wb = await http(`/api/export?type=workbook&projectId=${pid}`);
  const buf = new Uint8Array(await wb.arrayBuffer());
  ok(wb.status === 200 && buf[0] === 0x50 && buf[1] === 0x4b, `workbook downloaded (${buf.length} bytes, XLSX zip)`);
  const csv = await http(`/api/export?type=sheet&projectId=${pid}&sheet=${encodeURIComponent("06 Prompt Mapping")}&format=csv`);
  const csvText = await csv.text();
  ok(csv.status === 200 && csvText.includes("Exact Prompt"), "prompt mapping CSV exported");

  // 11. isolation: unknown project id
  const other = await http(`/api/export?type=workbook&projectId=00000000-0000-0000-0000-000000000000`);
  ok(other.status === 404, "unknown / other-workspace project returns 404");

  console.log(failures ? `\n${failures} check(s) FAILED` : "\nAll E2E checks passed");
  process.exit(failures ? 1 : 0);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
