# WorldSkills ASEAN Special Edition — 1st Organizing Committee Meeting: attendance and voting

A small web app for the meeting. Each country representative signs in with
their own account, confirms attendance at roll call, and votes on each agenda
item: **Approve / Abstain / Disapprove** (or **Accept / Abstain / Do not
accept**), with optional remarks. The Secretariat runs the roll call, opens and
closes voting one item at a time, records the Committee's decision, and can put
a projector view on screen.

Every screen updates live (Server-Sent Events): a vote, a check-in or an item
being opened shows up on every open page within a second, with no reload.

* **Light:** Node.js 18+ only, no `npm install`, no build step, no external
  fonts or scripts. About 60 KB in total.
* **Responsive:** works on phones, tablets and laptops.

## Run it

```bash
cd ocm-voting
node server.js --seed      # first time only: creates accounts, prints where the passwords are
node server.js             # http://localhost:8080  (PORT=... to change)
```

Passwords are written to `data/credentials.txt` (one per account; random
words such as `HARBOR-4821`). Hand each one to its representative privately.
The Secretariat can reset any password from the **Accounts** tab.

| Username | Who |
|---|---|
| `secretariat` | Meeting Secretariat (runs the meeting) |
| `bn` `kh` `id` `la` `my` `mm` `ph` `sg` `th` `tl` `vn` | Country representatives |

Countries, meeting title and the starting agenda are in
[`config.json`](config.json) and are read when you seed. Agenda items can also be added,
edited, reordered and deleted in the app. To start over: `node server.js --seed --force`
(wipes `data/`).

For the meeting, put it behind HTTPS (e.g. a reverse proxy such as Caddy or
nginx) so passwords and votes are not sent in clear text over venue Wi-Fi.

## How a meeting runs

1. **Roll call.** Secretariat → *Attendance* → switch *Roll call open*.
   Representatives tap **I am present** and enter the name of the person
   attending. The Secretariat can also mark a country present or absent.
   Quorum (more than half of member countries) is shown throughout.
2. **Voting.** Secretariat → *Agenda & voting* → **Open voting** on an item.
   Only countries marked present can vote. A representative can change their
   vote and remarks until voting closes. The Secretariat sees each vote and
   remark as it arrives; representatives see the results once voting closes.
3. **Decision.** Close voting, then record the Committee's decision
   (Approved / Not approved / Deferred / Noted). The app also shows an
   indicative result: the majority of votes cast, not counting abstentions.
   The decision itself is the Chair's to declare.
4. **Record.** *Results* → **Export CSV**: every item × country with vote,
   remarks and time, for the minutes.

Items marked *For information* have no vote: they are started and marked done.

## Screenshots

| Sign in | Roll call (representative) |
|---|---|
| ![](screenshots/01-login.png) | ![](screenshots/02-delegate-attendance.png) |
| **Voting with remarks** | **After voting: results of a closed item** |
| ![](screenshots/03-delegate-voting.png) | ![](screenshots/04-delegate-voted-and-results.png) |
| **Secretariat: attendance** | **Secretariat: live voting** |
| ![](screenshots/06-secretariat-attendance.png) | ![](screenshots/07-secretariat-agenda-voting.png) |
| **Secretariat: results** | **Projector: voting open** |
| ![](screenshots/08-secretariat-results.png) | ![](screenshots/09-projector-voting-open.png) |
| **Projector: result** | **Phone** |
| ![](screenshots/10-projector-result.png) | ![](screenshots/05-mobile-voting.png) |

The screenshots come from [`scripts/screenshots.js`](scripts/screenshots.js), which
plays part of a meeting against a fresh server with Playwright. The country votes
and remarks shown in them are sample data.

## Files

| File | What it is |
|---|---|
| `server.js` | HTTP server, API, sessions, storage (`data/db.json`), live updates |
| `public/` | The single-page front end (`index.html`, `app.js`, `styles.css`) |
| `config.json` | Countries, meeting details, starting agenda |
| `scripts/screenshots.js` | Meeting simulation and screenshots |
