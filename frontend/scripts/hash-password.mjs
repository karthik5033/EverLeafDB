// Prints a value for EVERLEAF_STAFF_PASSWORD_HASH (scrypt, format "salt:hex"), the format
// src/lib/request-auth.ts verifies. Also prints a fresh EVERLEAF_AUTH_SECRET and CRON_SECRET.
//   node scripts/hash-password.mjs "your new staff password"
import crypto from "node:crypto";

const password = process.argv[2];
if (!password || password.length < 10) {
  console.error('Usage: node scripts/hash-password.mjs "<staff password, at least 10 characters>"');
  process.exit(1);
}
const salt = crypto.randomBytes(16).toString("hex");
const hash = crypto.scryptSync(password, salt, 64).toString("hex");
console.log(`EVERLEAF_STAFF_PASSWORD_HASH=${salt}:${hash}`);
console.log(`EVERLEAF_AUTH_SECRET=${crypto.randomBytes(32).toString("hex")}`);
console.log(`CRON_SECRET=${crypto.randomBytes(24).toString("hex")}`);
