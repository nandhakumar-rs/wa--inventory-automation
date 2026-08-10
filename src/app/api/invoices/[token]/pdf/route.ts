import { z } from "zod";

import { getInvoicePdfByToken } from "@/services/invoicePdfService";

// pdfkit uses Node built-ins (streams) — explicit for clarity/future-proofing.
export const runtime = "nodejs";

const paramsSchema = z.object({ token: z.string().min(1) });

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
): Promise<Response> {
  const parsed = paramsSchema.safeParse(await params);
  if (!parsed.success) {
    // Same generic 404 as "not found" — no schema-validation detail leaked.
    return new Response(null, { status: 404 });
  }

  const result = await getInvoicePdfByToken(parsed.data.token);
  if (!result.ok) {
    // Generic 404 regardless of the underlying error code — no internals leaked.
    return new Response(null, { status: 404 });
  }

  return new Response(new Uint8Array(result.value), {
    status: 200,
    headers: {
      "Content-Type": "application/pdf",
      "Content-Length": String(result.value.byteLength),
    },
  });
}
