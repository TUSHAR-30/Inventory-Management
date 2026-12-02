# ToyStock AI

Shop inventory with image recognition: photograph a product and the app tells
you which inventory item it is (CLIP ViT-L-14 embeddings + nearest-neighbour search).

```
backend/    FastAPI API and AI engine; data in Postgres (Supabase), photos in S3 storage
frontend/   React + Vite web app (mobile-first)
```

## Backend

First-time setup (Windows, Python 3.13):

```
cd backend
python -m venv venv
venv\Scripts\python -m pip install -r requirements.txt
```

Settings go in `backend/.env` (git-ignored; never share it):

```
DATABASE_URL=postgresql://...      # Supabase: Connect -> Direct -> Session pooler (port 5432)
S3_ENDPOINT=https://<project>.supabase.co/storage/v1/s3
S3_REGION=ap-south-1
S3_ACCESS_KEY_ID=...               # Supabase: Project Settings -> Storage -> S3 Access Keys
S3_SECRET_ACCESS_KEY=...
S3_BUCKET=toystock                 # a PRIVATE bucket; without S3_BUCKET photos stay in backend/public
```

The database needs the `vector` extension (Supabase: Database -> Extensions).
The app's tables live in their own `toystock` schema and are created on start.
Check the settings with `venv\Scripts\python check_setup.py`.

**The app needs internet**: every scan and sale reads and writes the online
database. If the shop's internet is down, billing stops until it's back.

Run:

```
cd backend
venv\Scripts\python -m uvicorn main:app --reload
```

API docs: http://localhost:8000/docs

Maintenance:

```
venv\Scripts\python check_setup.py      # are the database and photo storage reachable?
venv\Scripts\python backup_db.py --keep 30   # copy the database to data/backups/ (run daily)
venv\Scripts\python test_api.py         # end-to-end API test (real AI model)
venv\Scripts\python test_orders.py      # order tests (fast)
venv\Scripts\python test_auth.py        # who may call what: owner login + customer site (fast)
venv\Scripts\python test_browse.py      # paged Inventory / catalogue lists (fast)
venv\Scripts\python test_reports.py     # purchase prices, profit, reports, customers (fast)
venv\Scripts\python test_images.py      # rotate / crop / main photo (fast)
venv\Scripts\python test_multi.py       # multi-item scan rules (fast, stand-in AI)
venv\Scripts\python reindex.py --eval   # recognition accuracy report
venv\Scripts\python reindex.py          # rebuild all embeddings (back up first)
```

The tests never touch your data: each run makes its own empty schema in the
database (deleted at the end) and a temporary photo folder. They need
`DATABASE_URL` (or a separate `TEST_DATABASE_URL`) in `.env`.

**Backups.** `backup_db.py` saves the database (not the photos, which stay in
storage) as JSON files in `backend/data/backups/<date-time>/`. To restore one
(this replaces everything in the database):
`venv\Scripts\python migrate_to_db.py --apply --replace --from data/backups/<date-time>`.

**Moving from the old JSON files** (one time): stop the backend, then
`venv\Scripts\python migrate_to_db.py` (dry run), then `... --apply`. It copies
`backend/data/*.json` and `backend/public/PRODUCTS|GALLERY` into the database and
storage and never changes the old files.

## Frontend

React + TypeScript + Vite + Tailwind, mobile-first. Screens: Scan (home),
Inventory, Product detail, Add product, Settings.

Development (backend must be running on :8000; Vite forwards API calls to it):

```
cd frontend
npm install
npm run dev          # http://localhost:5173 (safe for phones; refresh by hand after code changes)
npm run dev:hot      # same, with live reload - desktop only: on a phone it reloads
                     # the page when the camera opens and the photo is lost
```

Production (one server, one address):

```
cd frontend
npm run build        # writes frontend/dist, which FastAPI serves automatically
cd ../backend
venv\Scripts\python -m uvicorn main:app --host 0.0.0.0 --port 8000
```

Using it on a phone: connect the phone to the same Wi-Fi and open
`http://<this-PC's-IP>:8000` (or `:5173` in development). "Take photo" opens
the phone's camera app, which works over plain HTTP. Windows Firewall may ask
to allow Python/Node on private networks.

## Owner login and the customer site

**Customers** (no login) use `/catalog`: products with photos, prices and an
*In stock / Only a few left / Sold out* label, search and filters, and
"Find by photo" (they draw a box around each toy in their photo, up to 5, and
see for each one whether the shop has it; boxes around empty wall/table say
"couldn't find"; their photo is never saved). They can't see stock counts, orders or settings, and can't
change anything. Opening the shop's plain address also shows the catalogue.

**The owner** logs in with a password to use everything else. The first time
the app is opened you're asked to choose it (this works only from the shop's
own Wi-Fi, never through an internet tunnel). Each phone stays logged in for
30 days. Settings → *Owner account* shows the customer link and lets you change
the password (which logs out every other phone) or log out.

How it's enforced (`backend/auth.py`): every API endpoint is owner-only unless
it is explicitly marked `@auth.public`, so new features are protected by
default. Customer endpoints live under `/public/...` and never include exact
stock. After 5 wrong passwords a visitor waits 5 minutes. Customer photo
searches are limited to 20 toys (marked boxes) an hour per visitor, one search at a time.

**Forgot the password?** On the shop PC run `venv\Scripts\python reset_password.py` in
`backend`, then open the app from the shop Wi-Fi and choose a new one.

## Multi-item scan (several products in one photo)

Scan page -> **Many items**: one photo of everything on the counter, then
choose how the items are found:

- **I'll mark the items** (fast): drag across each item to draw a box (drag a
  box to move it, its bottom corners to resize, x to remove), then *Match*.
  Only matching runs: about 2 s per item (3 items ~7-9 s).
- **Find them automatically**: the AI finds the items itself (~20-35 s).

Either way you get the same review. In automatic mode the app finds each item
(OWLv2 object finder), recognises it with the normal product search, and shows
the photo with numbered boxes and a list to review: confident
items in front are ticked; "not sure" items, items in the background (smaller,
e.g. on a shelf) and unknown items are not. **Change** fixes an item and also
teaches the AI (the cut-out is saved as a hidden reference photo). The same
product twice becomes quantity 2. **Add N items** puts them in the order.

- Takes ~20-35 s per photo on this PC's CPU (the first one after starting the
  app is slower: the finder loads on first use, ~600 MB of memory).
- The finder model (~600 MB) is downloaded once from Hugging Face the first
  time; after that everything runs offline. Needs `transformers` (in
  requirements.txt).
- Best results: items a little apart, photo from above or in front, good light.
- How it decides (`backend/multi_scan.py`): candidate boxes -> drop empty
  table/shelf patches -> recognise all cut-outs in one batch -> best match wins
  (a box around a whole group, or a picture printed on a box, matches worse
  than the real item) -> pieces of one item are merged.

