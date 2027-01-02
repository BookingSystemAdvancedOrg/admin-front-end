# Dashboards: what goes where

The admin has three summary surfaces: **Översikt** (start page), **Statistik**
and the stat rows on **Beställningar** and **Catering**. Their order follows the
questions a restaurant owner or staff member asks, in the order they ask them.
Put a new figure where its question belongs, not where there is room.

## Översikt: "how is today going, and what needs me now?"

1. **Today, right now** (the stat row, always first, 2 x 2 on a phone):
   - *Att hantera*: everything waiting on a person, most urgent first:
     a kitchen printer fault or tickets that did not print (same words and count
     as the red line on Beställningar: `printFault`), failed card charges, catering
     requests awaiting an answer, unconfirmed bookings. It turns red
     (`stat-tile--attention`) only when something waits.
   - *Bokningar idag*: bookings, covers (guests) and the next arrival.
   - *Aktiva beställningar*: new, cooking and ready (ordering plans only).
   - *Dagens omsättning*: paid orders today against the same weekday last week
     up to the same clock time (green or red by `shared/trend.ts`). Last in the
     row: money matters, but it cannot be acted on mid-service.
   Without ordering in the plan the row has two tiles (`--stat-cols`) instead
   of two tiles saying "ingår inte".
2. **Kom igång** (owner, only while steps remain, listing only those steps).
   Below the stat row so a restaurant that is live is never pushed down by
   setup; the finished list collapses to the bottom.
3. **Dagens bokningar**: the list behind the bookings tile.
4. **Den här månaden** (owner): revenue, bookings, guests and no-shows for the
   month so far against the same number of days before.
5. **Genvägar**.

Staff see the same operational order; the month card and Statistik amounts
are owner-only (the insights API returns `money: false` for staff).

## Statistik: "how did the period go, and why?"

The answer comes first, top to bottom:

1. **Period bar**: Igår, Denna vecka, Förra veckan, 30 dagar, Denna månad,
   Förra månaden, Mer; Filter and Ladda ner (one dropdown below 1025 px).
   The page follows the sidebar's location unless the address has `loc`
   (`?loc=all` for all locations); the subtitle states the scope.
2. **Six tickets**: owner order is Omsättning, Bokningar, Gäster, Snittorder,
   Uteblivna, Beläggning; staff order is Gäster, Bokningar, Beläggning,
   Uteblivna, Beställningar, Tillagningstid (no amounts).
3. **Omsättning**, always open (staff, and plans without ordering and
   catering: Gäster per dag). Up to 45 days by day, up to 180 by week, above
   that by month.
4. **Att göra**: at most three, hidden when empty.
5. **Kommande 7 dagar**.
6. Folded: Gäster och bokningar (also the weekly charts, always the last
   eight weeks), Beläggning, Beställningar och meny, Catering, Hemsidan.

Comparisons are weekday against weekday (the API's `compare`), and Idag is
never coloured: the day is not over. Explanations and advice sit in the (i);
a card with a chart has a Tabell button.

## Beställningar and Catering

Their stat rows already lead with what waits (Nya / Väntar på dig, red when
non-zero), then the work in progress, then money. Keep that order.

## Rules for new figures

- A new "needs action" item goes into `todoQueue` (`features/oversikt/overview.ts`)
  in urgency order, not into a new tile.
- Every number gets a comparison where one exists, coloured by `shared/trend.ts`;
  never colour without the text change beside it.
- Count-up and the liquid fill come from `StatTile`/`Num`; they play once per
  login (`MotionScope`).

## Proposals (data not in the API today)

- **Covers per hour today** (kitchen pacing): needs reservations grouped by
  start hour for today; the list has the data but no forecast of walk-ins.
- **Tables free right now**: needs live table state (occupied/free) from the
  bookings service.
- **Unanswered guest messages / reviews**: no API.
