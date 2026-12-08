# Proposal: a country screen that shows only what is needed now

**Status:** proposal for approval. The screens below are built and working on the
branch but are not committed yet.

## The problem

Until now, a representative's screen showed everything at once: statistics, the whole
agenda, past results and the open vote. During a live meeting that is a lot to scan on
a phone, and a representative can miss that voting has opened or vote on the wrong
item.

## The idea

A country screen shows **one card: the thing that country needs to act on now**. The
Secretariat's actions decide which card it is. Opening the roll call, opening an item,
closing voting or recording a decision changes every country screen within about a second.
Anything the Secretariat chooses to hide is **never sent to the browser**, so it cannot be
uncovered by inspecting the page.

![Storyboard](../screenshots/focus/00-storyboard.png)

## Which card a country sees

Checked from top to bottom; the first match wins.

| # | Situation | Card on the country screen |
|---|---|---|
| 1 | Roll call open, country not yet present | **Confirm your attendance**: name of the representative and one button |
| 2 | Voting open, country not present | Item title and *“You are not marked present; ask the Secretariat”* |
| 3 | Voting open, country has not voted (or tapped *Change my vote*) | **Vote now**: the item, the proposal text, three large buttons, remarks, submit |
| 4 | Voting open, country has voted | **Your vote is recorded**, with its remarks; *Change my vote* if allowed |
| 5 | An item with no vote is open | **Now discussing**: title and description, *no vote needed* |
| 6 | Voting just closed | **Result** (tally and decision), or *“The Chair will announce the result”*, depending on settings. Stays until the next item opens |
| 7 | Present, nothing open | **Waiting for the next item** |
| 8 | Before roll call | **Welcome**: the meeting will begin shortly |

Always on screen, but small: the country, present or not, *Item 3 of 6*, and attendance
and quorum. A **Notice from the Secretariat** banner appears above the card when the
Secretariat sends one, such as *Coffee break. The meeting resumes in 15 minutes.*

Below the card, collapsed: **My votes**, the country's own record. **Meeting agenda**
appears only if the Secretariat turns it on.

When a new item opens for voting, the country's device vibrates (on phones), plays a
short chime, jumps to the top, and the browser tab reads *● Vote now: item 4*.

## What the Secretariat controls

A new **Country screen** tab, with a live preview of exactly what any chosen country
sees at that moment.

![Secretariat country screen settings](../screenshots/focus/11-secretariat-country-screen.png)

| Setting | Default | Effect |
|---|---|---|
| Notice to all countries | none | Banner above the card until cleared; preset buttons for breaks |
| Show the full agenda | **off** | Off: only the item in hand. On: a collapsed agenda list is added |
| Show voting progress | on | *“7 of 9 have voted”* while voting is open |
| Allow changing a vote | on | Off: one vote only, with a confirmation before submitting |
| Show country-by-country votes | **off** | After a result is shown, countries can open every country's vote and remarks |
| When countries see the result | as soon as voting closes | or *after the decision is recorded*, or *never on screen* (the Chair announces) |

Per agenda item (in *Add / Edit agenda item*):

| Remarks from countries | Effect |
|---|---|
| Optional (default) | Remarks box shown, may be left empty |
| Required when abstaining or voting against | The vote cannot be submitted without a reason for *Abstain* or *Disapprove / Do not accept* |
| No remarks | No remarks box |

The server enforces all of these, not only the screen: a hidden tally is not sent, a
second vote is refused when changes are off, and a missing required reason is refused.

## Other screens

| Phone: voting | Desktop, with the agenda turned on |
|---|---|
| ![](../screenshots/focus/05-vote-now.png) | ![](../screenshots/focus/12-desktop-agenda-on.png) |

## Decisions for the Secretariat

1. **Defaults.** The defaults above are: agenda hidden, progress shown, changes
   allowed, per-country votes hidden, results shown at close. Are these right for an OC
   meeting?
2. **Open or secret ballot.** Should countries ever see how other countries voted?
   The Secretariat and the minutes (CSV) always do.
3. **Required reasons.** Should *Abstain* and *Disapprove* require a reason by default
   for every item, or only where you set it?
