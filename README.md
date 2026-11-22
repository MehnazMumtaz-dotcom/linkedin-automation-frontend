# LinkedIn Automation Suite — Frontend

Next.js control panel for the suite. All `/api/*` calls are proxied to the Node
orchestration service (`EXPRESS_BACKEND_URL`); the live event stream connects directly
to `NEXT_PUBLIC_EXPRESS_URL/api/events`.

| Route | Tool |
|---|---|
| `/` | LinkedIn session login (paste cookie header, or auto sign-in when the extension pushes a session) |
| `/scraper` | LinkedIn Scraper — profile + posts with live progress, CSV export, hand-off to Ceevee |
| `/ceevee` | Ceevee — prospect intelligence report and conversation starters, hand-off to Cara |
| `/cara` | Cara — buyer personas, persona simulation, script lab (message evaluation / next message) |
| `/cindy` | Cindy — inbox, AI replies, cron control, knowledge base, escalations, follow-ups, history |

Global UI: session-expired banner, escalation notifier with browser notifications,
notification center, and the Cindy cron control widget.

```bash
npm install
npm run dev        # http://localhost:3000
npm run build      # production build
```
