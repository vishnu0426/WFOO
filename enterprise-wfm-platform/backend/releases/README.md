# Release notes

One file per month, `<version>.json` (for example `2026.12.json`). The gateway turns it into a **draft** on the Super Admin's
Release notes screen when it starts and whenever that screen is opened. Nothing is published or emailed by itself.

**With every change a customer would notice, add an entry to this month's file in the same piece of work.**

```json
{
  "version": "2027.01",
  "title": "Short headline for the month",
  "summary": "One or two sentences.",
  "checks": [{ "text": "What now behaves differently, in one sentence.", "screen": "workforce/time-off" }],
  "items": [
    { "kind": "NEW", "title": "What changed", "body": "What it means for the reader.", "screen": "workforce/payroll", "area": "PAY", "highlight": true }
  ]
}
```

- `kind` is `NEW`, `IMPROVED` or `FIXED`. `screen` is optional: it gives the link and the "New" tag. Use a value from `SCREENS` in
  `superadmin-portal/src/ReleaseNotesPage.tsx`.
- `area` is `PAY`, `SCHEDULING`, `REPORTS`, `FORECASTING`, `ACCOUNT` or `OTHER`: the groups under "All changes".
- `highlight`: three at most. Only the first sentence of its `body` shows there and in the email, so make that sentence short.
- `checks` is only for things the reader may have to act on. It leads the panel and the email.
- Write for an organisation's administrator, in plain words. No file names, ticket numbers or technical terms.
- Leave out anything that has not been tried against the real system it talks to.
- Keep adding to the same file after it has been published: the new entries arrive as a separate follow-up draft.
- The title identifies an entry. Rewording the title of a published entry makes it look new.

`test/releaseFiles.test.ts` (in `backend/gateway`) checks these files.
