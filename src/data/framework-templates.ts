/**
 * Decision-framework templates stored as DATA (not business logic).
 * Loading a template only creates a DRAFT framework version; the user must review and approve it.
 */
export interface FrameworkTemplate {
  key: string;
  name: string;
  industry: string;
  status: "approved_reference" | "illustrative";
  note: string;
  variables: Array<{ code: string; name: string; weight: number; definition: string }>;
}

export const FRAMEWORK_TEMPLATES: FrameworkTemplate[] = [
  {
    key: "real_estate_hoabl_v1",
    name: "Real Estate - HOABL approved reference framework",
    industry: "Real Estate",
    status: "approved_reference",
    note: "Reference model supplied with the P-Entity methodology for land / plot buyers. Load only when explicitly selected.",
    variables: [
      { code: "V1", name: "Legal & Ownership Risk", weight: 16, definition: "Whether the entity materially affects ownership validity, title clarity, disputes, encumbrances or legal ownership rights." },
      { code: "V2", name: "Buildability & Land Use", weight: 14, definition: "Whether the entity materially affects what can be built or done with the land." },
      { code: "V3", name: "Regulatory & Approval Impact", weight: 12, definition: "Whether permissions, zoning, approvals, regulations or development requirements materially relate to the entity." },
      { code: "V4", name: "Due-Diligence Requirement", weight: 12, definition: "Whether the entity should materially be investigated or verified before purchase." },
      { code: "V5", name: "Physical Land Suitability", weight: 10, definition: "Whether the entity affects the physical usability or quality of the land parcel." },
      { code: "V6", name: "Financial Impact", weight: 10, definition: "Whether the entity materially affects purchase cost, valuation, finance, taxation or financial outcomes." },
      { code: "V7", name: "Location & Accessibility", weight: 10, definition: "Whether the entity affects location suitability and accessibility." },
      { code: "V8", name: "Demand & Future Marketability", weight: 7, definition: "Whether the entity materially affects demand, liquidity, resale potential or future market attractiveness." },
      { code: "V9", name: "Transaction & Ownership Process", weight: 5, definition: "Whether the entity affects registration, transfer, documentation, mutation or ownership administration." },
      { code: "V10", name: "Purchase Comparison Utility", weight: 4, definition: "Whether understanding the entity materially helps buyers compare property options." },
    ],
  },
  {
    key: "restaurant_illustrative_v1",
    name: "Restaurant & Dining - illustrative framework",
    industry: "Restaurant and Dining",
    status: "illustrative",
    note: "Illustrative example only. Requires review and approval before use.",
    variables: [
      { code: "V1", name: "Dining Format Fit", weight: 15, definition: "Whether the entity affects whether the dining format (buffet, a la carte, live grill) suits the diner's need." },
      { code: "V2", name: "Food Variety", weight: 14, definition: "Whether the entity affects the range and type of food available." },
      { code: "V3", name: "Occasion Suitability", weight: 13, definition: "Whether the entity affects suitability for a specific occasion (celebration, corporate, family)." },
      { code: "V4", name: "Location Convenience", weight: 12, definition: "Whether the entity affects how convenient the outlet is to reach." },
      { code: "V5", name: "Group Suitability", weight: 10, definition: "Whether the entity affects suitability for groups." },
      { code: "V6", name: "Reservation Convenience", weight: 9, definition: "Whether the entity affects the ease of booking a table." },
      { code: "V7", name: "Timing and Meal Availability", weight: 8, definition: "Whether the entity affects when meals are available (lunch, dinner, timings)." },
      { code: "V8", name: "Dining Experience", weight: 8, definition: "Whether the entity affects the ambience and service experience." },
      { code: "V9", name: "Dietary Suitability", weight: 6, definition: "Whether the entity affects suitability for dietary needs (vegetarian, Jain, allergies)." },
      { code: "V10", name: "Value and Meal Format Comparison", weight: 5, definition: "Whether the entity helps diners compare value across meal formats." },
    ],
  },
];
