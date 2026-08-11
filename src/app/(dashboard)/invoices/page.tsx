import Link from "next/link";

import { AutoRefresh } from "@/components/auto-refresh";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatPaiseAsInr } from "@/domain/money";
import { listInvoices } from "@/services/invoiceService";

// See (dashboard)/customers/page.tsx for why this must be dynamic, not
// statically prerendered.
export const dynamic = "force-dynamic";

export default async function InvoicesPage() {
  const invoices = await listInvoices();

  return (
    <div>
      <AutoRefresh />
      <h1 className="font-heading text-2xl font-semibold">Invoices</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {invoices.length} {invoices.length === 1 ? "invoice" : "invoices"}{" "}
        generated.
      </p>

      {invoices.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">No invoices yet.</p>
      ) : (
        <Table className="mt-6">
          <TableHeader>
            <TableRow>
              <TableHead>Invoice</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {invoices.map((invoice) => (
              <TableRow key={invoice.id}>
                <TableCell className="font-medium">
                  <Link
                    href={`/invoices/${invoice.id}`}
                    className="underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {invoice.invoiceNumber}
                  </Link>
                </TableCell>
                <TableCell>{invoice.customerSnapshot.name}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatPaiseAsInr(invoice.totalPaise)}
                </TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums">
                  {invoice.createdAt.toLocaleDateString("en-IN")}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
