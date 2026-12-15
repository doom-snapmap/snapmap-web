-- Fence old publishers and queue the existing registry reconciler to drop
-- superseded Workshop claims. Moderation holds last until the case is resolved.
UPDATE workshop_generation SET gen=gen+1,dirty=1,checked_at=0
 WHERE id IN (SELECT r.mod FROM release r JOIN mod m ON m.id=r.mod
               WHERE r.state='live' AND r.seq<m.head_seq);

-- Keep historical blob provenance for moderation, but charge only the head.
UPDATE mod SET retained_bytes=(
  SELECT COALESCE(SUM(b.bytes),0) FROM workshop_blob b
   WHERE b.mod=mod.id AND b.last_seq=mod.head_seq
)
 WHERE state IN ('listed','unlisted') AND EXISTS (
   SELECT 1 FROM release r WHERE r.mod=mod.id AND r.state='live' AND r.seq<mod.head_seq
 );

UPDATE release SET state='retired'
 WHERE state='live' AND seq<(SELECT head_seq FROM mod WHERE id=release.mod);
