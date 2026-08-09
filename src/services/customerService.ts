import { db } from "@/db/client";
import { customers } from "@/db/schema";

export async function listCustomers() {
  return db.select().from(customers).orderBy(customers.name);
}
