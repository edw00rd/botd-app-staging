create extension if not exists pg_cron with schema pg_catalog;
select cron.schedule('botd-trash-nightly','0 10 * * *','select botd_history_private.purge_expired_trash();');