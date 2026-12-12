CREATE TABLE IF NOT EXISTS blog_discovery_observations (
  property TEXT NOT NULL,
  day TEXT NOT NULL,
  shard INTEGER NOT NULL,
  observations TEXT NOT NULL,
  PRIMARY KEY(property,day,shard)
) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS blog_discovery_sync (
  id INTEGER PRIMARY KEY CHECK(id=1),
  property TEXT,
  end_day TEXT,
  last_success INTEGER,
  status TEXT NOT NULL DEFAULT 'waiting',
  owner TEXT,
  lease_until INTEGER NOT NULL DEFAULT 0,
  retry_at INTEGER NOT NULL DEFAULT 0
);
INSERT OR IGNORE INTO blog_discovery_sync(id) VALUES(1);

CREATE TABLE IF NOT EXISTS blog_discovery_canonicals (
  property TEXT NOT NULL,
  url TEXT NOT NULL,
  inspected_at INTEGER NOT NULL,
  google_canonical TEXT,
  user_canonical TEXT,
  verdict TEXT,
  PRIMARY KEY(property,url)
) WITHOUT ROWID;
