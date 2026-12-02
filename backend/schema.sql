-- ToyStock tables. Safe to run again (everything is IF NOT EXISTS).
-- Runs inside the app's own schema (search_path), see db.py.
-- The "vector" type comes from the pgvector extension (Supabase: Database -> Extensions).

CREATE TABLE IF NOT EXISTS products (
    id          text PRIMARY KEY,
    seq         bigint GENERATED ALWAYS AS IDENTITY,  -- keeps the order products were added
    name        text NOT NULL,
    description text NOT NULL DEFAULT '',
    category    text NOT NULL DEFAULT '',
    quantity    integer NOT NULL DEFAULT 0 CHECK (quantity >= 0),
    price       double precision NOT NULL DEFAULT 0,
    cost        double precision,                 -- purchase price, NULL = not set
    folder      text NOT NULL,                    -- photo folder name in storage
    model       text NOT NULL DEFAULT '',         -- AI model of the embeddings
    created_at  timestamptz NOT NULL DEFAULT now(),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX IF NOT EXISTS products_name_unique ON products (lower(btrim(name)));
CREATE UNIQUE INDEX IF NOT EXISTS products_folder_unique ON products (lower(folder));

CREATE TABLE IF NOT EXISTS product_images (
    id          text PRIMARY KEY,
    product_id  text NOT NULL REFERENCES products(id) ON DELETE CASCADE,
    position    integer NOT NULL,                 -- 0 = main photo
    file        text,                             -- NULL = legacy fingerprint without a photo
    source      text NOT NULL DEFAULT 'upload',
    public      boolean NOT NULL DEFAULT false,   -- shown to customers
    embedding   vector NOT NULL,                  -- CLIP fingerprint (768 numbers for ViT-L-14)
    created_at  timestamptz NOT NULL DEFAULT now(),
    edited_at   timestamptz
);
CREATE INDEX IF NOT EXISTS product_images_product ON product_images (product_id, position);

CREATE TABLE IF NOT EXISTS orders (
    id             text PRIMARY KEY,
    number         integer NOT NULL UNIQUE,      -- receipt number, no gaps (see orders.py)
    status         text NOT NULL,
    created_at     timestamptz NOT NULL,
    customer_phone text,
    payment_status text,
    data           jsonb NOT NULL                 -- the whole order (items, returns, payment...)
);
CREATE INDEX IF NOT EXISTS orders_created ON orders (created_at);

CREATE TABLE IF NOT EXISTS settings (            -- shop details, owner password
    key   text PRIMARY KEY,
    value jsonb NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (            -- owner logins
    digest     text PRIMARY KEY,
    data       jsonb NOT NULL,
    expires_at timestamptz NOT NULL
);

CREATE TABLE IF NOT EXISTS gallery_photos (
    id         text PRIMARY KEY,
    position   integer NOT NULL,
    caption    text NOT NULL DEFAULT '',
    width      integer NOT NULL,
    height     integer NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);
