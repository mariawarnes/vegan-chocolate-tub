# 🎄 The Vegan Chocolate Tub

A festive web page listing vegan and accidentally vegan individually wrapped
chocolates for a homemade Christmas tub. It shows where to buy each one and
whether it's in stock right now.

## Editing the list

Each chocolate is one small, readable file in [`content/chocolates/`](content/chocolates/):

```yaml
name: Bendick's Bittermints
brand: Bendick's
vegan: certified            # certified | accidentally | check
contains_alcohol: "no"      # "no" | "some" | "yes"
sizes:
  - 200g carton (11 pieces)
flavours:
  - flavour: Mint
    qty: 11                 # how many of this flavour per pack (blank if unknown)
shops:
  - shop: Tesco
    url: https://www.tesco.com/groceries/en-GB/products/255579074
    auto_check: true        # check this link for stock automatically
availability: widely        # auto | widely | in-store | seasonal | discontinued
last_seen: 2025-12          # optional: 2025-12-03, 2025-12 or just 2025
seen_where: Tesco Extra
notes: Registered with The Vegan Society.
```

You can edit the list in two ways:

1. **With a form (easiest).** Go to [app.pagescms.org](https://app.pagescms.org), sign in with
   GitHub and open this repository. You get a "Chocolates" list with a form for
   each one. Saving publishes the site again automatically. The form is set up in
   [`.pages.yml`](.pages.yml).
2. **On GitHub directly.** Open a file in `content/chocolates/` and click the ✏️
   pencil. To add a new chocolate, copy an existing file.

## Availability: how the stock checking works

A GitHub Action ([`.github/workflows/site.yml`](.github/workflows/site.yml)) runs
every 3 hours. Each run only checks the shop links that are **due**, so how often a
link is checked depends on its last result:

| Last result | Chocolate season (1 Oct – 15 Jan) | Rest of the year |
|---|---|---|
| Out of stock (watching for a restock) | every ~6 h | daily |
| In stock | every ~12 h | every 2 days |
| Just changed (to confirm it wasn't a blip) | within 6 h | within 6 h |
| Page gone or delisted | weekly | weekly |
| Shop blocked the checker / error | backs off: 12 h → 24 h → 48 h … up to a week | same |

To read a product page, the checker uses the structured data shops publish for
Google Shopping first, then meta tags, then the shop's embedded page data. If
none of those work, it looks for wording like "out of stock" or "add to basket".
A failed check never wipes out the last good result. Results older than a week
are shown as unknown.

The page combines this into one **Available** badge per chocolate:

- **In stock online** – at least one shop link was in stock in the last week.
- **Spotted in store** – *Last seen* is a full date in the last 3 weeks. Use this
  for places that can't be checked online, like TK Maxx and Polish shops.
- **Widely available / In shops only / Seasonal / Discontinued** – from the
  *Availability* field.
- **Out of stock online** – every checked link says out of stock. The badge also
  shows when it was last seen in stock.

Each card also shows **Last seen**: the most recent of the date you typed (a full
date, a month, or just a year) and the last time the checker found it in stock
online.

Shared links from shop apps (with `?icid=…`, `utm_…` and so on) are tidied up
automatically, so you can paste them straight in.

Results are saved to the `availability-data` branch rather than `main`, so the
main history only contains your edits. To check everything immediately, open
**Actions → Check stock & publish site → Run workflow** and tick *Re-check every
shop link now*. Each run's summary page lists what was checked and what changed.

Some big supermarket sites (Tesco, Sainsbury's) often block automated checks. If
they do, the page says so, and the *Last seen* field covers it.

## The page

Each chocolate is a small card showing its name, brand, availability, flavour icons
(with how many of each) and shop icons. A shop icon's ring is green for in stock,
red for out of stock and gold when it couldn't be checked. 🍸 means it contains
alcohol and ❓ means it might not be vegan, so check the label. Click a card for
the full details. Each popup has its own link (e.g. `…/#nomo-sharing-box`) that you
can share.

## One-time setup

1. Merge this into `main`.
2. In the repo go to **Settings → Pages** and set *Source* to **GitHub Actions**.
3. In **Settings → Actions → General → Workflow permissions**, choose **Read and write**
   so the checker can save its results.
4. Run the workflow once from the Actions tab. The site is published at
   `https://<your-username>.github.io/vegan-chocolate-tub/`.

## Running locally

```bash
npm install
npm run preview   # builds into _site/ and serves on http://localhost:8080
npm run check     # check due shop links now (writes data/availability.json)
npm test          # tests for the stock detection and scheduling
```
