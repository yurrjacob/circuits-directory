# Safety protocol

How Circuits.com keeps the directory to real, lawful companies: how companies
are collected and vetted, and what the site checks on its own. Database
security (who can read and write what) is in SECURITY.md.

Last updated December 23, 2026.

## 1. Collecting companies: PCB Assembly Collection Prompt V.6

Updated December 21, 2026. Replaces V.5.1. Same rules; adds a full-state
command and lessons from completing New York.

### Command

"Run our standard PCB assembly collection for [State] using V-6. Find [number]
qualifying companies. Check PCBDirectory.com, Thomasnet, and Google."

Full state: "Run our standard PCB assembly collection for [State] using V-6.
Complete the full state: check every PCBDirectory.com listing for [State] on
all pages, then Thomasnet and Google."

### 1.1 Find companies

Research one U.S. state at a time. Start with PCBDirectory.com's U.S. assembly
listings filtered to the state, then Thomasnet, then Google searches for "PCB
assembly [state]" and "contract electronics manufacturing [state]".

- Remove listings based outside the state or outside the U.S. PCBDirectory's
  state filter also shows overseas companies that only ship to the U.S.
- Thomasnet hides full results behind a sign-up, so use it to find names and
  cross-check details, not as the only source.

### 1.2 Verify each company

Review the official homepage, About Us, Products, Services and Contact pages.
Confirm that the website is live, the company explicitly offers PCB assembly,
it has a business location in the requested state, and it has U.S. assembly
operations. Remove duplicates.

- No recent activity: if the site looks out of date (old copyright year, no
  news, retired certifications), still include the company but mark it Review
  on the Review Flags tab.
- Reject only when: the website does not load, there is no official website,
  the company does not offer PCB assembly, or it has no location in the state.
- Record every rejected company and the reason on the Rejected tab.

### 1.3 Large and multi-site companies

When a company has several plants, list its plant in the requested state as
its own row.

- Company Name: parent name plus the plant or business unit, for example
  "Creation Technologies (Rochester Business Unit)".
- City, phone and contact: use the plant's own details and the plant leader
  (for example General Manager) when published. If the plant has no email, use
  the parent's best general email.
- Website: the parent's site, or the plant's page on it if one exists. Mention
  the parent's headquarters in About Us.
- Founded and Employees: label company-wide figures, for example "3,100+
  (company-wide)".

### 1.4 Contact details (Columns 1 to 6)

Use publicly listed names, email addresses and phone numbers. In Column 3,
separate City, State, Country with commas.

- Contact Name: always give the company's top executive (CEO, President, Owner,
  or the plant's General Manager) as named on the official site. If the site
  names no one, use an executive named in a reliable public source (company
  press release, chamber of commerce, government registration) and note the
  source on the Review Flags tab. Enter "Sales" only if no executive can be
  found anywhere.
- Email Address: use the executive's own email if it is published. If it is
  not, keep the executive's name and enter the best general email instead, in
  this order: sales@, info@, then any other published address (for example
  rfq@). If no email is published anywhere (contact form only, or the email is
  shown as an image), leave the email blank but keep the executive's name.
  Never guess an email from a name pattern.
- Phone Number: the main published phone. Cross-check it against directories.
  If they differ, use the official site's number and flag the difference.
- Email check: confirm the email is publicly listed on the official site.
  Deliverability (that the inbox can receive mail) is checked separately with a
  mail verification service before any sign-in details are sent.

## 2. What the site checks on its own

Every account and every page with no account (imports, staff-made pages) is
checked when it is saved and again every night at 06:13 UTC. Staff see the
result as the **safety score** beside each row in To Review and in
Directory > Jail.

### 2.1 Safety score

**100 is clean; 30 or below puts the account in jail.** 31 to 60 is Watch, 61
to 99 is Low flags. Staff accounts are not scored.

Each warning sign below takes points off 100. (The database stores the points
taken off, 0 to 100, and the admin shows 100 minus that.) Rules: `bot_signals`
in tools/bot-jail.sql and tools/safety-checks.sql.

| Sign | Points off |
|---|---|
| Throwaway email domain, or several auto-generated addresses at one domain | 70 |
| Filled the hidden honeypot field on the sign-up form | 70 |
| Auto-generated address at an unknown mail service | 40 |
| AI-agent mail service | 40 |
| Filled the sign-up form in under 8 seconds | 40 |
| Signed up without using the site's form | 30 |
| Confirmed the email within 10 seconds of signing up | 30 |
| Links to other sites in the company text or bio | 15 each, up to 30 |
| Shares a mailbox, or a sign-in IP with 2 or more accounts | 25 |
| One of 3 or more sign-ups from one domain within an hour | 20 |
| Generic name ("john", "test") | 15 |
| Never confirmed the email after 48 hours | 15 |
| Email domain does not match the company website | 10 |
| Company page still empty after 7 days | 10 |

**V.6 checks** (section 1.2, applied by the site to every account and page):

| Sign | Points off |
|---|---|
| Website does not answer the nightly check two nights in a row | 20 |
| Company email domain has no mail server, two nights in a row | 15 |
| Same website as another company's page | 15 |
| No company website | 10 |
| Signs in only from outside the U.S. (accounts only) | 10 |

The V.6 checks lower the score but **never jail on their own**: an account they
would push below 31 stops at 31. Only the signs in the first table, or a
sanctions hold, can jail an account. This keeps real overseas companies on
Watch instead of hidden.

The website check runs in the nightly `screening-sync` job
(tools/edge-screening.ts). It asks like a browser, waits 20 seconds and tries
www. too; a site that turns robots away (401, 403, 429) counts as up. Some
company sites still refuse requests from data centres, so the reason reads
"did not answer our nightly check" and staff should open the site before
acting on it.

The same job looks up each company email domain (an MX record, or failing
that an address record) over DNS. Free mail providers are skipped. A domain
with neither on two nights running means mail to that company cannot arrive:
staff get one alert naming the companies that use it, and it shows in the
safety reasons. Only the domain is looked up; no mailbox is probed.

### 2.2 Sanctions screening

Rules: `sanctions_check` (accounts) and `page_sanctions_check` (pages with no
account). Terms section 7a.

**Location**, from the address, the website and email country endings, and
the phone country code:

- **Hold** (the account is jailed, or the page is hidden, until staff look):
  Cuba, Iran, North Korea, Syria, Crimea, Donetsk, Luhansk.
- **Review** (flagged for staff, stays live): Russia, Belarus.

**Name**, against the U.S. Consolidated Screening List (Treasury SDN, Commerce
Entity List, Denied Persons and 8 more), reloaded nightly at 05:41 UTC. Words
like "Inc." and "Electronics" are stripped first.

- An exact match of 6 or more letters is a **hold**, unless the list places
  that party in another country and the page gives a U.S. address: then it is
  a **review** (for example Z-AXIS Inc. of Phelps, NY against "Z AXIS LLC",
  Russia).
- A close match (75% or more alike) is a **review**.

Only company names are screened, not people, and no identity is verified. It
screens; it is not a compliance check on an order.

### 2.3 Jail

- A jailed account's profile and company pages are hidden from the site,
  search and the sitemap. Nothing is deleted. The owner sees "under review".
- New jailings by the safety score wait in **To Review > Jail** until staff
  choose Keep in jail, Release or Delete. Everything in jail, plus Watch, Low
  flags, sanctions notes, accounts suspended by hand and flagged pages, is in
  **Directory > Jail**.
- A page with no account held for sanctions is suspended and listed under
  Suspended, with Reinstate.
- Staff get an alert for every new jailing or page hold.
