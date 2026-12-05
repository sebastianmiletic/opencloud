alter table private.account_access
  drop constraint if exists account_access_state_check;
alter table private.account_access
  add constraint account_access_state_check check (state in ('active', 'suspended', 'banned'));
