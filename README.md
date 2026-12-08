# 🎄 The Vegan Selection Box

A festive web page listing vegan and accidentally vegan individually wrapped
chocolates for a homemade Christmas selection box. It shows where to buy each one and
whether it's in stock right now.

## Editing the list

Each chocolate is one small, readable file in [`content/chocolates/`](content/chocolates/):

```yaml
name: Bittermints           # without the brand or weight: the site shows "Bendick's Bittermints"
brand: Bendick's
vegan: certified            # certified (labelled) | accidentally (by ingredients) | check (not verified)
contains_alcohol: "no"      # "no" | "some" | "yes"
packs:                      # each size it comes in; the main one first
  - size: 200g carton
    pieces: 11              # individually wrapped pieces in this pack (blank if unknown)
    barcodes: ["5014491000017"]   # the number under the barcode; more than one is fine
  - size: 400g carton
flavours:
  - flavour: Mint           # from content/flavours.yml
    also: [Dark chocolate]  # other flavours the same pieces have (optional)
    texture: [Soft filled]  # Solid, Soft filled, Chewy filled, Liquid filled, Crunchy
    detail:                 # the product's own name for it, if different
    qty: 11                 # how many of this flavour per pack (blank if unknown)
                            # if blank and the pieces left over split evenly between
                            # the blank flavours, the site uses that (shown as ≈)
shops:
  - shop: Tesco
    url: https://www.tesco.com/groceries/en-GB/products/255579074
    auto_check: true        # check this link for stock automatically
    size: 200g              # which pack this link sells (only needed with several)
last_seen: 2025-12          # optional sighting: 2025-12-03, 2025-12 or just 2025
seen_where: Tesco Extra
notes: Registered with The Vegan Society.
```

Flavours come from one shared list in [`content/flavours.yml`](content/flavours.yml)
(Mint, Caramel, Orange, Nut, Liqueur…, each with an optional icon). Every chocolate
picks from it, so the same flavour adds up across products, for example "Mint: 48
pieces" in a box. The product's own name for a flavour goes in `detail`:

```yaml
flavours:
  - flavour: Caramel
    detail: Caramel Haze
    qty: 5
```

If one flavour in a mixed box isn't vegan, say why in `not_vegan`; it needs no
`flavour`, just its `detail`, since it doesn't count as a flavour on the site. The card shows a red
"⚠ 1 flavour not vegan" label, the popup opens with a warning and highlights that row,
and the box builder warns too (and can leave such boxes out):

```yaml
  - detail: Irish Cream
    not_vegan: Contains milk
```

### Allergens

