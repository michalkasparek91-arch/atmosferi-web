import assert from "node:assert/strict";
import fs from "node:fs";

const vite = fs.readFileSync("admin/vite.config.ts","utf8");
const worker = fs.readFileSync("admin/src/sw.ts","utf8");
const entry = fs.readFileSync("admin/src/main.tsx","utf8");
const rootPkg = JSON.parse(fs.readFileSync("package.json","utf8"));
const adminPkg = JSON.parse(fs.readFileSync("admin/package.json","utf8"));
const lock = JSON.parse(fs.readFileSync("admin/package-lock.json","utf8"));

assert(vite.includes('base: \'/admin/\''), "Vite must serve the admin under /admin/");
assert(vite.includes('scope: "/admin/"'), "Installed app must not claim public routes");
assert(vite.includes('start_url: "/admin/"'), "Installed app must open the private dashboard");
assert(vite.includes('name: "Atmosferi° Admin"'), "Install prompt must use the Atmosferi brand");
assert(vite.includes('"/icon-192.png"') && vite.includes('"/icon-512.png"'),
  "Use the existing Atmosferi root icons");
assert(!vite.includes('Zrobee') && !vite.includes('gcm_sender_id'), "No inherited Zrobee app identity");
assert(worker.includes("title: 'Atmosferi°'"), "Notification fallback must belong to Atmosferi");
assert(worker.includes("url.origin === self.location.origin"), "Push links cannot leave this origin");
assert(worker.includes("url.pathname.startsWith('/admin/')"), "Push links cannot leave /admin/");
assert(worker.includes("return '/admin/';"), "Unsafe notification URLs must use the admin fallback");
assert(worker.includes("client.url.startsWith(self.location.origin + '/admin/')"),
  "Push handler must not focus the public website");
assert(!worker.includes('/remeslnik/') && !worker.includes('Zrobee'),
  "No cross-project notification routes or labels");
assert(!entry.includes('sb-uminqrrkflgldlfeaypn-auth-token'), "Remove cross-project auth token");
assert(!entry.includes('/zakaznik/') && !entry.includes('/remeslnik/'),
  "Remove dead unrelated post-login redirect logic");
assert(rootPkg.scripts.build.includes('cp -r admin/dist/* _vercel_out/admin/'),
  "Admin build must still be served from /admin/");
const lockRoot=lock.packages[''];
for(const [key,value] of Object.entries(adminPkg.dependencies)) {
  assert.equal(lockRoot.dependencies[key],value,'Lockfile dependency drift: '+key);
}
for(const [key,value] of Object.entries(adminPkg.devDependencies)) {
  assert.equal(lockRoot.devDependencies[key],value,'Lockfile dev dependency drift: '+key);
}
console.log("Atmosferi admin PWA isolation, push routing and lockfile checks passed.");
