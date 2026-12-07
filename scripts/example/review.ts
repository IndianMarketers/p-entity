/**
 * The reviewer's decisions for the worked example, made after reading the AI's output.
 * Names refer to what the AI produced (matched case-insensitively).
 */

/** Core concepts the AI did not list, added by the reviewer to the library. */
export const LIBRARY_ADDITIONS = [
  {
    name: "Residential Plot",
    family: "Plots and Plotted Developments",
    definition: "A demarcated piece of land meant for building a house, bought on its own rather than with a built home.",
    attributes: ["Size", "Shape", "Facing", "Corner or non-corner", "Road width in front", "Price"],
    aliases: ["Plot", "Land plot", "Residential land"],
  },
  {
    name: "Plotted Development",
    family: "Plots and Plotted Developments",
    definition: "A project where a developer divides land into approved residential plots with roads, utilities and shared amenities.",
    attributes: ["Layout", "Approvals", "Amenities", "Developer"],
    aliases: ["Plotted project", "Plotted layout"],
  },
  {
    name: "Layout Approval",
    family: "Legal and Regulatory",
    definition: "Approval by the planning authority of a plotted layout: plot boundaries, roads, open spaces and amenities.",
    attributes: ["Approving authority", "Approval number", "Sanctioned plan"],
    aliases: ["Layout sanction", "Approved layout"],
  },
  {
    name: "Booking Amount",
    family: "Transaction Process and Documentation",
    definition: "The first payment that reserves a plot for the buyer before the sale agreement is signed.",
    attributes: ["Amount", "Refund terms", "Receipt"],
    aliases: ["Token amount"],
  },
  {
    name: "NRI Property Purchase Rules",
    family: "Legal and Regulatory",
    definition: "The rules under which Non-Resident Indians may buy residential land in India and pay for it.",
    attributes: ["Eligible property types", "Payment channels", "Documents"],
    aliases: ["NRI land purchase"],
  },
];

/** Business profile fields the reviewer corrected before approving (filled after reading the AI draft). */
export const PROFILE_EDITS: Record<string, unknown> = {
  business_model: "Sells branded residential land plots in planned developments across India, with an end-to-end digital buying process",
  customer_types: ["First-time plot buyers planning a future home", "Land investors looking for long-term value", "NRIs buying land in India remotely"],
  decision_scope: "Choosing which residential plot to buy (or whether to buy land at all): legal safety, approvals, what can be built, location and connectivity, total cost and financing, developer reliability and future value",
  // both items the AI flagged were answered by the reviewer above
  requires_review: [],
};

/** Notes passed to the decision-factor step. */
export const FRAMEWORK_NOTES =
  "The decision is: which residential plot to buy (or whether to buy land at all), for buyers in India. Factors must be things the buyer weighs, e.g. legal safety of the title and approvals, what can be built, location and connectivity, total cost and financing, the developer's reliability, resale and future value.";

/** Entities left out of this client's set, with the reason shown in the app. */
export const ENTITY_EXCLUSIONS: Record<string, string> = {
  "Escrow Account": "Not a standard step when buying a plot in India.",
  "Lease Agreement": "About renting land, not buying a plot.",
  "Rental Yield Estimation": "Plots are rarely rented out; not part of this buyer's decision.",
  "Risk Assessment Matrix": "An analyst's tool, not something a plot buyer deals with.",
  "Regulatory Change Tracker": "An analyst's tool, not something a plot buyer deals with.",
  "Macro-Economic Indicator Impact": "Too broad for a buyer; the useful part is covered by Appreciation Forecast.",
  "Infrastructure Projects (Smart City Initiatives)": "Same concept as Future Development Plans.",
  "Soil Type": "Same concept as Soil Type Classification.",
  "Zoning Category": "Same concept as Land Use Zoning.",
  "Land Value Index": "For buyers this is the same as Price per Square Foot.",
  "Possession Transfer Process": "Same concept as Possession Transfer.",
  "Development Agreement": "Signed between a landowner and a developer, not by the plot buyer.",
  "Parking Allocation": "A plot has its own parking space; not a decision point for plot buyers.",
};

/** Definitions the reviewer corrected (the AI's wording was not accurate enough). */
export const ENTITY_EDITS: Record<string, { definition: string }> = {
  "Tax Deduction on Home Loan Interest": {
    definition: "Income-tax deduction on interest paid on a home loan. Whether and when it applies to a loan taken for a plot is a common buyer question.",
  },
};

