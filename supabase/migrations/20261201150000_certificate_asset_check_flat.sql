-- Package 6b follow-up (1 Dec 2026): rewrite the image check in flat form.
-- A nested "between" inside "and" is re-parsed as a flat list by pg_dump/pg_restore, so the restored constraint text differed from the
-- original and the backup/restore comparison failed. Same rule, same limits (30..262144 bytes, RIFF....WEBP), only the shape changes.
begin;
alter table private.certificate_assets drop constraint certificate_assets_data_check;
alter table private.certificate_assets add constraint certificate_assets_data_check check (
  octet_length(data)>=30 and octet_length(data)<=262144
  and substring(data from 1 for 4)='\x52494646' and substring(data from 9 for 4)='\x57454250');
commit;
