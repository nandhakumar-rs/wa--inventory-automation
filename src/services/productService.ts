import { db } from "@/db/client";
import { products } from "@/db/schema";

export async function listProducts() {
  return db.select().from(products).orderBy(products.name);
}
