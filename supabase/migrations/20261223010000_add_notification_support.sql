-- When to send the daily summary, local to the user's location
alter table user_settings add column if not exists daily_summary_time text default '6:00 AM';

-- What each user was last told, so alerts don't repeat.
-- Only the notification job (service role) uses this, so RLS has no policies.
create table if not exists notification_state (
  user_id uuid references auth.users on delete cascade not null,
  key text not null,
  value text not null,
  sent_at timestamp with time zone not null default now(),
  primary key (user_id, key)
);
alter table notification_state enable row level security;
