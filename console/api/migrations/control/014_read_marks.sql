-- What each operator has read on the admin page (api/reads.js): one row per
-- item read, so an item with no row is unread. An item is
--   notice    notifications.id
--   ticket    <change_requests.id>/<the latest comment by someone else, or "new">,
--             so a reply makes a ticket unread again without touching this table
--   log       CloudWatch's event id for one line of the API log
--   monitor   <UptimeRobot monitor id>:<when the event happened, ms>
CREATE TABLE read_marks (
  user_id     text NOT NULL,               -- Neon Auth user id of the operator
  kind        text NOT NULL CHECK (kind IN ('notice', 'ticket', 'log', 'monitor')),
  item        text NOT NULL,
  read_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, kind, item)
);

-- Tickets already finished, or last answered by the operator, start as read
-- rather than as a backlog of unread ones.
INSERT INTO read_marks (user_id, kind, item)
SELECT o.user_id, 'ticket', r.id || '/' || COALESCE(
  (SELECT c.id::text FROM change_request_comments c
   WHERE c.request_id = r.id AND c.user_id IS DISTINCT FROM o.user_id ORDER BY c.created_at DESC LIMIT 1), 'new')
FROM operators o CROSS JOIN change_requests r
WHERE r.status IN ('resolved', 'closed')
   OR o.user_id = (SELECT c.user_id FROM change_request_comments c
                   WHERE c.request_id = r.id ORDER BY c.created_at DESC LIMIT 1);
