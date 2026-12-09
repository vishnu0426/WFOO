SELECT queue_name AS [queue],
       CONVERT(char(10), t, 23) AS [day],
       CONVERT(char(5), t, 108) AS [time],
       COUNT(*) AS [volume],
       AVG(CASE WHEN answered = 1 THEN talk_seconds + wrap_seconds END) AS [ahtSec],
       SUM(CASE WHEN answered = 0 THEN 1 ELSE 0 END) AS [abandoned]
FROM (SELECT queue_name, answered, talk_seconds, wrap_seconds,
             DATEADD(minute, DATEDIFF(minute, 0, started_at) / 15 * 15, 0) AS t
      FROM dbo.cdr
      WHERE started_at >= {from} AND started_at < DATEADD(day, 1, {to})) AS calls
GROUP BY queue_name, t
