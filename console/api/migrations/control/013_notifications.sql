-- What each login was told by push or email (api/requests.js), so a dismissed
-- or missed notification can still be read on the admin page. Kept 180 days.
CREATE TABLE notifications (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     text NOT NULL,               -- Neon Auth user id of the person told
  kind        text NOT NULL,               -- 'home' (heartbeat.js) or 'ticket'
  title       text NOT NULL,
  body        text NOT NULL,
  url         text,                        -- what tapping the notification opened
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX notifications_by_user ON notifications (user_id, created_at DESC);
