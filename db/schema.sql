CREATE TABLE producto (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  sku TEXT NOT NULL UNIQUE,
  barcode TEXT NOT NULL,
  category TEXT NOT NULL,
  price NUMERIC NOT NULL,
  cost NUMERIC NOT NULL,
  vat SMALLINT NOT NULL,
  stock INTEGER NOT NULL,
  minimum_stock INTEGER NOT NULL,
  color TEXT NOT NULL,
  icon TEXT NOT NULL,
  module TEXT NOT NULL,
  base_unit TEXT NOT NULL,
  laboratory TEXT,
  active_ingredient TEXT,
  sale_condition TEXT
);

CREATE TABLE lote (
  id TEXT PRIMARY KEY,
  producto_id TEXT NOT NULL REFERENCES producto(id),
  expiry DATE NOT NULL,
  quantity INTEGER NOT NULL,
  status TEXT NOT NULL
);

CREATE TABLE kardex_entry (
  id TEXT PRIMARY KEY,
  date TEXT NOT NULL,
  kind TEXT NOT NULL,
  detail TEXT NOT NULL,
  quantity INTEGER NOT NULL,
  unit_cost NUMERIC NOT NULL,
  balance NUMERIC NOT NULL
);

CREATE TABLE purchase_entry (
  id TEXT PRIMARY KEY,
  supplier TEXT NOT NULL,
  product TEXT NOT NULL,
  presentation TEXT NOT NULL,
  baseUnits INTEGER NOT NULL,
  total NUMERIC NOT NULL,
  date TEXT NOT NULL
);

CREATE TABLE sifen_document (
  id TEXT PRIMARY KEY,
  state TEXT NOT NULL,
  cdc TEXT NOT NULL,
  number TEXT NOT NULL,
  customer TEXT NOT NULL,
  ruc TEXT NOT NULL,
  total NUMERIC NOT NULL,
  date TEXT NOT NULL
);
