import { notFound } from "next/navigation";

import { AutoRefresh } from "@/components/auto-refresh";
import { Badge } from "@/components/ui/badge";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBpsAsPercent, formatPaiseAsInr } from "@/domain/money";
import { getOrderForDashboard } from "@/services/orderService";

// See (dashboard)/customers/page.tsx for why this must be dynamic — a
// dynamic segment with a data-dependent notFound() also can't be safely
// static by default anyway, but this makes the intent explicit.
export const dynamic = "force-dynamic";

export default async function OrderDetailPage({
  params,
}: {
  params: Promise<{ orderId: string }>;
}) {
  const { orderId } = await params;
  const result = await getOrderForDashboard(orderId);

  if (!result.ok) {
    notFound();
  }

  const { order, items, customerName } = result.value;

  return (
    <div>
      <AutoRefresh />
      <div className="flex flex-wrap items-center gap-3">
        <h1 className="font-heading text-2xl font-semibold">
          {order.orderNumber}
        </h1>
        <Badge variant="default">{order.status}</Badge>
      </div>
      <p className="mt-1 text-sm text-muted-foreground">
        {customerName} — {order.createdAt.toLocaleString("en-IN")}
      </p>

      <Table className="mt-6">
        <TableHeader>
          <TableRow>
            <TableHead>SKU</TableHead>
            <TableHead>Product</TableHead>
            <TableHead className="text-right">Qty</TableHead>
            <TableHead className="text-right">Unit price</TableHead>
            <TableHead className="text-right">Tax rate</TableHead>
            <TableHead className="text-right">Line total</TableHead>
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id}>
              <TableCell className="font-mono text-xs">
                {item.skuSnapshot}
              </TableCell>
              <TableCell>{item.nameSnapshot}</TableCell>
              <TableCell className="text-right tabular-nums">
                {item.quantity}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatPaiseAsInr(item.unitPricePaise)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatBpsAsPercent(item.taxRateBps)}
              </TableCell>
              <TableCell className="text-right tabular-nums">
                {formatPaiseAsInr(item.totalPaise)}
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>

      <dl className="mt-6 ml-auto flex w-full max-w-xs flex-col gap-1 text-sm">
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Subtotal</dt>
          <dd className="tabular-nums">
            {formatPaiseAsInr(order.subtotalPaise)}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Discount</dt>
          <dd className="tabular-nums">
            {formatPaiseAsInr(order.discountPaise)}
          </dd>
        </div>
        <div className="flex justify-between">
          <dt className="text-muted-foreground">Tax</dt>
          <dd className="tabular-nums">{formatPaiseAsInr(order.taxPaise)}</dd>
        </div>
        <div className="flex justify-between border-t pt-1 font-medium">
          <dt>Total</dt>
          <dd className="tabular-nums">{formatPaiseAsInr(order.totalPaise)}</dd>
        </div>
      </dl>
    </div>
  );
}
