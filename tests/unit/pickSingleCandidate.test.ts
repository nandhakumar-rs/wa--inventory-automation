import { describe, expect, it } from "vitest";

import { pickSingleCandidate } from "@/domain/errors";

describe("pickSingleCandidate", () => {
  it("returns not_found error when there are zero candidates", () => {
    const result = pickSingleCandidate(
      [],
      "CUSTOMER_NOT_FOUND",
      "CUSTOMER_AMBIGUOUS",
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CUSTOMER_NOT_FOUND");
    }
  });

  it("returns the single candidate when there is exactly one", () => {
    const result = pickSingleCandidate(
      ["only"],
      "CUSTOMER_NOT_FOUND",
      "CUSTOMER_AMBIGUOUS",
    );

    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value).toBe("only");
    }
  });

  it("returns ambiguous error with all candidates in details when there are 2+", () => {
    const result = pickSingleCandidate(
      ["a", "b"],
      "CUSTOMER_NOT_FOUND",
      "CUSTOMER_AMBIGUOUS",
    );

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.code).toBe("CUSTOMER_AMBIGUOUS");
      expect(result.error.details).toEqual({ candidates: ["a", "b"] });
    }
  });
});
