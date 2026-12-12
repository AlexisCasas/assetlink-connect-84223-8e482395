-- Stops the five-minute schedule. Safe to repeat. Data, cursor and queue are kept.
select cron.unschedule(jobid) from cron.job where jobname='romax-gmail-ai-sync';
