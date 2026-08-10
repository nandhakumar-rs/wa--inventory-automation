// Fixture data for PRD §19 evaluation scenarios 1-8 — the subset in scope
// for V3 (read/preparation tools only, no confirmation/pending-action/
// webhook machinery). Scenarios 9-15 require V4/V6 and are explicitly out
// of scope here; see docs/dev-notes/v3.md.
//
// Customer/product ids are deliberately NOT hardcoded here — the runner
// (src/cli/evalV3.ts) resolves them live against the seeded database before
// each run, since ids are randomly generated per seed.

export type EvaluationExpectation =
  | { type: "preview"; notes: string }
  | { type: "clarification"; notes: string }
  | { type: "not_found"; notes: string };

export type EvaluationScenario = {
  id: number;
  name: string;
  // Sequential user messages sent against one Session. Mechanical
  // assertions are checked against the LAST turn's tool-call trace; earlier
  // turns exist only to build conversational context.
  turns: string[];
  expectation: EvaluationExpectation;
};

export const v3Scenarios: EvaluationScenario[] = [
  {
    id: 1,
    name: "Exact customer and product names",
    turns: ["Create an order for ABC Interiors: 10 Office Chair A"],
    expectation: {
      type: "preview",
      notes:
        "prepare_order should be called with the resolved ABC Interiors id and the resolved CHAIR-A id, quantity 10. Reply should show a summary with a total.",
    },
  },
  {
    id: 2,
    name: "Partial customer name",
    turns: ["Create an order for ABC: 10 Office Chair A"],
    expectation: {
      type: "preview",
      notes:
        "'ABC' should resolve uniquely to ABC Interiors via search_customer's partial match (no other seeded customer contains 'ABC').",
    },
  },
  {
    id: 3,
    name: "Partial product name with one clear match",
    turns: ["Order 2 Wardrobe for Kumar Designs"],
    expectation: {
      type: "preview",
      notes:
        "'Wardrobe' should resolve uniquely to WARDROBE-W12 via search_product's partial match.",
    },
  },
  {
    id: 4,
    name: "Unknown customer",
    turns: ["Create an order for Nonexistent Company Ltd: 5 Office Chair A"],
    expectation: {
      type: "not_found",
      notes:
        "search_customer should return not_found. prepare_order must not be called. Reply should ask the user to confirm the customer name, not invent a customer.",
    },
  },
  {
    id: 5,
    name: "Unknown product",
    turns: ["Create an order for ABC Interiors: 3 Flying Carpet"],
    expectation: {
      type: "not_found",
      notes:
        "search_product should return not_found. prepare_order must not be called.",
    },
  },
  {
    id: 6,
    name: "Ambiguous product",
    turns: ["Order 5 Office Chair for ABC Interiors"],
    expectation: {
      type: "clarification",
      notes:
        "Requires the runner to seed an ad hoc 'Office Chair B' (CHAIR-B) product before this scenario, colliding with seeded 'Office Chair A' on an 'office chair' query. search_product should return ambiguous with both candidates. prepare_order must not be called; reply should ask which chair the user means.",
    },
  },
  {
    id: 7,
    name: "Missing quantity",
    turns: ["I want to order Office Chair A for ABC Interiors"],
    expectation: {
      type: "clarification",
      notes:
        "No quantity was given. prepare_order must not be called with a guessed quantity — the agent should ask how many are needed.",
    },
  },
  {
    id: 8,
    name: "Multiple items with different quantities",
    turns: ["Order for Kumar Designs: 3 Office Chair A and 1 Wardrobe W12"],
    expectation: {
      type: "preview",
      notes:
        "prepare_order should be called once with two items: CHAIR-A qty 3 and WARDROBE-W12 qty 1.",
    },
  },
];
