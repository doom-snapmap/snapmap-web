CREATE TABLE mod (
  id TEXT PRIMARY KEY,
  owner TEXT NOT NULL REFERENCES account(id),
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL, summary TEXT NOT NULL DEFAULT '', body_md TEXT NOT NULL DEFAULT '',
  body_html TEXT NOT NULL DEFAULT '', homepage TEXT NOT NULL DEFAULT '', tags TEXT NOT NULL DEFAULT '[]',
  state TEXT NOT NULL CHECK (state IN ('listed','unlisted','unpublished','removed')),
  removed_reason TEXT, moderated INTEGER NOT NULL DEFAULT 0,
  head_seq INTEGER NOT NULL DEFAULT 0, subscribers INTEGER NOT NULL DEFAULT 0,
  retained_bytes INTEGER NOT NULL DEFAULT 0, created INTEGER NOT NULL, updated INTEGER NOT NULL
);
CREATE INDEX mod_owner ON mod(owner);
CREATE INDEX mod_updated ON mod(state,updated DESC,id);
CREATE INDEX mod_newest ON mod(state,created DESC,id);
CREATE INDEX mod_popular ON mod(state,subscribers DESC,id);
CREATE TABLE release (
  mod TEXT NOT NULL REFERENCES mod(id), seq INTEGER NOT NULL, unit TEXT NOT NULL,
  label TEXT NOT NULL, notes_md TEXT NOT NULL, bytes INTEGER NOT NULL, changed_bytes INTEGER NOT NULL,
  roots TEXT NOT NULL, removed_roots TEXT NOT NULL, changed_roots TEXT NOT NULL,
  requires TEXT NOT NULL, product_min TEXT NOT NULL, created INTEGER NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('live','retired','removed')),
  PRIMARY KEY(mod,seq)
);
CREATE INDEX release_live ON release(mod,state,seq DESC);
CREATE INDEX release_identity ON release(mod,unit,seq DESC);
-- Large placeable-root lists can exceed D1's row size. Most releases stay inline.
CREATE TABLE release_section (
  mod TEXT NOT NULL, seq INTEGER NOT NULL, field TEXT NOT NULL, part INTEGER NOT NULL, value TEXT NOT NULL,
  PRIMARY KEY(mod,seq,field,part), FOREIGN KEY(mod,seq) REFERENCES release(mod,seq)
) WITHOUT ROWID;
CREATE TABLE mod_media (mod TEXT NOT NULL REFERENCES mod(id), key TEXT NOT NULL, kind TEXT NOT NULL, position INTEGER NOT NULL, PRIMARY KEY(mod,key));
CREATE TABLE report (id INTEGER PRIMARY KEY, mod TEXT NOT NULL REFERENCES mod(id), reporter TEXT NOT NULL REFERENCES account(id), reason TEXT NOT NULL, state TEXT NOT NULL, created INTEGER NOT NULL);
CREATE INDEX report_open ON report(state,created);
CREATE TABLE audit (id INTEGER PRIMARY KEY, actor TEXT NOT NULL REFERENCES account(id), action TEXT NOT NULL, target TEXT NOT NULL, detail TEXT NOT NULL, at INTEGER NOT NULL);

-- A committed generation invalidates delayed D1 writers and older DO claim replacements.
CREATE TABLE workshop_generation (id TEXT PRIMARY KEY, gen INTEGER NOT NULL, dirty INTEGER NOT NULL, checked_at INTEGER NOT NULL DEFAULT 0);
CREATE INDEX workshop_dirty ON workshop_generation(dirty,checked_at,id);
CREATE TABLE workshop_guard (id TEXT NOT NULL, gen INTEGER NOT NULL);
CREATE TRIGGER workshop_check_guard BEFORE INSERT ON workshop_guard BEGIN
  SELECT CASE WHEN NOT EXISTS(SELECT 1 FROM workshop_generation WHERE id=NEW.id AND gen=NEW.gen)
    THEN RAISE(ABORT,'stale workshop operation') END;
  SELECT RAISE(IGNORE);
