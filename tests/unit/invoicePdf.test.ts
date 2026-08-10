import { PDFParse } from "pdf-parse";
import { describe, expect, it } from "vitest";

import { renderInvoicePdf, type InvoicePdfInput } from "@/domain/invoicePdf";

const fixture: InvoicePdfInput = {
  invoiceNumber: "INV-1000",
  createdAt: new Date("2026-08-10T00:00:00.000Z"),
  customerSnapshot: {
    name: "ABC Interiors",
    phone: "9876543210",
    billingAddress: "12 MG Road, Bengaluru",
  },
  subtotalPaise: 8_400_000,
  taxPaise: 1_512_000,
  totalPaise: 9_912_000,
  items: [
    {
      nameSnapshot: "Office Chair A",
      skuSnapshot: "CHAIR-A",
      quantity: 10,
      unitPricePaise: 400_000,
      taxRateBps: 1_800,
      subtotalPaise: 4_000_000,
      taxPaise: 720_000,
      totalPaise: 4_720_000,
    },
    {
      nameSnapshot: "Conference Table B",
      skuSnapshot: "TABLE-B",
      quantity: 2,
      unitPricePaise: 2_200_000,
      taxRateBps: 1_800,
      subtotalPaise: 4_400_000,
      taxPaise: 792_000,
      totalPaise: 5_192_000,
    },
  ],
};

async function extractText(pdf: Buffer): Promise<string> {
  const parser = new PDFParse({ data: pdf });
  try {
    const result = await parser.getText();
    return result.text;
  } finally {
    await parser.destroy();
  }
}

describe("renderInvoicePdf", () => {
  it("produces a buffer starting with the PDF magic bytes", async () => {
    const pdf = await renderInvoicePdf(fixture);

    expect(pdf.subarray(0, 4).toString()).toBe("%PDF");
    expect(pdf.byteLength).toBeGreaterThan(0);
  });

  it("includes the invoice number, customer, line items, and totals in the extracted text", async () => {
    const pdf = await renderInvoicePdf(fixture);
    const text = await extractText(pdf);

    expect(text).toContain("INV-1000");
    expect(text).toContain("ABC Interiors");
    expect(text).toContain("Office Chair A");
    expect(text).toContain("CHAIR-A");
    expect(text).toContain("Conference Table B");
    expect(text).toContain("TABLE-B");
    // Rs. 84,000.00 / Rs. 15,120.00 / Rs. 99,120.00 — the PRD's own worked example.
    expect(text).toContain("84,000.00");
    expect(text).toContain("15,120.00");
    expect(text).toContain("99,120.00");
  });

  it("does not drop any line item with a multi-item fixture", async () => {
    const pdf = await renderInvoicePdf(fixture);
    const text = await extractText(pdf);

    for (const item of fixture.items) {
      expect(text).toContain(item.skuSnapshot);
    }
  });
});
