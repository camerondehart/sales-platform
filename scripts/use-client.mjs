#!/usr/bin/env node
// Puts a client's brand and starting catalog in place before a build.
// Usage (e.g. as the Vercel build command): node scripts/use-client.mjs morea && next build
// Copies clients/<name>/brand.config.ts over brand.config.ts and, when there is
// no data yet, clients/<name>/products.json over data/products.json (the local
// starting catalog; live products live in Blob and are never touched).
import fs from "fs";
import path from "path";

const name = (process.argv[2] || "").trim();
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), "..");
const dir = path.join(root, "clients", name);
if (!name || !/^[a-z0-9-]+$/.test(name) || !fs.existsSync(dir)) {
  console.error(`use-client: no client folder clients/${name || "<name>"}`);
  process.exit(1);
}
const brandFile = path.join(dir, "brand.config.ts");
if (fs.existsSync(brandFile)) {
  fs.copyFileSync(brandFile, path.join(root, "brand.config.ts"));
  console.log(`use-client: brand.config.ts <- clients/${name}/brand.config.ts`);
}
const products = path.join(dir, "products.json");
if (fs.existsSync(products) && !process.argv.includes("--keep-products")) {
  fs.copyFileSync(products, path.join(root, "data", "products.json"));
  console.log(`use-client: data/products.json <- clients/${name}/products.json`);
}