Allergens come from [Open Food Facts](https://world.openfoodfacts.org), a free,
crowdsourced database of food products, looked up by each pack's barcodes (above).
The stock checker also reads the barcode a shop's page gives, and a price report
sends the one on the page it was read from: either is added to that link's pack
when it's new.

```yaml
allergens: [Soya]                  # optional: what the pack says it contains
may_contain: [Tree nuts]           # optional: what the pack says it may contain
```

The site publishing workflow reads each barcode from Open Food Facts once a day and
keeps the result on the `availability-data` branch (`allergens.json`), so the site
still builds if Open Food Facts is down.

It follows Open Food Facts' [API rules](https://openfoodfacts.github.io/openfoodfacts-server/api/):

- **Contact in the User-Agent.** Every request is sent as
  `VeganSelectionBox/1.0 (<contact email>)`. The email is the `OFF_CONTACT`
  repository variable (Settings → Secrets and variables → Actions → Variables), so
  it isn't in the code. Without it, nothing is read and the last results are kept.
- **At most 15 product reads a minute.** It waits 4.5 seconds between reads, and a
  minute after being told it's asking too often. Each barcode is read at most once a
  day, from the server rather than from visitors' browsers, so a few dozen barcodes
  is a handful of requests a day. (For hundreds of products they ask you to use
  their data exports instead.)
- **Credit and licence.** Their data is under the
  [Open Database License](https://opendatacommons.org/licenses/odbl/1-0/). The
  popup, the Free from note, the box builder and the page footer say "Contains data
  from Open Food Facts, available under the Open Database License" with links, the
  popup links to each product's page there, and `data.json` carries the same notice.
  Anything built from the allergen data must keep that notice and licence.
- **Searching** (to find a barcode) is limited to 10 a minute; search on their
  website instead.

To read them by hand: `OFF_CONTACT=you@example.com node scripts/fetch-allergens.mjs`
(`--all` reads every barcode again, not just ones older than a day).

Open Food Facts can be wrong, out of date or for a different size or country, so:

- Only add a barcode you've checked is this exact product and pack. A barcode that
  isn't on Open Food Facts, or has no ingredients there, is listed in the build log;
  you can add the product there from the pack (with their app, or on the website).
- `allergens` and `may_contain`, typed from the pack, **replace** what Open Food
  Facts says. Pick **None** when you've checked and there are none. Each list is
  separate, so you can type one and leave the other to Open Food Facts.
- With several barcodes, their lists are added together.
- If a chocolate is labelled vegan but its allergens say milk or eggs, the build log
  warns and the popup says to check the pack.

On the page a chocolate only counts as free from an allergen when its list is known
and doesn't have it: one with no allergen information is never shown as free from
anything. With "Also leave out “may contain”", its may-contain list must be known
and clear too. The 14 allergens are the UK's main ones (milk, eggs, peanuts, tree
nuts, soya, gluten, sesame, sulphites, celery, mustard, lupin, fish, crustaceans,
molluscs).

In the editor the flavour is a dropdown of that list. To add a flavour, add it to
`content/flavours.yml` and to the flavour options in `.pages.yml` (`npm test` checks
they match).

Shops are listed in [`content/shops.yml`](content/shops.yml) with their website.
The list is major shops only: supermarkets, high street chains and Ocado. In the
editor, a chocolate's shop is picked from a dropdown of those shops. To add a
shop, add it to `content/shops.yml` and to the `shop` options in `.pages.yml`
(`npm test` checks the two match).
The build downloads each shop's own site icon from that website for the page.
A shop without a website shows its initials.

You can edit the list in two ways:

1. **With a form (easiest).** Go to [app.pagescms.org](https://app.pagescms.org), sign in with
   GitHub and open this repository. You get "Chocolates" and "Shops" sections with
   forms. Saving publishes the site again automatically. The form is set up in
   [`.pages.yml`](.pages.yml).
2. **On GitHub directly.** Open a file in `content/chocolates/` and click the ✏️
   pencil. To add a new chocolate, copy an existing file.

Only record what you know. A blank field shows as "not recorded" on the page
rather than being filled in with a guess.

## Availability: how the stock checking works

Two GitHub Actions workflows share the work:

- **Check stock** ([`.github/workflows/stock-check.yml`](.github/workflows/stock-check.yml))
  runs on a computer at home, through a *self-hosted runner* labelled `stock-check`.
  Most supermarkets block GitHub's own servers but not a home connection. It gets no
  secrets, and its only permission is saving results to the `availability-data` branch.
  It runs once a day, but a quick job on GitHub's servers first looks whether any
  link is due ([`scripts/stock-due.mjs`](scripts/stock-due.mjs)); on most days none
  is, and the computer at home isn't used. If the computer is off or asleep on
  Monday morning, the next day's run does that week's check. A queued job waits up
  to a day and then lapses. The computer is kept awake while a check runs, but it
  isn't woken up for one. The checker also reads each page's barcode.
- **Publish site** ([`.github/workflows/site.yml`](.github/workflows/site.yml)) runs on
  GitHub's servers every 3 hours to collect `#VeganSelectionBox` posts, after every
  real stock check, and on every push to `main`. It adds any new barcode the checker
  read to the pack its link sells, and commits that
  ([`scripts/adopt-barcodes.mjs`](scripts/adopt-barcodes.mjs)).

Asda, Tesco, Boots and Holland & Barrett block automated visits from anywhere, so
those links rely on sightings (below).

Shop links are only checked when they're **due**, on a fixed calendar:

| | When every link is checked |
|---|---|
| Chocolate season (1 Oct – 15 Jan) | weekly, on Monday morning |
| Rest of the year | monthly, on the 1st |

All links share the same slots, so each stock check is a single run. A link checked
in late September is picked up on the season's first Monday. If a shop blocks the
checker, it's tried again at the next slot and the last good result is kept. If a
shop asks the checker to slow down, its remaining links are tried again the next
day, up to 3 times, and then wait for the next slot too.

GitHub switches off scheduled workflows in a public repository after 60 quiet
days, so *Publish site* re-enables both workflows on each scheduled run. To check
everything now, use *Re-check every shop link now* (below).

To read a product page, the checker uses the structured data shops publish for
Google Shopping first, then meta tags, then the shop's embedded page data. If
none of those work, it looks for wording like "out of stock" or "add to basket".
A failed check never wipes out the last good result. A result counts as current
until just after the next check is due (9 days in season, 35 out of season); after
that it shows as "No recent result".

Each product's stock status comes only from evidence, strongest first:

- **In stock online:** at least one link's latest current result is in stock.
- **Seen in a shop:** *Last seen* is a full date in the last 21 days.
- **Out of stock online:** current results exist and all of them say out of stock or page removed.
- **No current data:** none of the above. The page says why, for example "2 links not checked
  yet", "Tesco: shop blocked the check" or "no checkable link".

Each card also shows **Last seen**: the most recent of the date you typed (a full
date, a month, or just a year) and the last time the checker found it in stock
online.

Shared links from shop apps (with `?icid=…`, `utm_…` and so on) are tidied up
automatically, so you can paste them straight in.

Results are saved to the `availability-data` branch rather than `main`, so the
main history only contains your edits. To check everything immediately, open
**Actions → Check stock → Run workflow** and tick *Re-check every
shop link now*. Each run's summary page lists what was checked and what changed.

If a shop blocks automated checks, the page shows that for the link, and a dated
sighting covers it: either the *Last seen* date, or a price typed in with the date it
was seen (`price_seen`), which counts as seen at that shop that day, unless that
link was out of stock (by the checker or typed in) that day or since. A sighting
shows the product as *Seen* for 21 days.

**Stock you see yourself** can be typed in for a link the same way, as `stock` (`in`
or `out`) with the day you saw it (`stock_seen`). It's used when it's newer than the
checker's last real answer, and counts as current for as long as a check result does
(9 days in season, 35 out of season). This is how links at shops that block the
checker (Grape Tree, Holland & Barrett, Tesco, Asda) get a stock status.

```yaml
  - shop: Grape Tree
    url: https://www.grapetree.co.uk/whitakers-dark-chocolate-ginger-fondant-creams-150g
    auto_check: false
    stock: out
    stock_seen: 2026-12-03
```

## Prices

Every stock check also reads the price, from the same places in order: the
shop's structured data, then meta tags, then its embedded page data. It never
takes a price from loose page text, because unit prices ("£3.70/kg") and other
products' prices sit right next to the real one. If no price is found, the link
just has no price. Nothing is guessed.

For each link it keeps the latest price and when it was read, every change of
price (the last 30), and the lowest and highest price ever read, with dates.

It also picks up a crossed-out "was" price and a loyalty-card price (Nectar,
Clubcard…) when the page names them in its data.

**Prices you see yourself** can be typed in for any shop link, under that link in
the editor (or in the YAML):

```yaml
  - shop: Ocado
    url: https://www.ocado.com/products/anthon-berg-chocolate-cocktails/698996011
    auto_check: true
    size: 125g              # only if this link is a different pack from the others
    pieces:                 # pieces in this pack, if different
    price: "7.00"
    was_price: "8.99"       # the crossed-out price, if on offer
    member_price:           # Nectar / Clubcard price, if any
    offer_ends: 2026-12-29
    price_seen: 2026-12-02  # needed: a price without a date isn't used
```

A shop entry without a link can still hold a typed price. A typed price and the checker's prices sit in the same history; whichever is newer
is the current price. A price counts as current as long as a check result does (9
days in season, 35 out of season), or until the offer end date if the shop gave one. Once an offer has ended, it shows as ended.

- **Cards:** the cheapest current price and which shop, "From" when shops differ,
  price per piece, and ↓ / ↑ with the amount if a price changed in the last 30 days.
  An older price is only used when there's no current one, and then shows its age.
- **Popup:** a Prices table per link with the price, price per piece, lowest and
  highest with dates, the last change, and a price-over-time chart. Hover a step
  for its dates.
- **Sort** by cheapest or cheapest per piece. **Search** with `price:<5`,
  `price:>=2.50`, `price:2-4`, `price:drop`, `price:rise` or `price:none`. **Filter**
  by on offer, price dropped, went up, has a price, or no price yet. `price:offer`
finds what's on offer.

Price per piece uses the link's own `pieces` if given, otherwise the product's
pieces per pack when the product only comes in one size. A price is never divided
by the piece count of a different pack.

### The price reader, for shops that block the checker

Tesco, Asda, Boots and Lakeland show the checker a bot check. Nothing here tries
to get past one. Instead, the **price reader** reads a page you're looking at
yourself, in your own browser:

1. Open `/report.html` on the site once and drag **🍫 Read price** to your
   bookmarks bar. (On a phone: copy the bookmark's address from the same page.)
2. On a chocolate's page at a shop, click **Read price**. The reader page opens
   with the chocolate, the shop, the price, any was or card price and the stock,
   read with the stock checker's own code (`scripts/stock.mjs`). Check them; the
   card price in particular isn't always in a shop's data.
3. Press **Save to the site**. GitHub opens a new issue with the report filled in;
   press **Create**. The *Save a price report* workflow
   (`.github/workflows/report.yml`) writes it into the chocolate's file as a
   typed price and stock (the same fields as above), commits it, republishes
   the site and closes the issue with what changed. If something is wrong, it
   changes nothing and says why on the issue.

It also works on a **Trolley.co.uk** product page, which lists several shops'
online prices at once: tick the shops to save. Stock isn't taken from Trolley.
Trolley's terms don't allow automated access, so the stock checker never reads it.

**Pack sizes.** Under the chocolate, **Pack size** lists its sizes, with the one
the page is for picked where it can tell (the size its link is saved for, or the
weight in the page's product data); with more than one size, you choose. A report
only changes the link for that pack at the shop: a link with its size, or one with
no size recorded (which then gets that size). With none, a link is added for
that pack. **➕ Another size…** adds a new size (and its pieces, if you know
them) to the chocolate's Size(s) with its own link. When the chocolate had only
one size until then, its existing links are marked as that size (and its pieces
per pack), so they aren't taken for the new one.

**New products and shops.** For a chocolate the site doesn't have yet, pick
**➕ New product…** in the chocolate list and fill in its name (without the
brand or weight), brand, size, pieces, vegan, alcohol, barcode and flavours; the name,
brand and barcode are filled in from the page's product data where it has them.
On a shop the site doesn't have, the shop list starts on **➕ New shop…**, with
the name and website taken from the page; on Trolley, tick a shop marked "Not a
shop on the site yet". The workflow then adds the shop to `content/shops.yml`
and to the editor's shop options in `.pages.yml`, and writes the new
`content/chocolates/<name>.yml` with its shop link, price and stock. It refuses a
product or shop that's already on the site (names compared without case or
punctuation) and a new product with no shop. A flavour not on the list can be
added from the product's flavours with **➕ New flavour…** (a name and,
optionally, one emoji as its icon): it's added to `content/flavours.yml` and to
the editor's flavour options, unless it's already there under any spelling. Add a picture, allergens and the rest in the editor afterwards. A
shop added from Trolley has no website, so add one in the editor for its icon.

The bookmarklet only reads the page you're on and opens the reader page with
what it read (in the part of the address after `#`, which isn't sent to any
server). Only issues opened by the repository's owner are saved, and every value
is checked first (`scripts/report.mjs`): a known (or newly added) chocolate and shop, amounts in
pounds, a was price above the price and a card price below it, and a date in the
last 90 days. A new price replaces the link's whole typed price. The link is the
one with the same address, or the only one at that shop; with none, a link is
added. **Copy for the editor** copies the same values to type into Pages CMS
instead.

## The page

- **Liveness indicator:** a floating pill in the bottom-left corner. Green and pulsing
  for 6 hours after a check, then plain green; amber once the last check is over a week
  old, grey before any check.
  Tap it for when the list was last updated, when stock and prices were last checked,
  and when posts were last collected (and from which networks). The page never says
  how something got in, only when it was added, posted or checked.
- **Search:** matches every field (name, brand, flavours, sizes, shops, notes, stock
  status, sightings). Every word must match. Field filters like `shop:tesco`,
  `flavour:mint`, `status:out`, `alcohol:no`, `-shop:asda` and `"cookie dough"` work,
  and so do shop initials (`hb`). A misspelt word falls back to close spellings and
  the page says so.
- **Filters:** chips for stock, shop, flavour, brand, vegan, alcohol and *Free from*,
  each showing how many products it would leave. Free from works the other way to the
  rest: every allergen picked must be absent (picking Milk and Tree nuts leaves
  chocolates free from both), and a tick box also leaves out "may contain". The popup
  has an Allergens section with what it contains and may contain, where that came
  from, and a link to the product on Open Food Facts.
- **Sorting and views:** sort by stock, name, most recently in stock or seen, most
  recently checked, number of shops, pieces per pack, cheapest, or cheapest per piece. Switch between cards, a
  sortable table, and a by-shop view. The URL keeps your search, filters and view, so
  you can share them.
- **Cards** are kept minimal: the brand and name as one title, stock status, cheapest price, flavour icons
  with a count, and shop icons. Each shop icon is ringed by that link's latest result:
  ✓ in stock, ✕ out, ! couldn't check, · no data. A link with no current stock result
  but a price from the last 7 days (typed in, or saved with the price reader) gets a ✓
  too, as "Price up to date". Everything else is in the popup.
- **Build your own box:** a four-step builder (button at the top). Pick the shops you
  can get to, a budget, and the flavours you like (or none for any). It fills a box at
  the cheapest of your shops, skipping links that are out of stock: one of each
  chocolate, first ones that add a flavour you asked for, then the mix that comes to
  the most pieces in total for the budget. Each item has a Qty − / + for how many of that product to buy; products you
  set a quantity for go in first and the rest of the budget is filled around them.
  Once every chocolate that fits is in, any budget left buys more of the same,
  levelled out: each extra pack goes to the chocolate there are fewest of (best value
  first when they're level), so no one chocolate piles up. A quantity you set, even 1,
  is never topped up. The builder
  tries several ways of filling the box, including an exact best-for-the-budget one,
  and keeps the one that does best at the goal, so Most pieces never has fewer pieces
  than Most grams, and Most grams never weighs less than Most pieces. You
  get the total, pieces, price per piece, pieces per flavour across the box, and a
  shopping list per shop, with a warning for any flavour that isn't vegan. Options:
  use loyalty-card prices, leave out alcohol, only labelled vegan, leave out boxes
  where any flavour isn't vegan, and *Any allergies?*: allergens the box must be free
  from (and optionally "may contain"), worked out as in the Free from filter. Budget presets go from £15 to £75. Only
  chocolates with a known price can be budgeted; ones without are left out.
  When the box has mints and other flavours, a tip says to keep the mints in their own
  bag or tub, as their scent can make the others taste minty.
  The last step has a *Fill the box for* panel: one goal, **Most pieces** (the
  default, the most pieces in total), **Most grams** (the most chocolate by weight,
  from the pack sizes, e.g. "200g carton" or "5 x 53g"; the third tile then shows the
  box's weight and price per 100g) or **Most variety** (packs that add flavours not yet
  in the box, then cheaper packs so more different chocolates fit), plus two extras.
  **Fewest shops** fills from one shop and only adds another (whichever gives the best
  box) when nothing more fits, using a dearer link at a shop already in the box if need
  be. When a shop that sells a chocolate for less joins the box, that chocolate moves
  to it and the money saved goes back into the box. **Only selected flavours** keeps packs where every flavour is one you picked,
  rather than any. An option that can't apply is greyed out, with a "?" button whose tooltip says why:
  only selected flavours needs flavours picked, fewest shops needs more than one shop,
  and most variety is off when only one flavour is picked with only selected flavours
  on. An option that would give exactly the box you have now (the same chocolates, the
  same number of each, from the same links) is greyed out too; this isn't checked on a
  saved or shared box. The tooltip shows when you hover the option or the "?", or tab
  to the "?"; it stays while the pointer is over it, and Escape hides it without
  closing the builder. Screen readers read the reason with the option and the button. Changing an option on a saved or shared box makes it your own box again.
- **Sightings from social media:** people post on Bluesky or Mastodon with
  `#VeganSelectionBox`, naming the chocolate, the shop and (optionally) the price. Every
  3 hours the job collects those posts; each build matches them to a chocolate (it must
  name most of the product's name, and only one product can fit), a shop on the list,
  and a price (`£3.50` or `99p`). Matched posts show in the product's popup under
  *Spotted on social media* and count as a sighting ("posted today · Tesco"). Their
  prices are shown with the post but not used as the product's price. Posts that don't
  match a chocolate are listed in the run's summary page, so you can add the product.
  A finished box has its own short link (`/#box=wutoiyqp2-b20`, also shown in the address bar) that opens
  the same chocolates again with the latest prices. Under the box, the **Share this box**
  section is always open, with a preview of the image (1080 × 1350) beside the options:
  **Share image and post** hands the image plus a ready-made post (what's in the box,
  the total, the hashtag and the link) to the device's share sheet; where there isn't
  one that takes images, it downloads the image and copies the post. Then **Copy link**,
  **Copy shopping list** and **Download shopping list** (a .txt file, shop by shop, with
  a box to tick for each pack and the box's link).
  *Include prices* (remembered on the device) can be turned off for a gift: the
  link, image, post and shopping list then leave out prices and the budget, and the link
  (`-n`) opens the box with prices hidden, with a *Show prices* button. Boxes saved on
  the device by earlier versions are still listed under *Your saved boxes* on the first step.
  In the link each chocolate is 4 letters (plus a count if more than one), and each shop
  and flavour 3, made from a hash of its file name or name by `scripts/codes.mjs`, so adding
  products doesn't change existing links. Renaming a product's file does change its code:
  old links then say that chocolate is no longer on the site. Older `#box?p=…` links still open.
  Posts sharing a box are kept apart: posts that link to `/#box`,
  or say they built or packed a box, show under *Boxes people built* at the end of the
  builder and never count as a sighting of a chocolate.
  To hide a post, paste its link into **Social media posts → Hidden posts** in the
  editor (`content/social.yml`).
  Instagram, Threads and Facebook only allow hashtag search to approved Meta business
  apps, and X charges for reading posts, so those networks aren't collected.
- **Picked posts:** posts you find anywhere (Reddit, Facebook, TikTok, Instagram,
  YouTube) go in **Social media posts → Picked posts** in the editor
  (`content/social.yml`, `picked_posts`): the link, who posted it and when (both
  optional), a short note in your own words on what's in it, the chocolates it
  mentions (their file names), and a *Picture* (the post's photo or a screenshot,
  uploaded in the editor and saved in `site/images`) with a few words on what it
  shows. Each shows under *Spotted on social media* in the popup of every chocolate
  listed, and with the latest hashtag posts below the cards on the main page, newest
  first (a post with no date goes last, so add the date when you know it). A card has
  the picture, who posted it and when, the note, and two buttons: **Build this box**
  and **Open on** the network, which opens the post in a new tab. Nothing is loaded
  from the network itself: the picture is the copy saved on the site. Hashtag posts
  get their first photo the same way (the build saves a copy), and a post without a
  picture gets a tile in its network's colour.
  **Build this box** opens the box builder on the post's chocolates, one of each, at
  any shop, raising the budget to fit if needed. Any that aren't available right now
  (out of stock, no price, or ruled out by the allergy or alcohol choices) are
  highlighted and swapped for the nearest match: one with its flavours (best of all a
  mixed box with that very flavour in it, like Monty Bojangles' Vegan Truffle Selection
  for Cocoberry Blush), then the same brand, the same kind (truffles for truffles),
  alcohol or not, and a similar pack size and price. Two from one brand can share one
  swap. A saved or shared
  box link swaps the same way. A chocolate that isn't made any more stays on the site
  with *Discontinued* ticked (`discontinued: true`): it's marked discontinued, listed
  last, never put in a box, and swapped for the nearest match when a post or a box link
  includes it. A pack whose pieces aren't individually wrapped (like Whitakers' 90g
  and 100g boxes, which is why only their 150g boxes are listed) has *Pieces individually wrapped* unticked on its shop link (`wrapped: false`):
  the popup says so and the box builder leaves that pack out.
  One only sold online, not in high street shops, has *Online only*
  ticked (`online_only: true`) and is treated the same way. Tick *Shows a whole box or tin* (`box: true`) for a
  post showing a finished box: it also shows under *Boxes people built* at the end of
  the box builder, even when none of its chocolates are on the site. The build warns
  about a chocolate name that doesn't exist and a post linked to no chocolate and not
  marked as a box (which doesn't show). TikTok posts get their date from the video's
  address. Picked posts don't count as sightings.
- **Popup:** click a card for everything known: a per-shop table with the current
  result, how it was read, when it was checked, how long it's been that way, when it
  was last in stock, the % of the last 30 days it was in stock, and a 30-day timeline.
  Each popup has its own link (e.g. `…/#nomo-mini-bars-140g`).

## One-time setup

1. Merge this into `main`, or keep it as the default branch: the 3-hourly schedule
   and the manual *Run workflow* button both use the default branch. If the Actions
   tab is empty, turn Actions on in **Settings → Actions → General** (*Allow all
   actions*).
2. In the repo go to **Settings → Pages** and set *Source* to **GitHub Actions**.
3. In **Settings → Actions → General → Workflow permissions**, choose **Read and write**
   so the checker can save its results.
4. Optional, only if the run's summary says Bluesky refused the search: create a free
   app password in Bluesky (**Settings → Privacy and security → App passwords**) and
   add it in **Settings → Secrets and variables → Actions** as `BSKY_HANDLE` (e.g.
   `you.bsky.social`) and `BSKY_APP_PASSWORD`. To read more Mastodon servers than
   mastodon.social, add a variable `MASTODON_INSTANCES` (e.g.
   `mastodon.social,mastodon.online`).
5. Run the workflow once from the Actions tab. The site is published at
   `https://<your-username>.github.io/vegan-chocolate-tub/` (the address follows the
   repository's name: rename the repository in **Settings → General** to change it,
   or add your own domain under **Settings → Pages**).

### The domain: veganselectionbox.co.uk

At the registrar (Spaceship), in the domain's DNS records, remove any parking or
redirect records for `@` and `www`, then add:

| Type | Host | Value |
|---|---|---|
| A | @ | 185.199.108.153, 185.199.109.153, 185.199.110.153, 185.199.111.153 (one record each) |
| AAAA | @ | 2606:50c0:8000::153, 2606:50c0:8001::153, 2606:50c0:8002::153, 2606:50c0:8003::153 (one record each) |
| CNAME | www | mariawarnes.github.io |

Then in the repo's **Settings → Pages**, enter `veganselectionbox.co.uk` as the custom
domain and, once the check passes, tick **Enforce HTTPS**. To stop anyone else using
the domain with GitHub Pages, verify it under your account's **Settings → Pages**
(it gives you a TXT record to add at the registrar). The page's canonical address,
`robots.txt` and `sitemap.xml` already point to https://veganselectionbox.co.uk/.

## Running locally

```bash
npm install
npm run preview   # builds into _site/ and serves on http://localhost:8080
npm run check     # check due shop links now (writes data/availability.json)
npm test          # tests for stock and price detection, and scheduling
```
