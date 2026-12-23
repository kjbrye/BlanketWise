-- Store whether a blanket has a neck rug
alter table blankets add column if not exists has_neck_rug boolean default false;
