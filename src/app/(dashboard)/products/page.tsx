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
import {
  formatBpsAsPercent,
  formatPaiseAsInr,
  formatStockDisplay,
} from "@/domain/money";
import { listProducts } from "@/services/productService";

// See customers/page.tsx for why this must be dynamic, not statically
// prerendered.
export const dynamic = "force-dynamic";

export default async function ProductsPage() {
  const products = await listProducts();

  return (
    <div>
      <AutoRefresh />
      <h1 className="font-heading text-2xl font-semibold">Products</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        {products.length} {products.length === 1 ? "product" : "products"} in
        the catalog.
      </p>

      {products.length === 0 ? (
        <p className="mt-6 text-sm text-muted-foreground">No products yet.</p>
      ) : (
        <Table className="mt-6">
          <TableHeader>
            <TableRow>
              <TableHead>SKU</TableHead>
              <TableHead>Name</TableHead>
              <TableHead className="text-right">Price</TableHead>
              <TableHead className="text-right">Tax rate</TableHead>
              <TableHead className="text-right">Stock</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {products.map((product) => (
              <TableRow key={product.id}>
                <TableCell className="font-mono text-xs">
                  {product.sku}
                </TableCell>
                <TableCell className="font-medium">{product.name}</TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatPaiseAsInr(product.unitPricePaise)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatBpsAsPercent(product.taxRateBps)}
                </TableCell>
                <TableCell className="text-right tabular-nums">
                  {formatStockDisplay(product.stockQuantity)}
                </TableCell>
                <TableCell>
                  <Badge variant={product.active ? "default" : "secondary"}>
                    {product.active ? "Active" : "Inactive"}
                  </Badge>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      )}
    </div>
  );
}
