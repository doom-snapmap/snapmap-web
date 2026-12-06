-- Editable public profiles, uploaded profile pictures and linking more sign-in methods to one account.
-- Every statement is additive except the one-time rename of provider-derived default usernames.
ALTER TABLE account ADD COLUMN bio TEXT NOT NULL DEFAULT '';
ALTER TABLE account ADD COLUMN avatar_key TEXT NOT NULL DEFAULT '';
-- 1 once the owner has edited the username, display name or picture: sign-in never overwrites them again.
ALTER TABLE account ADD COLUMN profile_customized INTEGER NOT NULL DEFAULT 0;
-- Set when a signed-in owner connects another provider; NULL for an ordinary sign-in.
ALTER TABLE login_attempt ADD COLUMN link_account TEXT REFERENCES account(id);

-- Default usernames used to be derived from the sign-in provider and its user id (gh-1234,
-- google-..., steam-..., discord-..., legacy-<GitHub node id>), which disclosed how a person
-- signs in. Give every such default a neutral random username. Usernames a person chose are
-- untouched: none existed before this migration.
UPDATE account SET handle = 'user-' || lower(hex(randomblob(5)))
  WHERE profile_customized = 0
    AND (handle GLOB 'gh-[0-9]*' OR handle GLOB 'google-*' OR handle GLOB 'steam-[0-9]*'
      OR handle GLOB 'discord-[0-9]*' OR handle GLOB 'github-*' OR handle GLOB 'legacy-*');

-- Usernames are unique regardless of letter case.
CREATE UNIQUE INDEX IF NOT EXISTS account_handle_nocase ON account(lower(handle));
CREATE INDEX IF NOT EXISTS identity_account ON identity(account, provider);
CREATE INDEX IF NOT EXISTS session_account ON session(account);
