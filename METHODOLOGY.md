# The P-Entity Framework (as implemented)

The P-Entity Framework is Indian Marketers' entity-based content research methodology. It does not start from keywords. It first models the industry, the business and the customer's decision process, and only then forms topic hypotheses.

```
Industry Understanding → Business Understanding → Entity Universe → Attributes
→ Customer Decision Variables → Entity Weighting → Prompt-Based Entity Discovery
→ Location / Business Context → Entity Relationships → Topic Hypotheses
→ Semantic Consolidation → Final Topic Export → (manual SERP / SEMrush validation)
```

## Definitions

| Term | Meaning |
| --- | --- |
| **Entity** | A reusable subject, object, concept or decision factor within an industry, such as Land, Plot, Property Title, RERA, Buffet or SIP. |
| **Attribute** | A characteristic of an entity, such as Plot → size, price, frontage, shape, facing, buildability or road access. It is not an entity by default. |
| **Entity family** | A meaningful group of entities, such as Legal and Regulatory. |
| **Named contextual instance** | A specific local or business instance of a generic entity, such as MIHAN as an Employment Hub or Samruddhi Mahamarg as a Highway. It never becomes a separate generic entity. |
| **Decision variable** | A factor that matters to the customer's decision, with a fixed percentage weight. An approved framework totals exactly 100%. |
| **Variable Count** | The number of variables marked Yes for an entity. |
| **Variable Coverage %** | Variable Count ÷ N × 100, where N is the number of variables. |
| **Weighted Decision Coverage %** | The sum of the fixed weights of the variables marked Yes. |
| **Criticality** | An optional label (Critical / Important / Supporting / Not assessed). It never changes the weighted coverage. |
| **Priority band** | A user-configured threshold set after reviewing the distribution. It controls research attention only. |
| **Entity applicability** | Applicable / Conditional / Not Applicable / Requires Review for one project. It never deletes anything. |
| **Relationship** | Primary entity + attribute + supporting entities + relationship type + context = a meaningful research relationship. |
| **Topic hypothesis** | Primary entity + attribute/relationship + supporting entities + context + research intent. Broad, Medium and Narrow are research depths, not three articles. |
| **Semantic consolidation** | Grouping of overlapping candidates (duplicates, parent-child, sections, geographic duplicates). Similarity is not SERP overlap. |
| **Preliminary search intent** | An AI-estimated intent. It is not validated Google intent. |
| **Manual SERP validation** | Done by the SEO team outside this application. Final article decisions happen only there. |

## Non-negotiable rules and how the application enforces them

1. **Entities are not keywords.** AI instructions forbid keyword-variation entities. Duplicate names are flagged, and the disambiguation dictionary keeps project or brand words (such as "Marina" in "Codename Nagpur Marina") from becoming entities.
2. **Attributes are not entities by default.** Attributes are stored separately (`entity_attributes`). A prompt-discovered concept can be approved explicitly as an attribute, a new entity or a contextual instance.
3. **Entities are not blog topics.** Topics are generated from relationships of several entities. Topics have no per-entity quota, and the AI is told not to create one topic per entity.
4. **Prompts are not topics.** Prompts are preserved verbatim (the text is never editable) and mapped many-to-many to topics, with placement suggestions. Several prompts can map to one topic.
5. **Prompt frequency is not evidence of demand.** No calculation reads prompt counts. Weighting uses only binary variable decisions and fixed weights, and a test proves that adding 50 prompts for an entity leaves its weighting unchanged. Prompt counts appear only as descriptive coverage metrics, with a label saying so.
6. **Weighting sets research attention, not article quantity.** Bands are user-configured and labelled "research attention". Weighted coverage orders which primary entities are explored first in relationship generation, but never sets a quota. A lower-weight entity can still lead a topic.
7. **Approved data cannot be silently modified.** Published libraries are immutable. AI dedup and removal ideas are stored as `entity_suggestions` and need explicit acceptance. AI mappings never overwrite user-reviewed values. Approved topics survive regeneration. Every change is versioned with history and audit entries.
8. **Do not invent SEO evidence.** The app has no volume, traffic or ranking fields, except the **blank** Manual SEO Validation sheet. All topics are labelled unvalidated hypotheses. AI-proposed URLs are discarded unless they come from supplied sources or real search grounding.

## Weighting calculation (deterministic, `src/lib/calc/weighting.ts`)

```
Variable Count             = |{v : mapping(v) = Yes}|
Variable Coverage %        = Variable Count / N × 100
Weighted Decision Coverage = Σ weight(v) for v with mapping(v) = Yes
```

- Unreviewed is **not** treated as No. Results stay *preliminary / incomplete* until every variable is Yes or No.
- The coverage is never normalised per entity, never divided by the sum of applicable weights, never multiplied by the count, and never summed across entities into a topic score. Topics show the primary entity's weight, and supporting entity weights individually.
- The arithmetic uses integer hundredths, so 16 + 12 + 10 + 5 = 43.00 exactly.
- Example (HOABL reference model): Property Title Yes on V1, V4, V6 and V9 gives a count of 4, coverage of 40% and weighted coverage of **43%**. Road Width Yes on V2, V3, V4, V5 and V10 gives a count of 5, coverage of 50% and weighted coverage of **52%**.
- Framework weights must total exactly 100.00% before approval. "Normalise to 100%" rescales them only when the user explicitly clicks it.
- A changed framework creates a new version. Old scores stay attached to the old version.

## Coverage definitions (planning metrics only)

- **Entity Mapping Coverage** = approved entities with all variables reviewed ÷ approved entities.
- **Context Applicability Review Coverage** = entities with reviewed applicability ÷ approved entities.
- **Topic Coverage** = applicable approved entities represented in non-rejected topics ÷ applicable approved entities. It is shown separately as primary-only and as primary-or-supporting.
- **Prompt Mapping Coverage** = mapped prompts ÷ identifiable prompts. Context-dependent and ambiguous prompts are counted separately and excluded from the denominator.

## Workflow gates

| Gate | Enforcement |
| --- | --- |
| Approved business profile before client-specific AI generation | Decision-variable and client-addition generation refuse to run without it. |
| Approved entity set before final weighting | `weighting.approve` refuses. |
| Framework totals 100% and is approved before weighting | Mapping is only possible on the approved version. |
| New entities approved before use | Topics and relationships validate that every entity is `approved`. Rejected candidates are never added. |
| Approved context layer for context-specific topics | `createTopic` rejects them, and the AI is told to produce generic topics only. |
| Approved relationships for topic generation | Topic jobs list only approved relationships. |
| Optional modules can be skipped | Per-project skip flags (prompts, new entity review, context). |
| Upstream changes mark downstream work Outdated | Context and relationship changes flag affected topics. Stages show "Outdated". Nothing regenerates silently. |

## Scope boundary

Version 1 stops at topic hypotheses, preliminary semantic consolidation and structured export. The following are **out of scope** and not implemented: Google SERP extraction or scraping, SEMrush and any SEO metric APIs, search volume research, SERP overlap validation, full content-gap audits, final SEO prioritisation, article writing, publishing, rank or AI-visibility tracking, GSC and GA4, paid ads, and billing.
