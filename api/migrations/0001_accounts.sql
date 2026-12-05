CREATE TABLE account (
  id TEXT PRIMARY KEY, handle TEXT NOT NULL UNIQUE, display TEXT NOT NULL,
  avatar TEXT NOT NULL DEFAULT '', role TEXT NOT NULL DEFAULT 'user' CHECK(role IN ('user','mod','admin')),
  state TEXT NOT NULL DEFAULT 'active', created INTEGER NOT NULL
);
CREATE TABLE identity (
  provider TEXT NOT NULL, subject TEXT NOT NULL, account TEXT NOT NULL REFERENCES account(id),
  created INTEGER NOT NULL, PRIMARY KEY(provider,subject)
);
CREATE TABLE session (
  id_hash TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES account(id), created INTEGER NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX session_expiry ON session(expires);
CREATE TABLE login_attempt (
  state TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, provider TEXT NOT NULL, return_path TEXT NOT NULL,
  verifier TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX login_expiry ON login_attempt(expires);
CREATE TABLE device (
  key TEXT PRIMARY KEY, account TEXT NOT NULL REFERENCES account(id), name TEXT NOT NULL, linked INTEGER NOT NULL,
  last_seen INTEGER NOT NULL, revoked INTEGER
);
CREATE INDEX account_devices ON device(account,revoked);
CREATE TABLE device_link (
  user_code TEXT PRIMARY KEY, device_code_hash TEXT NOT NULL UNIQUE, key TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
  account TEXT REFERENCES account(id), expires INTEGER NOT NULL
);
CREATE INDEX link_expiry ON device_link(expires);
CREATE TABLE subscription (
  account TEXT NOT NULL REFERENCES account(id), mod TEXT NOT NULL, state TEXT NOT NULL CHECK(state IN ('subscribed','unsubscribed')),
  changed_at INTEGER NOT NULL, PRIMARY KEY(account,mod)
);
