# WorldSkills ASEAN Special Edition — 1st Organizing Committee Meeting: attendance and voting

A web app for the meeting. Each country representative signs in with their own
account, confirms attendance at roll call, and votes on each agenda item:
**Approve / Abstain / Disapprove** or **Accept / Abstain / Do not accept** (or
labels the Secretariat sets), with remarks. The Secretariat runs the roll call,
opens and closes voting one item at a time, records the Committee's decision, and
can put a projector view on screen.

* **Shows only what is needed now.** A country screen shows one card: the action
  in front of that country at this moment (confirm attendance, vote on this item,
  wait, see the result). The Secretariat decides what countries may see.
* **Dynamic.** Every change (a check-in, a vote, an item opening, a setting, a new
  country, a renamed meeting) appears on every open screen within about a second,
  with no reload. Meeting details, countries, accounts, agenda, choice labels and
  what countries see are all managed in the app.
* **Light.** Node.js 18+ only: no `npm install`, no build step, no external fonts
  or scripts. The pages total about 70 KB.
* **Responsive.** Works on phones, tablets and laptops.

## Run it

```bash
cd ocm-voting
node server.js --seed      # first time only: creates accounts, prints where the passwords are
node server.js             # http://localhost:8080  (PORT=... to change)
```

Passwords are written to `data/credentials.txt` (one per account; random words
such as `HARBOR-4821`). Hand each one to its representative privately.

| Username | Who |
|---|---|
| `secretariat` | Meeting Secretariat (runs the meeting) |
| `bn` `kh` `id` `la` `my` `mm` `ph` `sg` `th` `tl` `vn` | Country representatives (the country code in lower case) |

[`config.json`](config.json) holds only the **starting** values: meeting
details, countries and the agenda used by `--seed`. After that, change everything in the
app under **Setup** and **Agenda & voting**. To start over: `node server.js --seed --force`
(wipes `data/`).

For the meeting, put it behind HTTPS (e.g. a reverse proxy such as Caddy or nginx)
so passwords and votes are not sent in clear text over venue Wi-Fi.

## The country screen

A country sees one card at a time, chosen from the meeting's state:

| Situation | Card |
|---|---|
| Before roll call | Welcome: the meeting will begin shortly |
| Roll call open, not yet present | **Confirm your attendance** |
| Voting open, has not voted | **Vote now**: this item only, the proposal, three large buttons, remarks |
| Voting open, has voted | Your vote is recorded (and *Change my vote*, if allowed) |
| Voting open, country absent | You are not marked present; ask the Secretariat |
| Item with no vote open | Now discussing: no vote needed |
| Voting closed | The result, or *The Chair will announce the result* |
| Nothing open | Waiting for the next item |

Above the card: the country, present or not, *Item 3 of 6*, attendance and quorum, and any
**notice from the Secretariat** (e.g. *Coffee break*). Below it, collapsed: **My votes**
and, if switched on, the **Meeting agenda**. When voting opens, the device vibrates
(phones), chimes, and the browser tab reads *● Vote now: item 4*.

![Country screen storyboard](screenshots/focus/00-storyboard.png)

## What the Secretariat controls

**Country screen** tab, with a live preview of what any country sees right now:

| Setting | Default |
|---|---|
| Notice to all countries (banner until cleared; presets for breaks) | none |
| Show the full agenda | off: only the item in hand |
| Show voting progress (“7 of 9 have voted”) | on |
| Allow changing a vote until voting closes | on |
| Show country-by-country votes and remarks to countries | off |
| When countries see results | as soon as voting closes (or after the decision is recorded, or never) |

**Per agenda item:** the choices (Approve / Abstain / Disapprove, Accept / Abstain / Do
not accept, or *for information*), optional custom button labels, and whether remarks are
optional, required when abstaining or voting against, or turned off.

**Setup** tab: meeting title, event, date and venue; add, rename or remove countries
(each gets an account); reset passwords.

The server enforces these settings, not only the screen. A country's browser receives only
what that country may see, a second vote is refused when changes are off, and a missing
required reason is refused.

## How a meeting runs

1. **Roll call.** *Attendance* → switch *Roll call open*. Representatives tap **I am present**
   and give the name of the person attending; the Secretariat can also mark a country
   present or absent. Quorum (more than half of member countries) is shown throughout.
2. **Voting.** *Agenda & voting* → **Open voting** on an item. Only countries marked present
   can vote. The Secretariat sees each vote and remark as it arrives.
3. **Decision.** Close voting, then record the Committee's decision (Approved / Not
   approved / Deferred / Noted). The app shows an indicative result (majority of votes
   cast, abstentions excluded); the decision itself is the Chair's to declare.
4. **Record.** *Results* → **Export CSV**: every item × country with vote, remarks and time,
   for the minutes.

## Screenshots

| Sign in | Country voting (laptop) |
|---|---|
| ![](screenshots/01-login.png) | ![](screenshots/02-country-voting-desktop.png) |
| **Secretariat: country screen settings and preview** | **Country with the agenda switched on** |
| ![](screenshots/focus/11-secretariat-country-screen.png) | ![](screenshots/focus/12-desktop-agenda-on.png) |
| **Secretariat: attendance** | **Secretariat: live voting** |
| ![](screenshots/06-secretariat-attendance.png) | ![](screenshots/07-secretariat-agenda-voting.png) |
| **Secretariat: results** | **Secretariat: setup** |
| ![](screenshots/08-secretariat-results.png) | ![](screenshots/04-secretariat-setup.png) |
| **Projector: voting open** | **Projector: result** |
| ![](screenshots/09-projector-voting-open.png) | ![](screenshots/10-projector-result.png) |

Custom button labels on an item:

![](screenshots/05-item-custom-labels.png)

The screenshots come from [`scripts/screenshots.js`](scripts/screenshots.js) and
[`scripts/focus-screenshots.js`](scripts/focus-screenshots.js), which play part of a
meeting against a fresh server with Playwright. Votes and remarks in them are sample data.
The design rationale is in [`docs/country-screen-proposal.md`](docs/country-screen-proposal.md).

## Files

| File | What it is |
|---|---|
| `server.js` | HTTP server, API, sessions, storage (`data/db.json`), live updates, per-country filtering |
| `public/` | The single-page front end (`index.html`, `app.js`, `styles.css`) |
| `config.json` | Starting meeting details, countries and agenda for `--seed` |
| `scripts/` | Meeting simulations that take the screenshots |
| `docs/` | Country screen design proposal |
