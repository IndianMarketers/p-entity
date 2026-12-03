/** Quick check that the configured AI provider works: `npm run ai:check` (does not touch the database). */
import "./env";
import { checkConnectivity, generateStructured, envProviderConfig, providerStatus, extractJson } from "../src/lib/ai/providers";

async function main() {
  const cfg = envProviderConfig();
  const st = providerStatus(cfg);
  console.log(`Provider: ${st.provider} · model: ${st.model || "-"} · configured: ${st.configured}${st.missing.length ? ` (missing ${st.missing.join(", ")})` : ""}`);
  if (!st.configured) process.exit(1);
  const c = await checkConnectivity(cfg);
  console.log(`Connectivity: ${c.ok ? "OK" : "FAILED"} - ${c.message} (${c.latencyMs} ms)`);
  if (!c.ok) process.exit(1);
  const r = await generateStructured(cfg, {
    system: "You identify concepts. Reply with a single JSON object only.",
    user: 'Return {"entities":[...]} with the 2-4 real-estate concepts in: "What should I check before buying land in Nagpur?"',
    maxOutputTokens: 1000,
  });
  console.log(`Sample JSON reply (${r.inputTokens ?? "?"} in / ${r.outputTokens ?? "?"} out tokens):`, JSON.stringify(extractJson(r.text)));
}

main().catch((e) => {
  console.error("FAILED:", e.message ?? e);
  process.exit(1);
});
