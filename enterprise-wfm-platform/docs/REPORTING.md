# Reporting

Menu: **Reports** with Library, Build and Data access. The Library shows a few headline figures above the report list. Database changes: migrations `113_custom_roles.sql` and `114_reporting.sql` (applied when the gateway starts).

## Who can do what

| Permission | Allows | Needs the Reporting licence |
| --- | --- | --- |
| `report:read` | Headline figures, ready reports, saved reports shared with you | No |
| `report:build` | The report builder | Yes |
| `report:share` | Share a saved report with roles or everyone | No |
| `report:schedule` | Send reports on a timetable | No |
| `report:manage` | Change or delete other people's saved reports and timetables; see what was taken out | No |
| `report:bi` | Data access (export, live figures, OData) | Yes |
| `pay:read` | Pay rates and amounts | No |

Each report also needs the permission for its data (for example adherence needs `intraday:read`). Organisations can create their own roles under Security & Access, RBAC Matrix. A saved report can be changed or deleted only by its owner or someone with `report:manage`.

## BI tools

Create an API key with the read scopes needed (Security & Access, API & Single Sign-On). Keys cannot be given the audit log or pay data.

| Address under `/api/v1` | Gives |
| --- | --- |
| `/export/ping` | Test a key: organisation and datasets it can read |
| `/export/datasets` | Datasets and columns |
| `/export/{dataset}?from&to&format=ndjson\|csv` | Rows, at most 31 days a request |
| `/export/{dataset}/totals?from&to&per=day\|week\|month&by=` | Added-up figures |
| `/export/{dataset}/changes?since=` | Days that changed; delete those days on your side and reload them |
| `/export/live/adherence?groupId=`, `/export/live/staffing?groupId=` | Now |
| `/odata` | OData v4 for Power BI and Excel: Basic sign-in, the key is the password. `$filter` supports comparisons joined by `and` |

## Service level

Service level and speed of answer need the phone system's figures. Upload them under Data access (CSV: `queue,date,time,answered,answered_in_target,asa_seconds`) or send them to `POST /reports/contact-results`. Without them those figures show as a dash.

## Limits

- A report covers at most 400 days; the screen holds the first 2,000 rows (downloads hold up to 20,000).
- Builder results hold at most 10,000 rows.
- Background downloads are kept for 7 days.

## Not covered yet

- The new screens are in English only.
- Power BI, Excel, Grafana and ClickHouse connections have not been tried against the real tools.
- Occupancy report, shift bid awards, SFTP or cloud-storage delivery.
