import { describe, it, expect } from "vitest";
import { extractJson } from "@/lib/ai/providers";
import { robotsTxtAllows, htmlToText } from "@/lib/security/safe-fetch";
import { OPERATIONS, buildUserPrompt } from "@/lib/ai/operations";

describe("pasted AI answers copied out of chat apps", () => {
  // Exactly the shape ChatGPT's copy button produced: "\" at every line end + &#x20; for indentation.
  const damaged = [
    "{\\",
    "&#x20; \"profile\": {\\",
    "&#x20;   \"industry\": \"Real Estate\",\\",
    "&#x20;   \"sub_industry\": \"Plotted development\",\\",
    "&#x20;   \"business_model\": \"\",\\",
    "&#x20;   \"primary_offerings\": [\\",
    "&#x20;     \"Residential land\",\\",
    "&#x20;     \"Plotted development\"\\",
    "&#x20;   ],\\",
    "&#x20;   \"secondary_offerings\": [],\\",
    "&#x20;   \"customer_types\": [],\\",
    "&#x20;   \"customer_problems\": [],\\",
    "&#x20;   \"purchase_journey\": [],\\",
    "&#x20;   \"business_goals\": [\"Build topical authority for land / plot buying research (demo)\"],\\",
    "&#x20;   \"decision_scope\": \"\",\\",
    "&#x20;   \"excluded_subject_areas\": [],\\",
    "&#x20;   \"target_page_types\": [\"City pages\", \"Project pages\"],\\",
    "&#x20;   \"content_opportunities\": [\"Plot buying research\"]\\",
    "&#x20; },\\",
    "&#x20; \"requires_review\": [\\",
    "&#x20;   {\"field\": \"customer_types\", \"reason\": \"Target audience is explicitly marked as 'Not yet defined'.\"}\\",
    "&#x20; ]\\",
    "}",
  ].join("\n");

  it("recovers the JSON and it passes the business-profile schema", () => {
    const parsed = extractJson(damaged) as { profile: { industry: string } };
    expect(parsed).not.toBeNull();
    expect(parsed.profile.industry).toBe("Real Estate");
    expect(OPERATIONS.business_context.schema.safeParse(parsed).success).toBe(true);
  });

  it("handles markdown escapes, nbsp, smart quotes and trailing commas", () => {
    expect(extractJson('{"a": \\[1, 2\\], "b": "x\\_y"}')).toEqual({ a: [1, 2], b: "x_y" });
    expect(extractJson("{\u00a0\"a\":\u00a01}")).toEqual({ a: 1 });
    expect(extractJson("{\u201ca\u201d: 1,}")).toEqual({ a: 1 });
  });

  it("does not damage valid JSON that contains real escapes", () => {
    expect(extractJson('{"path": "C:\\\\x", "q": "say \\"hi\\""}')).toEqual({ path: "C:\\x", q: 'say "hi"' });
  });
});

describe("forgiving option fields in AI answers", () => {
  const base = { name: "X", family: "Core Real Estate" };

  it("accepts the entity answer GPT gave with made-up / differently-written roles", () => {
    const r = OPERATIONS.entity_library.schema.safeParse({
      entities: [
        { ...base, role: "primary" },
        { ...base, role: "Supporting" },
        { ...base, role: "Attribute Concept" },
        { ...base, role: "attribute-concept" },
        { ...base, role: "decision_factor" },
        { ...base },
        { ...base, is_audience_concept: "Yes", level: "Sub Entity" },
      ],
    });
    // "role" was removed from the app; old answers that still contain it are accepted and the role ignored
    expect(r.success).toBe(true);
    const rows = (r.data as { entities: Array<Record<string, unknown>> }).entities;
    expect(rows.every((e) => !("role" in e))).toBe(true);
    expect(rows[6].level).toBe("sub_entity");
    expect(rows[6].is_audience_concept).toBe(true);
  });

  it("Yes/No for decision-factor mapping, but never guesses an unclear answer", () => {
    const ok = OPERATIONS.variable_mapping.schema.safeParse({ results: [{ entity_id: "E1", mappings: [{ variable_id: "V1", applicable: "Yes" }, { variable_id: "V2", applicable: "no" }] }] });
    expect(ok.success).toBe(true);
    const bad = OPERATIONS.variable_mapping.schema.safeParse({ results: [{ entity_id: "E1", mappings: [{ variable_id: "V1", applicable: "maybe" }] }] });
    expect(bad.success).toBe(false);
  });

  it("lists the allowed values in the prompt", () => {
    const prompt = buildUserPrompt(OPERATIONS.entity_library, [["x", {}]]);
    expect(prompt).not.toContain("role");
    expect(prompt).toContain('- entities.level: "generic" | "sub_entity" | "specific_concept" | "named_instance"');
    expect(prompt).toContain("- entities.is_audience_concept: true | false");
    const topics = buildUserPrompt(OPERATIONS.topic_generation, [["x", {}]]);
    expect(topics).toContain("topics.suggested_destination:");
  });
});

describe("website text cleanup", () => {
  it("decodes numeric HTML entities in title and text", () => {
    const r = htmlToText("<title>India&#x27;s Largest &amp; Best</title><p>Plots &#8377; 10L</p>");
    expect(r.title).toBe("India's Largest & Best");
    expect(r.text).toBe("Plots ₹ 10L");
  });
});

describe("robots.txt evaluation", () => {
  const hoabl = "User-agent: *\n\nDisallow: /projects/ayodhya-the-sarayu-v2\n\nUser-agent: es\nDisallow: /\nUser-agent: naver\nDisallow: /\n";

  it("does not confuse short bot names with our user agent (hoabl.com regression)", () => {
    expect(robotsTxtAllows(hoabl, "/")).toBe(true);
    expect(robotsTxtAllows(hoabl, "/about-us")).toBe(true);
    expect(robotsTxtAllows(hoabl, "/projects/ayodhya-the-sarayu-v2")).toBe(false);
  });

  it("follows the standard rules", () => {
    expect(robotsTxtAllows("User-agent: *\nDisallow: /", "/x")).toBe(false);
    expect(robotsTxtAllows("User-agent: *\nDisallow:", "/x")).toBe(true);
    expect(robotsTxtAllows("User-agent: *\nDisallow: /\nAllow: /public", "/public/page")).toBe(true);
    expect(robotsTxtAllows("User-agent: *\nDisallow: /*.pdf$", "/a.pdf")).toBe(false);
    expect(robotsTxtAllows("User-agent: *\nDisallow: /*.pdf$", "/a.pdf.html")).toBe(true);
    // a group naming us replaces the * group
    expect(robotsTxtAllows("User-agent: *\nDisallow: /\n\nUser-agent: PEntityIntelligenceEngine\nDisallow: /private", "/home")).toBe(true);
    expect(robotsTxtAllows("User-agent: googlebot\nUser-agent: pentityintelligenceengine\nDisallow: /", "/home")).toBe(false);
    expect(robotsTxtAllows("", "/")).toBe(true);
  });
});
