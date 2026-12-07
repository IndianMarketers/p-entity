/** Prints what the example build has produced so far (for reviewing AI output). */
import "../env";
import { eq } from "drizzle-orm";
import { getDb, closeDb } from "../../src/db";
import * as s from "../../src/db/schema";

const db = await getDb();
const what = process.argv[2] ?? "library";
if (what === "library") {
  const fams = await db.select().from(s.entityFamilies);
  const es = await db.select().from(s.entities);
  for (const f of fams) {
    console.log(`\n## ${f.name} — ${f.description}`);
    for (const e of es.filter((x) => x.familyId === f.id)) console.log(`  ${e.code} ${e.name}${e.isAudienceConcept ? " [audience]" : ""} — ${e.definition}`);
  }
}
if (what === "profile") {
  for (const p of await db.select().from(s.businessProfiles)) console.log(JSON.stringify(p.data, null, 1));
  for (const d of await db.select().from(s.clientDocuments)) console.log("\nDOC", d.filename, d.textContent.length, d.textContent.slice(0, 1500));
}
if (what === "framework") {
  for (const v of await db.select().from(s.decisionVariables)) console.log(`${v.code} ${v.name} ${v.weight}% — ${v.definition} | why: ${v.weightReason}`);
}
if (what === "weights") {
  const ce = await db.select().from(s.clientEntities);
  const r = await db.select().from(s.entityWeightResults);
  const rows = r.map((x) => ({ n: ce.find((e) => e.id === x.clientEntityId)?.name, w: Number(x.weightedCoverage), c: x.isComplete })).sort((a, b) => b.w - a.w);
  for (const x of rows) console.log(`${x.w.toFixed(0).padStart(4)}%  ${x.n}${x.c ? "" : " (incomplete)"}`);
}
if (what === "prompts") {
  const ce = await db.select().from(s.clientEntities);
  const pem = await db.select().from(s.promptEntityMappings);
  for (const p of await db.select().from(s.prompts).orderBy(s.prompts.code))
    console.log(`${p.code} [${p.mappingStatus}] ${p.promptText}\n     -> ${pem.filter((m) => m.promptId === p.id).map((m) => ce.find((e) => e.id === m.clientEntityId)?.name).join(", ")}`);
  console.log("\nNEW ENTITY CANDIDATES");
  for (const c of await db.select().from(s.newEntityCandidates)) console.log(`  [${c.status}] ${c.name} (${c.familyName}) — ${c.definition} ${c.duplicateWarning ? "!! " + c.duplicateWarning : ""}`);
}
if (what === "context") {
  const ce = await db.select().from(s.clientEntities);
  for (const a of await db.select().from(s.entityContextApplicability)) if (a.applicability !== "applicable") console.log(`${a.applicability.padEnd(15)} ${ce.find((e) => e.id === a.clientEntityId)?.name} — ${a.reason}`);
  console.log("\nINSTANCES");
  for (const i of await db.select().from(s.contextInstances)) console.log(`  ${i.code} [${i.reviewStatus}/${i.verificationStatus}] ${i.name} -> ${ce.find((e) => e.id === i.clientEntityId)?.name} — ${i.relationship} | ${i.notes}`);
}
if (what === "relationships") {
  const ce = await db.select().from(s.clientEntities);
  const re = await db.select().from(s.relationshipEntities);
  for (const r of await db.select().from(s.entityRelationships).orderBy(s.entityRelationships.code)) {
    const sup = re.filter((x) => x.relationshipId === r.id && x.role === "supporting").map((x) => ce.find((e) => e.id === x.clientEntityId)?.name);
    console.log(`${r.code} [${r.reviewStatus}] ${ce.find((e) => e.id === r.primaryEntityId)?.name} + ${sup.join(", ")} (${r.relationshipType}; ${r.attribute}) — ${r.description}`);
  }
}
if (what === "topics") {
  const ce = await db.select().from(s.clientEntities);
  for (const t of await db.select().from(s.topics).orderBy(s.topics.code))
    console.log(`${t.code} [${t.reviewStatus}] ${t.narrowTopic}  {${ce.find((e) => e.id === t.primaryEntityId)?.name} | ${t.searchIntent} | ${t.buyerStage}}`);
}
await closeDb();
