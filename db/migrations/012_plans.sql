-- Tokens by plan (World Guide's adminApi GET /users and GET /token-prices). How many someone gets goes by their plan, and
-- a month that is paid begins with the payment. Then there are tokens that never run out: those to start with, and
-- bought ones. So where people stand comes with them now, and a calendar month only says what they used in it.

alter table app_users drop constraint app_users_plan_check;
update app_users set plan = 'plus' where plan = 'subscriber';
alter table app_users add constraint app_users_plan_check check (plan in ('free', 'plus', 'pro'));

alter table app_users
  add column tokens_used      numeric(14,3),  -- of this month's. Null as long as the backend doesn't count tokens
  add column tokens_limit     numeric(14,3),  -- how many the month came with
  add column tokens_extra     numeric(14,3),  -- what's left of those that never run out
  add column tokens_resets_at timestamptz;    -- when the month is over: at the next payment, or on the 1st

alter table token_months drop column token_limit;

-- What there is to know about tokens has another shape now. It comes back with the next sync.
delete from console_settings where key = 'token_system';
delete from token_prices;
