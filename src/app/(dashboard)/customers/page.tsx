import { AutoRefresh } from "@/components/auto-refresh";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { formatBpsAsPercent } from "@/domain/money";
import { listCustomers } from "@/services/customerService";

// Reads live, externally-mutable data (created by the agent/CLI simulator
// in a separate process) — must render fresh on every request, not be
// statically prerendered at build time, or <AutoRefresh />'s
// router.refresh() would just re-serve the same build-time snapshot.
export const dynamic = "force-dynamic";

export default async function CustomersPage() {
  const customers = await listCustomers();

  return (
    <div>
      <AutoRefresh />
      <h1 className="font-heading text-2xl font-semibold">Customers</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {customers.length} registered{" "}
        {customers.length === 1 ? "customer" : "customers"}.
      </p>

      {customers.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">No customers yet.</p>
      ) : (
        <Table className="mt-6">
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Phone</TableHead>
              <TableHead>Billing address</TableHead>
              <TableHead className="text-right">Discount</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {customers.map((customer) => (
              <TableRow key={customer.id}>
                <TableCell className="font-medium">{customer.name}</TableCell>
                <TableCell>{customer.phone}</TableCell>
                <TableCell className="text-muted-foreground">
                  {customer.billingAddress}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatBpsAsPercent(customer.discountBps)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
