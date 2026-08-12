import Link from "next/link";

import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

const SECTIONS = [
  {
    href: "/customers",
    title: "Customers",
    description: "Registered customers and their contact details.",
  },
  {
    href: "/products",
    title: "Products",
    description: "Catalog, pricing, tax rates, and stock levels.",
  },
  {
    href: "/orders",
    title: "Orders",
    description: "Confirmed orders with line items and totals.",
  },
  {
    href: "/invoices",
    title: "Invoices",
    description: "Generated invoices with a PDF download.",
  },
];

export default function OverviewPage() {
  return (
    <div>
      <h1 className="font-heading text-2xl font-semibold">Overview</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Records created through the agent appear here automatically.
      </p>
      <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
        {SECTIONS.map((section) => (
          <Link key={section.href} href={section.href} className="block">
            <Card className="transition-colors hover:bg-secondary/30">
              <CardHeader>
                <CardTitle>{section.title}</CardTitle>
                <CardDescription>{section.description}</CardDescription>
              </CardHeader>
            </Card>
          </Link>
        ))}
      </div>
    </div>
  );
}
