# ToyStock AI

Shop inventory with image recognition: photograph a product and the app tells
you which inventory item it is (CLIP ViT-L-14 embeddings + nearest-neighbour search).

```
backend/    FastAPI API, AI engine, data (products.json) and product photos
frontend/   React + Vite web app (mobile-first)
```

## Backend

First-time setup (Windows, Python 3.13):

```
cd backend
python -m venv venv
venv\Scripts\python -m pip install -r requirements.txt
```

Run:

```
cd backend
venv\Scripts\python -m uvicorn main:app --reload
```

API docs: http://localhost:8000/docs

Maintenance:

```
venv\Scripts\python test_api.py         # end-to-end API test
venv\Scripts\python test_orders.py      # order tests (fast, uses a temporary copy of the data)
venv\Scripts\python test_auth.py        # who may call what: owner login + customer site (fast)
venv\Scripts\python test_browse.py      # paged Inventory / catalogue lists (fast)
venv\Scripts\python test_reports.py     # purchase prices, profit, reports, customers (fast)
venv\Scripts\python test_images.py      # rotate / crop / main photo (fast)
venv\Scripts\python reindex.py --eval   # recognition accuracy report
venv\Scripts\python reindex.py          # backup + rebuild all embeddings
```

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
"Find by photo". They can't see stock counts, orders or settings, and can't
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
searches are limited to 10 an hour per visitor, one at a time.

**Forgot the password?** On the shop PC delete `backend/data/auth.json`, then
open the app from the shop Wi-Fi and choose a new one.

