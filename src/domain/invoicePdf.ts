import PDFDocument from "pdfkit";

import type { CustomerSnapshot } from "@/db/schema";

// Synthetic seller identity — single-tenant prototype, PRD explicitly
// excludes multi-tenancy, so this is a constant, not a database table.
export const SELLER_PROFILE = {
  name: "Fictional Furniture Co. (Demo)",
  gstin: "29ABCDE1234F1Z5",
  address: "88 Industrial Layout, Bengaluru, KA 560058 (demo)",
} as const;

export type InvoicePdfLineItem = {
  nameSnapshot: string;
  skuSnapshot: string;
  quantity: number;
  unitPricePaise: number;
  taxRateBps: number;
  subtotalPaise: number;
  taxPaise: number;
  totalPaise: number;
};

export type InvoicePdfInput = {
  invoiceNumber: string;
  // Printed so the document can be traced back to the order it bills.
  orderNumber: string;
  createdAt: Date;
  customerSnapshot: CustomerSnapshot;
  subtotalPaise: number;
  discountPaise: number;
  taxPaise: number;
  totalPaise: number;
  items: readonly InvoicePdfLineItem[];
};

// Presentation-only formatting (divide paise by 100 for display) — not a
// business calculation. Every figure here arrives already computed by
// domain/money.ts at order-creation time; this function only renders it.
function formatPaise(paise: number): string {
  const rupees = paise / 100;
  return `Rs. ${rupees.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
}

// Column widths are sized generously for the longest realistic value
// ("Rs. 99,120.00" or similar) at 9pt Helvetica, and sum to the page's
// printable width (A4 minus 50pt margins each side = 495pt) so nothing
// wraps or overlaps the next row. Every text() call below passes an
// explicit `width` for this reason — pdfkit wraps by default once text
// exceeds its box, and an earlier draft of this file did not set widths on
// the numeric columns, which silently wrapped and overlapped the totals
// block (caught by the Step 5 manual visual check, not by any automated
// test — pdf-parse's text extraction doesn't detect visual overlap).
const COLUMN = {
  name: { x: 50, width: 185 },
  qty: { x: 235, width: 35 },
  unitPrice: { x: 270, width: 90 },
  tax: { x: 360, width: 85 },
  total: { x: 445, width: 95 },
} as const;
const TABLE_RIGHT_EDGE = COLUMN.total.x + COLUMN.total.width;
const ROW_HEIGHT = 20;

// Pure: no DbClient, no repository imports, no I/O beyond building the PDF
// byte stream in memory. Given the same input, always produces the same
// document.
export async function renderInvoicePdf(
  input: InvoicePdfInput,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks: Buffer[] = [];

    doc.on("data", (chunk: Buffer) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc
      .fontSize(18)
      .text(SELLER_PROFILE.name, { continued: false })
      .fontSize(9)
      .text(SELLER_PROFILE.address)
      .text(`GSTIN: ${SELLER_PROFILE.gstin}`)
      .moveDown(1);

    doc
      .fontSize(14)
      .text("TAX INVOICE", { align: "right" })
      .fontSize(10)
      .text(`Invoice No: ${input.invoiceNumber}`, { align: "right" })
      .text(`Order No: ${input.orderNumber}`, { align: "right" })
      .text(`Date: ${input.createdAt.toISOString().slice(0, 10)}`, {
        align: "right",
      })
      .moveDown(1);

    doc
      .fontSize(11)
      .text("Bill To:")
      .fontSize(10)
      .text(input.customerSnapshot.name)
      .text(input.customerSnapshot.billingAddress)
      .text(input.customerSnapshot.phone)
      .moveDown(1.5);

    const tableTop = doc.y;
    doc.fontSize(9).font("Helvetica-Bold");
    doc.text("Item", COLUMN.name.x, tableTop, { width: COLUMN.name.width });
    doc.text("Qty", COLUMN.qty.x, tableTop, {
      width: COLUMN.qty.width,
      align: "right",
    });
    doc.text("Unit Price", COLUMN.unitPrice.x, tableTop, {
      width: COLUMN.unitPrice.width,
      align: "right",
    });
    doc.text("Tax", COLUMN.tax.x, tableTop, {
      width: COLUMN.tax.width,
      align: "right",
    });
    doc.text("Total", COLUMN.total.x, tableTop, {
      width: COLUMN.total.width,
      align: "right",
    });
    doc
      .moveTo(COLUMN.name.x, tableTop + 14)
      .lineTo(TABLE_RIGHT_EDGE, tableTop + 14)
      .stroke();

    doc.font("Helvetica");
    let rowY = tableTop + 20;
    for (const item of input.items) {
      doc.text(
        `${item.nameSnapshot} (${item.skuSnapshot})`,
        COLUMN.name.x,
        rowY,
        { width: COLUMN.name.width, lineBreak: false, ellipsis: true },
      );
      doc.text(String(item.quantity), COLUMN.qty.x, rowY, {
        width: COLUMN.qty.width,
        align: "right",
      });
      doc.text(formatPaise(item.unitPricePaise), COLUMN.unitPrice.x, rowY, {
        width: COLUMN.unitPrice.width,
        align: "right",
        lineBreak: false,
      });
      doc.text(formatPaise(item.taxPaise), COLUMN.tax.x, rowY, {
        width: COLUMN.tax.width,
        align: "right",
        lineBreak: false,
      });
      doc.text(formatPaise(item.totalPaise), COLUMN.total.x, rowY, {
        width: COLUMN.total.width,
        align: "right",
        lineBreak: false,
      });
      rowY += ROW_HEIGHT;
    }

    doc
      .moveTo(COLUMN.name.x, rowY + 5)
      .lineTo(TABLE_RIGHT_EDGE, rowY + 5)
      .stroke();

    const totalLineOptions = {
      width: COLUMN.total.width,
      align: "right" as const,
      lineBreak: false,
    };
    let totalsY = rowY + 15;
    doc.fontSize(10);
    doc.text("Subtotal:", COLUMN.tax.x, totalsY, {
      width: COLUMN.tax.width,
      align: "right",
    });
    doc.text(
      formatPaise(input.subtotalPaise),
      COLUMN.total.x,
      totalsY,
      totalLineOptions,
    );
    // Only when non-zero, so undiscounted invoices are unchanged. Without
    // this row a discounted invoice reads as wrong: subtotal + tax would
    // not equal the printed total. See ADR-0011.
    if (input.discountPaise > 0) {
      totalsY += ROW_HEIGHT;
      doc.text("Discount:", COLUMN.tax.x, totalsY, {
        width: COLUMN.tax.width,
        align: "right",
      });
      doc.text(
        `- ${formatPaise(input.discountPaise)}`,
        COLUMN.total.x,
        totalsY,
        totalLineOptions,
      );
    }

    totalsY += ROW_HEIGHT;
    doc.text("Tax:", COLUMN.tax.x, totalsY, {
      width: COLUMN.tax.width,
      align: "right",
    });
    doc.text(
      formatPaise(input.taxPaise),
      COLUMN.total.x,
      totalsY,
      totalLineOptions,
    );
    totalsY += ROW_HEIGHT;
    doc.font("Helvetica-Bold");
    doc.text("Total:", COLUMN.tax.x, totalsY, {
      width: COLUMN.tax.width,
      align: "right",
    });
    doc.text(
      formatPaise(input.totalPaise),
      COLUMN.total.x,
      totalsY,
      totalLineOptions,
    );

    doc.end();
  });
}
