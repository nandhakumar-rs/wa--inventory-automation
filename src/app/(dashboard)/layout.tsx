import { NavLinks } from "@/components/nav-links";

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="flex min-h-full flex-col">
      <header className="border-b bg-background">
        <div className="mx-auto flex max-w-6xl items-center gap-2 px-4 py-3 sm:px-6">
          <span className="mr-2 shrink-0 font-heading text-sm font-semibold">
            WA Business Ops
          </span>
          <nav aria-label="Main" className="flex flex-wrap items-center gap-1">
            <NavLinks />
          </nav>
        </div>
      </header>
      <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6">
        {children}
      </main>
    </div>
  );
}
