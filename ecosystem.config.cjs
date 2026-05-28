// PM2 config — used on the VM, not locally.
// Local dev still uses `npm run dev`.
//
// Two app definitions:
//   mailbox-poc  – Next.js in cluster mode, 2 workers, bound to 0.0.0.0:3000
//   cloudflared  – quick tunnel for Unipile webhooks (optional but needed if
//                  the VM doesn't have its own HTTPS endpoint)
//
// Workflow on the VM:
//   pm2 start ecosystem.config.cjs --only cloudflared
//   pm2 logs cloudflared        # copy the printed *.trycloudflare.com URL
//   # edit .env.local: set UNIPILE_PUBLIC_URL
//   pm2 start ecosystem.config.cjs --only mailbox-poc
//
// See DEPLOY.md for the full step-by-step.

module.exports = {
  apps: [
    {
      name: "mailbox-poc",
      script: "./node_modules/.bin/next",
      args: "start -H 0.0.0.0 -p 3000",
      cwd: __dirname,
      instances: 2,
      exec_mode: "cluster",
      autorestart: true,
      max_memory_restart: "512M",
      env: {
        NODE_ENV: "production",
      },
      // Next.js's `next start` reads .env.local on its own — no need to
      // duplicate env values here. Just make sure .env.local exists in cwd.
    },
    {
      name: "cloudflared",
      script: "cloudflared",
      args: "tunnel --url http://localhost:3000",
      interpreter: "none", // cloudflared is a binary, not a Node script
      autorestart: true,
      restart_delay: 5000,
    },
  ],
};
