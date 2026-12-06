# Support desk and status page

## Support requests (spec: customer support)

- **Customers and suppliers:** Help and support (`/app/help`) has a contact form. Every request carries:
  - a module tag (M00–M31), guessed from the last screen the person was on;
  - a type tag: bug, question or request;
  - a severity, S1–S4.
- **Response targets** are counted in UK business hours (09:00–17:30, Monday to Friday):

  | Severity | First response |
  | --- | --- |
  | S1 | 1 business hour |
  | S2 | 4 business hours |
  | S3 | 1 business day |
  | S4 | 3 business days |

- **Emails:** the support inbox gets each request, and the person gets an acknowledgement with the time we will reply by. The support inbox is `support@collabov.com`; to change it, set the database setting `gov.support_inbox`.
- **Staff:** Collabov support and admin staff use the support desk at `/app/platform/support-desk`. There they:
  - answer requests, which emails the person;
  - correct tags if needed;
  - read the weekly tag summary for the backlog review, or the 30-day summary for pilots.
- **Bank holidays** are not counted yet. A request raised just before one gets an earlier target than the spec allows.

## Status page (spec: incident communication)

- **The public page is `/status`.** It shows:
  - the health check;
  - open incidents and planned work;
  - the last 30 days, with links to incident reports.

  It refreshes every minute.
- **Staff post incidents** from the support desk's Incidents tab. What happens next depends on severity:

  | Severity | Who is emailed |
  | --- | --- |
  | Critical | Every organisation admin, straight away and on each update |
  | Major | Every organisation admin, straight away and on each update |
  | Minor | Nobody |
  | Planned maintenance | Every organisation admin |

  Planned maintenance must be at least 5 business days away.
- **Reports:** when a critical or major incident is resolved, a written report falls due 5 business days later. Posting its link emails the organisation admins.
- **Uptime:** the uptime workflow (`.github/workflows/uptime.yml`) checks the site and the health check every 10 minutes. Post incidents by hand from what it finds.