/** Decisions on the new concepts the AI found in the questions. */
export const CANDIDATE_DECISIONS: Record<string, { action: "approve_entity" | "map_existing" | "reject"; mapTo?: string; note: string; definition?: string }> = {
  "Home Loan": {
    action: "approve_entity",
    note: "Buyers who plan to build on the plot ask about it; banks treat it differently from a plot loan.",
    definition: "A bank loan to buy a ready home or to build a house; for land it usually applies only as a combined plot-plus-construction loan.",
  },
  "Flat Investment": { action: "reject", note: "Only asked as a comparison; covered by Comparative Investment Return." },
  "Gold Investment": { action: "reject", note: "Only asked as a comparison; covered by Comparative Investment Return." },
};

/** Local context items the reviewer turned down (name -> reason). Filled in after reading the AI output. */
export const CONTEXT_REJECTIONS: Record<string, string> = {};

/** Applicability corrections for Nagpur (entity name -> decision). */
export const APPLICABILITY_FIXES: Record<string, { applicability: "applicable" | "conditional" | "not_applicable"; reason: string }> = {
  "Layout Approval": { applicability: "applicable", reason: "Every plotted layout around Nagpur needs NMRDA / NIT approval; buyers ask how to check it." },
  "Plot Ownership Type": { applicability: "applicable", reason: "Freehold vs leasehold is a basic question for any plot buyer." },
  "Facing Direction": { applicability: "applicable", reason: "Buyers ask which facing is best (Vastu) before choosing a plot." },
  "Capital Gains Tax on Land Sale": { applicability: "applicable", reason: "Investors ask about tax on resale; explain the rules in general terms without giving personal tax advice." },
};

/** Local items the reviewer added, each backed by a source the reviewer read. */
export const CONTEXT_ADDITIONS: Array<{ name: string; entity: string; contextType: string; relationship: string; sourceUrl: string; excerpt: string; fromClientWebsite?: string }> = [
  {
    name: "MahaRERA (Maharashtra Real Estate Regulatory Authority)",
    entity: "RERA Registration",
    contextType: "custom",
    relationship: "The authority where plotted projects in Nagpur must be registered; buyers check the registration number on its website.",
    sourceUrl: "https://en.wikipedia.org/wiki/Real_Estate_(Regulation_and_Development)_Act,_2016",
    excerpt: "The RERA Act requires each state to set up a real estate regulatory authority; projects must be registered before they are marketed or sold.",
  },
  {
    name: "Nagpur Marina (HOABL)",
    entity: "Plotted Development",
    contextType: "product",
    relationship: "HOABL's plotted development in Nagpur, the project this content supports.",
    sourceUrl: "https://www.hoabl.com",
    excerpt: "",
    fromClientWebsite: "Marina",
  },
];
/** Relationships the reviewer turned down: matched by an entity in it, optionally a second entity and/or words in the description. */
export const RELATIONSHIP_REJECTIONS: Array<{ entity: string; with?: string; contains?: string; reason: string }> = [
  { entity: "Residential Plot", with: "Facing Direction", contains: "evaluating a residential plot involves", reason: "A grab-bag of four unrelated things, not one customer question." },
  { entity: "Possession Transfer", with: "Occupancy Certificate", reason: "An Occupancy Certificate is for a built house; handing over a vacant plot does not need one." },
];

/** Words that mark a topic the reviewer rejects (e.g. promises of returns). */
export const TOPIC_REJECTIONS: string[] = ["guaranteed return", "assured return", "guaranteed appreciation", "guard staffing",
  // overlaps the lexical grouping missed: same question as another topic
  "booking amount for a nagpur plot and is it refundable", // = "How much booking amount should you pay for a plot and is it refundable?"
  "how down payment and emi options differ", // = "What is the difference between a plot loan and a home loan?"
];
/** Topics the AI quality check flagged as off-brief, reworded by the reviewer. */
export const TOPIC_REWRITES: Array<{ match: string; narrow: string }> = [
  // asked for an "expected appreciation rate" - reads like a return promise, which the client's brief forbids
  { match: "expected market appreciation rate", narrow: "What drives residential plot prices near the Samruddhi Mahamarg in Nagpur?" },
];

/**
 * Reviewer decisions on the AI duplicate check, matched by the topics in a group (narrow-topic text).
 * Default: same question -> merge, sub-question -> sub-topic, shared theme -> keep apart.
 */
export const DUPLICATE_KEEP_APART: string[][] = [
  // FSI basics vs the local maximum - different searches, both worth an article
  ["what is fsi and how does it determine", "maximum fsi allowed"],
  // registering the deed and transferring ownership are separate steps people search separately
  ["register a plot sale deed", "transfer of ownership"],
];
/** Groups the AI called "shared theme" that are really one question: merged under the given title. */
export const DUPLICATE_MERGE: Array<{ topics: string[]; narrow: string }> = [
  { topics: ["water supply scheme", "water and electricity availability"], narrow: "How to check water and electricity supply before buying a plot in Nagpur" },
];
