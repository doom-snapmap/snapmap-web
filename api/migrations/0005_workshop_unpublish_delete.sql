-- The salt survives a listing. Generations without a known publisher stay unowned.
ALTER TABLE workshop_generation ADD COLUMN owner TEXT REFERENCES account(id);
UPDATE workshop_generation
   SET owner = (SELECT owner FROM mod WHERE mod.id = workshop_generation.id)
 WHERE owner IS NULL;
CREATE INDEX workshop_generation_owner ON workshop_generation(owner);

CREATE TRIGGER mod_fts_delete AFTER DELETE ON mod BEGIN
  INSERT INTO mod_fts(mod_fts,rowid,name,summary,body_md,tags)
  VALUES('delete',OLD.rowid,OLD.name,OLD.summary,OLD.body_md,OLD.tags);
END;
CREATE TRIGGER mod_delete_revision AFTER DELETE ON mod BEGIN
  UPDATE workshop_revision SET revision=revision+1;
END;

-- A report can arrive after the owner's eligibility check without changing the generation.
-- Abort the entire deletion batch if it wins that race.
CREATE TRIGGER mod_delete_review BEFORE DELETE ON mod BEGIN
  SELECT CASE WHEN OLD.moderated OR OLD.state='removed'
    OR EXISTS(SELECT 1 FROM workshop_block WHERE mod=OLD.id)
    OR EXISTS(SELECT 1 FROM workshop_block_job WHERE mod=OLD.id)
    THEN RAISE(ABORT,'workshop moderation hold') END;
  SELECT CASE WHEN EXISTS(SELECT 1 FROM report WHERE mod=OLD.id AND state='open')
    THEN RAISE(ABORT,'workshop open report') END;
END;
