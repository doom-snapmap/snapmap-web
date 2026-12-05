CREATE TABLE community_category (
  slug TEXT PRIMARY KEY, name TEXT NOT NULL, answerable INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0, position INTEGER NOT NULL DEFAULT 5
);
INSERT INTO community_category(slug,name,answerable,position) VALUES
 ('how-to-guides','How-to guides',0,1), ('tips-tricks','Tips and tricks',0,2),
 ('help-questions','Help and questions',1,3), ('general','General',0,8),
 ('announcements','Announcements',0,9);

CREATE TABLE post (
  id INTEGER PRIMARY KEY AUTOINCREMENT, legacy_github_id TEXT UNIQUE, legacy_revision TEXT,
  author TEXT REFERENCES account(id), category TEXT NOT NULL REFERENCES community_category(slug),
  title TEXT NOT NULL, body_md TEXT NOT NULL, body_html TEXT NOT NULL,
  labels TEXT NOT NULL DEFAULT '[]', answered INTEGER NOT NULL DEFAULT 0,
  created TEXT NOT NULL, updated TEXT NOT NULL,
  comments INTEGER NOT NULL DEFAULT 0, reactions INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX post_created ON post(created DESC,id DESC);
CREATE INDEX post_active ON post(updated DESC,id DESC);
CREATE INDEX post_top ON post(reactions DESC,id DESC);
CREATE INDEX post_category ON post(category,created DESC,id DESC);

CREATE TABLE comment (
  id TEXT PRIMARY KEY, legacy_github_id TEXT UNIQUE, legacy_revision TEXT,
  post INTEGER NOT NULL REFERENCES post(id) ON DELETE CASCADE,
  parent TEXT REFERENCES comment(id) ON DELETE CASCADE,
  author TEXT REFERENCES account(id), body_md TEXT NOT NULL, body_html TEXT NOT NULL,
  is_answer INTEGER NOT NULL DEFAULT 0, created TEXT NOT NULL, updated TEXT NOT NULL
);
CREATE INDEX comment_post ON comment(post,created,id);
CREATE INDEX comment_parent ON comment(parent);
CREATE TABLE reaction (
  id INTEGER PRIMARY KEY, legacy_github_id TEXT UNIQUE,
  post INTEGER NOT NULL REFERENCES post(id) ON DELETE CASCADE,
  comment TEXT REFERENCES comment(id) ON DELETE CASCADE,
  author TEXT REFERENCES account(id), content TEXT NOT NULL, created TEXT NOT NULL
);
CREATE UNIQUE INDEX reaction_once ON reaction(post,ifnull(comment,''),author,content);
CREATE INDEX reaction_comment ON reaction(comment);
CREATE TRIGGER add_comment AFTER INSERT ON comment BEGIN
  UPDATE post SET comments=comments+1, updated=max(updated,new.updated) WHERE id=new.post;
END;
CREATE TRIGGER drop_comment AFTER DELETE ON comment BEGIN
  UPDATE post SET comments=comments-1 WHERE id=old.post;
END;
CREATE TRIGGER add_post_reaction AFTER INSERT ON reaction WHEN new.comment IS NULL BEGIN
  UPDATE post SET reactions=reactions+1 WHERE id=new.post;
END;
CREATE TRIGGER drop_post_reaction AFTER DELETE ON reaction WHEN old.comment IS NULL BEGIN
  UPDATE post SET reactions=reactions-1 WHERE id=old.post;
END;

CREATE VIRTUAL TABLE post_fts USING fts5(title,body_md,content='post',content_rowid='id');
CREATE TRIGGER post_search_add AFTER INSERT ON post BEGIN
  INSERT INTO post_fts(rowid,title,body_md) VALUES (new.id,new.title,new.body_md);
END;
CREATE TRIGGER post_search_drop AFTER DELETE ON post BEGIN
  INSERT INTO post_fts(post_fts,rowid,title,body_md) VALUES ('delete',old.id,old.title,old.body_md);
END;
CREATE TRIGGER post_search_edit AFTER UPDATE OF title,body_md ON post BEGIN
  INSERT INTO post_fts(post_fts,rowid,title,body_md) VALUES ('delete',old.id,old.title,old.body_md);
  INSERT INTO post_fts(rowid,title,body_md) VALUES (new.id,new.title,new.body_md);
END;
CREATE VIRTUAL TABLE comment_fts USING fts5(body_md,content='comment',content_rowid='rowid');
CREATE TRIGGER comment_search_add AFTER INSERT ON comment BEGIN
  INSERT INTO comment_fts(rowid,body_md) VALUES (new.rowid,new.body_md);
END;
CREATE TRIGGER comment_search_drop AFTER DELETE ON comment BEGIN
  INSERT INTO comment_fts(comment_fts,rowid,body_md) VALUES ('delete',old.rowid,old.body_md);
END;
CREATE TRIGGER comment_search_edit AFTER UPDATE OF body_md ON comment BEGIN
  INSERT INTO comment_fts(comment_fts,rowid,body_md) VALUES ('delete',old.rowid,old.body_md);
  INSERT INTO comment_fts(rowid,body_md) VALUES (new.rowid,new.body_md);
END;

-- Cutover can be retried after a local author has removed an imported entry.
CREATE TABLE community_legacy_deletion (legacy_github_id TEXT PRIMARY KEY);
CREATE TRIGGER remember_deleted_post AFTER DELETE ON post WHEN old.legacy_github_id IS NOT NULL BEGIN
  INSERT OR IGNORE INTO community_legacy_deletion VALUES (old.legacy_github_id);
END;
CREATE TRIGGER remember_deleted_comment AFTER DELETE ON comment WHEN old.legacy_github_id IS NOT NULL BEGIN
  INSERT OR IGNORE INTO community_legacy_deletion VALUES (old.legacy_github_id);
END;
