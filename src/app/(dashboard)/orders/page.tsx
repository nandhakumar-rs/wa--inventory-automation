import Link from "next/link";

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
import { formatPaiseAsInr } from "@/domain/money";
import { listOrders } from "@/services/orderService";

// See customers/page.tsx for why this must be dynamic, not statically
// prerendered.
export const dynamic = "force-dynamic";

export default async function OrdersPage() {
  const orders = await listOrders();

  return (
    <div>
      <AutoRefresh />
      <h1 className="font-heading text-2xl font-semibold">Orders</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {orders.length} confirmed {orders.length === 1 ? "order" : "orders"}.
      </p>

      {orders.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">No orders yet.</p>
      ) : (
        <Table className="mt-6">
          <TableHeader>
            <TableRow>
              <TableHead>Order</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="text-right">Total</TableHead>
              <TableHead className="text-right">Created</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
              <TableRow key={order.id}>
                <TableCell className="font-medium">
                  <Link
                    href={`/orders/${order.id}`}
                    className="underline-offset-4 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
                  >
                    {order.orderNumber}
                  </Link>
                </TableCell>
                <TableCell>{order.customerName}</TableCell>
                <TableCell>
                  <Badge variant="default">{order.status}</Badge>
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatPaiseAsInr(order.totalPaise)}
                </TableCell>
                <TableCell className="text-right text-muted-foreground tabular-nums">
                  {order.createdAt.toLocaleDateString("en-IN")}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
