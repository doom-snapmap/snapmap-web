-- Listing activity is independent of the author's release and metadata timestamps.
ALTER TABLE mod ADD COLUMN upvotes INTEGER NOT NULL DEFAULT 0;
ALTER TABLE mod ADD COLUMN comments INTEGER NOT NULL DEFAULT 0;
CREATE INDEX mod_rated ON mod(state, upvotes DESC, id);
CREATE INDEX mod_discussed ON mod(state, comments DESC, id);

CREATE TABLE mod_comment (
  id TEXT PRIMARY KEY,
  mod TEXT NOT NULL REFERENCES mod(id) ON DELETE CASCADE,
  parent TEXT REFERENCES mod_comment(id) ON DELETE CASCADE,
  author TEXT REFERENCES account(id),
  body_md TEXT NOT NULL, body_html TEXT NOT NULL,
  created TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE INDEX mod_comment_mod ON mod_comment(mod, created, id);
CREATE INDEX mod_comment_parent ON mod_comment(parent);

CREATE TABLE mod_reaction (
  id INTEGER PRIMARY KEY,
  mod TEXT NOT NULL REFERENCES mod(id) ON DELETE CASCADE,
  comment TEXT REFERENCES mod_comment(id) ON DELETE CASCADE,
  author TEXT REFERENCES account(id),
  content TEXT NOT NULL CHECK (content='THUMBS_UP'),
  created TEXT NOT NULL
);
CREATE UNIQUE INDEX mod_reaction_once ON mod_reaction(mod, ifnull(comment, ''), author, content);
CREATE INDEX mod_reaction_comment ON mod_reaction(comment);

-- Counter changes invalidate anonymous pages through mod_update_revision.
CREATE TRIGGER mod_comment_added AFTER INSERT ON mod_comment BEGIN
  UPDATE mod SET comments=comments+1 WHERE id=NEW.mod;
END;
CREATE TRIGGER mod_comment_deleted AFTER DELETE ON mod_comment BEGIN
  UPDATE mod SET comments=comments-1 WHERE id=OLD.mod;
END;
CREATE TRIGGER mod_vote_added AFTER INSERT ON mod_reaction
WHEN NEW.comment IS NULL AND NEW.content='THUMBS_UP' BEGIN
  UPDATE mod SET upvotes=upvotes+1 WHERE id=NEW.mod;
END;
CREATE TRIGGER mod_vote_deleted AFTER DELETE ON mod_reaction
WHEN OLD.comment IS NULL AND OLD.content='THUMBS_UP' BEGIN
  UPDATE mod SET upvotes=upvotes-1 WHERE id=OLD.mod;
END;

-- Edits and votes on comments do not touch the listing.
CREATE TRIGGER mod_comment_edited AFTER UPDATE ON mod_comment BEGIN
  UPDATE workshop_revision SET revision=revision+1;
END;
CREATE TRIGGER mod_comment_vote_added AFTER INSERT ON mod_reaction WHEN NEW.comment IS NOT NULL BEGIN
  UPDATE workshop_revision SET revision=revision+1;
END;
CREATE TRIGGER mod_comment_vote_deleted AFTER DELETE ON mod_reaction WHEN OLD.comment IS NOT NULL BEGIN
  UPDATE workshop_revision SET revision=revision+1;
END;
-- Cached listings include the author and comment profiles.
CREATE TRIGGER workshop_profile_changed AFTER UPDATE OF display,handle,avatar,role ON account
WHEN OLD.display IS NOT NEW.display OR OLD.handle IS NOT NEW.handle
  OR OLD.avatar IS NOT NEW.avatar OR OLD.role IS NOT NEW.role BEGIN
  UPDATE workshop_revision SET revision=revision+1;
END;
UPDATE workshop_revision SET revision=revision+1;
