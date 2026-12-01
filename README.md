# Watchtower

Watchtower is a React dashboard backed by a Node.js monitoring service. The service makes real HTTP(S) requests from the machine running Watchtower, records response codes and timings, updates uptime and incidents, and repeats checks using each monitor's interval.

## Run locally

1. Install Node.js 20.19+ or 22.12+.
2. Run `npm install`.
3. Run `npm run dev`.
4. Open the local URL printed by Vite.

The development command starts both the dashboard and the monitor API. Monitor records and check history are saved in `server/data/monitors.json` and survive restarts. The API binds to `127.0.0.1` by default.

## Monitoring behavior

- New monitors are checked immediately, then at their selected 1, 5, or 10 minute interval.
- Use **Check now** to request an immediate check.
- Only configured HTTP status codes count as a successful availability check. A website may block automated requests or return an anti-bot response; those results are reported as HTTP failures, not as proof the site is unavailable to human visitors.
- Private and reserved IP addresses are blocked, including when a public hostname resolves to one. Redirects are checked and restricted to HTTP(S).
- Response times of 2 seconds or more are marked Degraded.
- Notification preferences are stored as settings only. Watchtower does not send email, Slack, or SMS alerts yet.

## Deployment

The current setup is for local development. A public deployment needs a continuously running Node.js server, durable database/storage, HTTPS, authentication and access control, and configured alert delivery. Configure the deployment proxy so `/api` reaches the monitor server. Do not expose the development API directly to the public internet.

## Administrator access

Set the server-side `WATCHTOWER_ADMIN_EMAILS` environment variable to a comma-separated list of registered account email addresses (for example, `admin@example.com,ops@example.com`). Values are normalized to lowercase. Restart the Node.js server after changing the list. Only those signed-in accounts see the Administrator section, and the API independently enforces the same allowlist. The section is read-only and shows client account details, monitors, check history, and incidents; it does not return password hashes, password salts, or session records. Leave the variable unset to disable administrator access.
