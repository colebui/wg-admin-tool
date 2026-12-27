-- Someone can read a guide while it's being written for another request. In the backend's traces their "cache" is
-- "along" then. Without this, they would be stored like requests that weren't about a guide.
alter table traces drop constraint traces_cache_check;
alter table traces add constraint traces_cache_check check (cache in ('hit', 'miss', 'along'));
