// Cloudflare Workers adapter configuration for the admin dashboard.
// The dashboard is entirely dynamic and authentication-gated: every backend
// call uses `cache: "no-store"` and no route opts into ISR. It therefore runs
// without an incremental cache override.
import { defineCloudflareConfig } from "@opennextjs/cloudflare";

export default defineCloudflareConfig();
