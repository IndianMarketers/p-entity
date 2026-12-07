/**
 * What a person types into the app for the worked example. Everything else in the example
 * (profile, entities, factors, scores, relationships, topics) is produced by the app's AI steps
 * from these inputs and then reviewed.
 */
export const EXAMPLE_LIBRARY = {
  name: "Residential Land & Plots (Example)",
  description:
    "Market: India. Concepts a person deals with when buying residential land or a plot in India - from plotted developments and land as an investment to legal and approval checks (RERA, land records, NA conversion), buildability, location, pricing, plot loans, stamp duty and registration, and owning the plot afterwards.",
  /** Families the reviewer added after reading the AI's proposal. */
  addFamilies: [
    {
      name: "Plots and Plotted Developments",
      description: "The product itself: residential plots, plotted and gated developments, the developer, layout and amenities, and plot features buyers compare.",
    },
  ],
  notes: "Market: India. Scope: buying residential plots and land in India (plotted developments, land as an investment, legal and approval checks, buildability, location and infrastructure, pricing, financing, registration and ownership after purchase).",
};

export const EXAMPLE_CLIENT = {
  name: "HOABL (Example)",
  websiteUrl: "https://www.hoabl.com",
  industryLabel: "Real Estate",
  primaryOfferings: "Branded residential land and plots in planned plotted developments",
  businessObjective: "Be the source plot and land buyers trust while they research, so they enquire about HOABL's plots",
  targetAudience: "Not yet defined",
  subIndustry: "Plotted development",
  businessDescription: "",
  geographicMarket: "India",
  primaryLanguage: "English",
  country: "India",
  targetPageTypes: "City pages, project pages",
  businessPriorities: "",
  excludedOfferings: "",
  contentRestrictions: "No guaranteed-return or assured-appreciation claims. No legal advice presented as certain for a specific property.",
  competitorInfo: "",
  additionalInstructions: "Worked example for showing the full P-Entity workflow.",
};

export const EXAMPLE_PROJECT = {
  name: "Nagpur",
  projectType: "geography" as const,
  description: "Research framework for people buying residential plots or land in and around Nagpur.",
  country: "India",
  state: "Maharashtra",
  city: "Nagpur",
  locality: "",
  productCategory: "Residential plots",
  serviceCategory: "",
  audienceType: "",
  useCase: "",
  targetUrl: "https://www.hoabl.com",
  businessPriorities: "",
  existingResearch: "",
};

/** Name parts that are project names, not concepts (kept out of the entity list). */
export const EXAMPLE_DICTIONARY = [
  { term: "Nagpur Marina", treatment: "project_name" as const, note: "HOABL project name. The word 'Marina' is not marina infrastructure." },
  { term: "Codename Nagpur N.O.W.", treatment: "project_name" as const, note: "HOABL project name." },
];

/** Questions people ask (in the style of a keyword / People-Also-Ask export). Kept word for word. */
export const EXAMPLE_PROMPTS: Array<[keyword: string, prompt: string, location: string]> = [
  ["buy plot nagpur", "What should I check before buying a plot in Nagpur?", "Nagpur"],
  ["na plot meaning", "What is an NA plot and why does it matter?", ""],
  ["nmrda approved plots", "How do I know if a plot is NMRDA approved?", "Nagpur"],
  ["rera plot check", "How to check if a plotted project is RERA registered in Maharashtra?", "Maharashtra"],
  ["7/12 extract", "What is a 7/12 extract and how do I read it?", "Maharashtra"],
  ["clear title land", "How do I verify that land has a clear title?", ""],
  ["encumbrance certificate plot", "Do I need an encumbrance certificate to buy a plot?", ""],
  ["plot vs flat investment", "Is buying a plot better than buying a flat as an investment?", ""],
  ["land vs gold", "Is land a better investment than gold?", ""],
  ["plot price nagpur", "What is the price of a 1,000 sq ft plot in Nagpur?", "Nagpur"],
  ["best areas plots nagpur", "Which areas in Nagpur are good for buying plots?", "Nagpur"],
  ["mihan plots", "Is it a good idea to buy a plot near MIHAN?", "Nagpur"],
  ["samruddhi mahamarg land", "How does the Samruddhi Mahamarg affect land prices near Nagpur?", "Nagpur"],
  ["plot loan", "Can I get a home loan to buy a plot?", ""],
  ["plot loan vs home loan", "What is the difference between a plot loan and a home loan?", ""],
  ["stamp duty plot maharashtra", "How much stamp duty do I pay on a plot in Maharashtra?", "Maharashtra"],
  ["plot registration process", "What is the process to register a plot after buying it?", ""],
  ["fsi plot", "What is FSI and how much can I build on my plot?", ""],
  ["road width plot", "Why does the road width in front of a plot matter?", ""],
  ["corner plot", "Are corner plots worth the extra price?", ""],
  ["plot facing vastu", "Which plot facing is best for a house?", ""],
  ["gated plotted community", "What are the benefits of buying a plot in a gated plotted community?", ""],
  ["nri buy land india", "Can an NRI buy residential land in India?", ""],
  ["plot resale", "How easy is it to resell a plot later?", ""],
  ["capital gains tax land", "How is capital gains tax calculated when I sell land?", ""],
  ["plot maintenance", "Who maintains the roads and amenities in a plotted development?", ""],
  ["build house later", "Is there a time limit to start construction on a plot I buy?", ""],
  ["nagpur marina plots", "Nagpur Marina plot price and location.", "Nagpur"],
  ["", "Tell me more about the second option.", ""],
  ["plot booking amount", "How much is the booking amount for a plot and is it refundable?", ""],
];

/** Public pages used as sources for named local context (cited, not assumed). */
export const EXAMPLE_SOURCES = [
  "https://en.wikipedia.org/wiki/Multi-modal_International_Cargo_Hub_and_Airport_at_Nagpur",
  "https://en.wikipedia.org/wiki/Maharashtra_Samruddhi_Mahamarg",
  "https://en.wikipedia.org/wiki/Nagpur_Metro",
  "https://en.wikipedia.org/wiki/Dr._Babasaheb_Ambedkar_International_Airport",
];
