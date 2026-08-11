import { randomUUID } from "node:crypto";
import { expect, test } from "@playwright/test";

import { resolveCustomer } from "../../src/services/customerService";
import { createInvoice } from "../../src/services/invoiceService";
import { createOrder } from "../../src/services/orderService";
import { resolveProduct } from "../../src/services/productService";

// Scoped tightly to PRD's V5 exit check rather than exhaustively covering
// every page (CLAUDE.md §7's "smallest test layer that proves the
// behaviour"): simulator-created records appear automatically; totals/
// details are correct; invoice PDFs open; mobile/desktop and keyboard
// checks pass. Test setup calls the same services the CLI simulator/agent
// use (not the dashboard UI) to create records — proving the dashboard
// reflects records created by a genuinely separate process, which is
// exactly what "without a manual refresh" needs to demonstrate.
async function seedOrder(quantity: number) {
  const customer = await resolveCustomer("ABC Interiors");
  const product = await resolveProduct("CHAIR-A");
  if (!customer.ok || !product.ok) {
    throw new Error("Seed data missing — cannot run dashboard e2e tests.");
  }

  const order = await createOrder(
    {
      customerId: customer.value.id,
      items: [{ productId: product.value.id, quantity }],
    },
    randomUUID(),
  );
  if (!order.ok) {
    throw new Error(`createOrder failed: ${order.error.code}`);
  }

  return order.value;
}

test("a record created by a separate process appears in the dashboard without a manual reload", async ({
  page,
}) => {
  await page.goto("/orders");

  const { order } = await seedOrder(1);

  // No page.reload() here — only <AutoRefresh />'s own 5s router.refresh()
  // should be what surfaces the new row. Poll rather than a fixed sleep, but
  // never call reload/goto ourselves.
  await expect(page.getByText(order.orderNumber)).toBeVisible({
    timeout: 10_000,
  });
});

test("order detail page shows the correct totals", async ({ page }) => {
  const { order } = await seedOrder(3);

  await page.goto(`/orders/${order.id}`);

  await expect(
    page.getByRole("heading", { name: order.orderNumber }),
  ).toBeVisible();
  await expect(page.getByText("₹12,000.00")).toBeVisible(); // subtotal: 3 × ₹4,000
  // With one line item, the line total equals the order total, so
  // "₹14,160.00" legitimately appears twice (the item row and the summary)
  // — scope to the summary <dl>, the last occurrence in DOM order.
  await expect(page.getByText("₹14,160.00").last()).toBeVisible();
});

test("invoice PDF link produces a real, valid PDF", async ({
  page,
  request,
}) => {
  const { order } = await seedOrder(1);
  const invoiceResult = await createInvoice(order.id);
  if (!invoiceResult.ok) {
    throw new Error(`createInvoice failed: ${invoiceResult.error.code}`);
  }

  await page.goto(`/invoices/${invoiceResult.value.id}`);

  const pdfLink = page.getByRole("link", { name: "View / download PDF" });
  await expect(pdfLink).toBeVisible();
  const href = await pdfLink.getAttribute("href");
  expect(href).toContain(`/api/invoices/${invoiceResult.value.pdfToken}/pdf`);

  const response = await request.get(href!);
  expect(response.status()).toBe(200);
  expect(response.headers()["content-type"]).toBe("application/pdf");
  const body = await response.body();
  expect(body.subarray(0, 5).toString("latin1")).toBe("%PDF-");
});

test("keyboard navigation reaches the nav and an order link", async ({
  page,
}) => {
  await seedOrder(1);
  await page.goto("/orders");
  // Tabbing before the client has hydrated can land on stale/pre-hydration
  // focus targets — wait for the page to settle first.
  await page.waitForLoadState("networkidle");

  // Tab from the top of the document until an Orders-section element has
  // focus — proves the nav and table links are keyboard-reachable, not
  // just clickable (CLAUDE.md: keyboard accessible navigation/actions).
  // page.evaluate reads document.activeElement directly and returns
  // immediately — a Playwright locator like page.locator(":focus") has
  // auto-waiting behavior that can hang for a full test timeout on a step
  // where focus doesn't happen to match anything resolvable.
  let reachedOrdersLink = false;
  for (let i = 0; i < 15; i++) {
    await page.keyboard.press("Tab");
    const text = await page.evaluate(
      () => document.activeElement?.textContent ?? null,
    );
    if (text?.startsWith("ORD-")) {
      reachedOrdersLink = true;
      break;
    }
  }
  expect(reachedOrdersLink).toBe(true);
});

test("renders usably at a mobile viewport width", async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 667 });
  await seedOrder(1);
  await page.goto("/orders");

  await expect(page.getByRole("navigation", { name: "Main" })).toBeVisible();
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();

  // No horizontal overflow — the page body should never be wider than the
  // viewport (Artifact/dashboard responsive-layout discipline).
  const bodyScrollWidth = await page.evaluate(
    () => document.documentElement.scrollWidth,
  );
  expect(bodyScrollWidth).toBeLessThanOrEqual(375);
});