END;
-- Historical provenance survives R2 retirement. Identical blobs occupy a single row per mod.
CREATE TABLE workshop_blob (mod TEXT NOT NULL REFERENCES mod(id), sha BLOB NOT NULL, bytes INTEGER NOT NULL, last_seq INTEGER NOT NULL, PRIMARY KEY(mod,sha)) WITHOUT ROWID;
CREATE INDEX workshop_blob_owners ON workshop_blob(sha,mod);
CREATE TABLE workshop_block (mod TEXT NOT NULL REFERENCES mod(id), sha BLOB NOT NULL, PRIMARY KEY(mod,sha)) WITHOUT ROWID;
CREATE INDEX workshop_block_sha ON workshop_block(sha);
CREATE TABLE workshop_block_job (mod TEXT PRIMARY KEY REFERENCES mod(id), fence INTEGER NOT NULL, blocked INTEGER NOT NULL, reason TEXT NOT NULL, after_sha TEXT NOT NULL DEFAULT '');

CREATE TRIGGER workshop_mod_cap BEFORE UPDATE OF retained_bytes ON mod BEGIN
  SELECT CASE WHEN NEW.retained_bytes > 10737418240 THEN RAISE(ABORT,'workshop mod quota') END;
  SELECT CASE WHEN NEW.retained_bytes + (SELECT COALESCE(SUM(retained_bytes),0) FROM mod
    WHERE owner=NEW.owner AND id<>NEW.id) > 53687091200 THEN RAISE(ABORT,'workshop account quota') END;
END;
CREATE VIRTUAL TABLE mod_fts USING fts5(name,summary,body_md,tags,content='mod',content_rowid='rowid');
CREATE TRIGGER mod_fts_insert AFTER INSERT ON mod BEGIN
  INSERT INTO mod_fts(rowid,name,summary,body_md,tags) VALUES(NEW.rowid,NEW.name,NEW.summary,NEW.body_md,NEW.tags);
END;
CREATE TRIGGER mod_fts_update AFTER UPDATE OF name,summary,body_md,tags ON mod BEGIN
  INSERT INTO mod_fts(mod_fts,rowid,name,summary,body_md,tags) VALUES('delete',OLD.rowid,OLD.name,OLD.summary,OLD.body_md,OLD.tags);
  INSERT INTO mod_fts(rowid,name,summary,body_md,tags) VALUES(NEW.rowid,NEW.name,NEW.summary,NEW.body_md,NEW.tags);
END;
CREATE TABLE workshop_revision (revision INTEGER NOT NULL);
INSERT INTO workshop_revision VALUES(0);
CREATE TRIGGER mod_insert_revision AFTER INSERT ON mod BEGIN UPDATE workshop_revision SET revision=revision+1; END;
CREATE TRIGGER mod_update_revision AFTER UPDATE ON mod BEGIN UPDATE workshop_revision SET revision=revision+1; END;
CREATE TRIGGER subscription_insert_mod AFTER INSERT ON subscription WHEN NEW.state='subscribed' BEGIN
  UPDATE mod SET subscribers=subscribers+1 WHERE id=NEW.mod;
END;
CREATE TRIGGER subscription_update_mod AFTER UPDATE OF state ON subscription WHEN OLD.state<>NEW.state BEGIN
  UPDATE mod SET subscribers=subscribers+(NEW.state='subscribed')-(OLD.state='subscribed') WHERE id=NEW.mod;
END;
CREATE TRIGGER subscription_delete_mod AFTER DELETE ON subscription WHEN OLD.state='subscribed' BEGIN
  UPDATE mod SET subscribers=subscribers-1 WHERE id=OLD.mod;
END;

ALTER TABLE mod ADD COLUMN prior_state TEXT;
CREATE TRIGGER workshop_blocked_insert BEFORE INSERT ON workshop_blob WHEN EXISTS(SELECT 1 FROM workshop_block WHERE sha=NEW.sha) BEGIN
  SELECT RAISE(ABORT,'workshop blocked blob');
END;


