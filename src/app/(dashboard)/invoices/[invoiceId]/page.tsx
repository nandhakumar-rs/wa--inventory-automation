import { notFound } from "next/navigation";

import { Button } from "@/components/ui/button";
import { formatPaiseAsInr } from "@/domain/money";
import { getInvoice } from "@/services/invoiceService";

// See (dashboard)/customers/page.tsx for why this must be dynamic.
export const dynamic = "force-dynamic";

export default async function InvoiceDetailPage({
  params,
}: {
  params: Promise<{ invoiceId: string }>;
}) {
  const { invoiceId } = await params;
  const result = await getInvoice(invoiceId);

  if (!result.ok) {
    notFound();
  }

  const invoice = result.value;

  return (
    <div>
      <h1 className="font-heading text-2xl font-semibold">
        {invoice.invoiceNumber}
      </h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {invoice.customerSnapshot.name} —{" "}
        {invoice.createdAt.toLocaleString("en-IN")}
      </p>

      <dl className="mt-6 space-y-1 text-sm">
        <div className="flex gap-2">
          <dt className="w-32 shrink-0 text-muted-foreground">
            Billing address
          </dt>
          <dd>{invoice.customerSnapshot.billingAddress}</dd>
        </div>
        <div className="flex gap-2">
          <dt className="w-32 shrink-0 text-muted-foreground">Phone</dt>
          <dd>{invoice.customerSnapshot.phone}</dd>
        </div>
      </dl>

      <dl className="mt-6 flex w-full max-w-xs flex-col gap-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="tabular-nums">
            {formatPaiseAsInr(invoice.subtotalPaise)}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Tax</dt>
          <dd className="tabular-nums">{formatPaiseAsInr(invoice.taxPaise)}</dd>
        </div>
        <div className="flex justify-between border-t pt-1 font-medium">
          <dt>Total</dt>
          <dd className="tabular-nums">
            {formatPaiseAsInr(invoice.totalPaise)}
          </dd>
        </div>
      </dl>

      {/* Public PDF route keyed by the opaque pdfToken, never the invoice's
          internal id — same route the WhatsApp delivery flow will reuse (V6).
          base-ui's Button composes onto a real element via `render`, not
          Radix's `asChild`. */}
      <Button
        className="mt-6"
        render={
          <a
            href={`/api/invoices/${invoice.pdfToken}/pdf`}
            target="_blank"
            rel="noopener noreferrer"
          >
            View / download PDF
          </a>
        }
      />
    </div>
  );
}
