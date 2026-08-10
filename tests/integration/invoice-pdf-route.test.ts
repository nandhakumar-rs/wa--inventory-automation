import { execSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";

import { GET } from "@/app/api/invoices/[token]/pdf/route";
import { runSeed } from "@/db/seed/seed";
import { resolveCustomer } from "@/services/customerService";
import { createInvoice } from "@/services/invoiceService";
import { createOrder } from "@/services/orderService";
import { resolveProduct } from "@/services/productService";

let validToken: string;

beforeAll(async () => {
  execSync("npm run db:migrate", { stdio: "inherit" });
  await runSeed();
  await runSeed();

  const customerResult = await resolveCustomer("ABC Interiors");
  const chairResult = await resolveProduct("CHAIR-A");
  if (!customerResult.ok || !chairResult.ok) {
    throw new Error(
      "Seed data was not found — cannot run invoice-pdf-route tests.",
    );
  }

  const orderResult = await createOrder(
    {
      customerId: customerResult.value.id,
      items: [{ productId: chairResult.value.id, quantity: 1 }],
    },
    randomUUID(),
  );
  if (!orderResult.ok) {
    throw new Error("Failed to create order fixture for the PDF route test.");
  }

  const invoiceResult = await createInvoice(orderResult.value.order.id);
  if (!invoiceResult.ok) {
    throw new Error("Failed to create invoice fixture for the PDF route test.");
  }

  validToken = invoiceResult.value.pdfToken;
}, 30_000);

function callGet(token: string): Promise<Response> {
  return GET(new Request(`http://localhost/api/invoices/${token}/pdf`), {
    params: Promise.resolve({ token }),
  });
}

describe("GET /api/invoices/[token]/pdf", () => {
  it("returns a PDF for a valid token", async () => {
    const response = await callGet(validToken);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");

    const body = Buffer.from(await response.arrayBuffer());
    expect(body.subarray(0, 4).toString()).toBe("%PDF");
  });

  it("returns 404 for an unknown but well-formed token", async () => {
    const response = await callGet(randomUUID());

    expect(response.status).toBe(404);
  });

  it("returns 404 for a malformed (empty) token", async () => {
    const response = await callGet("");

    expect(response.status).toBe(404);
  });
});
