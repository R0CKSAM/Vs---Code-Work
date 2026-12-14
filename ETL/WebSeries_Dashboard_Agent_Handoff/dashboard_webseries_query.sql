-- DuckDB reference query against the supplied webseries_analysis.duckdb.
-- Parameters: [start_epoch_inclusive, end_epoch_exclusive,
--              include_teasers_boolean, successful_http_only_boolean]
-- Defaults: include_teasers=false, successful_http_only=false.
-- This sample database contains ONLY the 10 December 2026 request sample.
WITH scoped AS (
    SELECT * FROM mapped
    WHERE epoch >= ? AND epoch < ?
      AND (? OR NOT is_teaser)
      AND (NOT ? OR status IN (200,206))
), aggregate AS (
    SELECT series_id,
           count(DISTINCT cliip) AS unique_client_ips,
           count(DISTINCT video_key) AS active_video_keys,
           count(*) AS ts_requests,
           count(*) * 6.0 / 3600 AS estimated_watch_hours,
           count(*) FILTER (WHERE status IN (200,206)) AS successful_ts_requests,
           count(*) FILTER (WHERE status IN (200,206)) * 6.0 / 3600 AS successful_estimated_hours
    FROM scoped
    GROUP BY series_id
)
SELECT s.series_id, s.series_name,
       coalesce(a.unique_client_ips,0) AS unique_client_ips,
       coalesce(a.active_video_keys,0) AS active_video_keys,
       coalesce(a.ts_requests,0) AS ts_requests,
       coalesce(a.estimated_watch_hours,0) AS estimated_watch_hours,
       coalesce(a.successful_ts_requests,0) AS successful_ts_requests,
       coalesce(a.successful_estimated_hours,0) AS successful_estimated_hours
FROM series_catalogue AS s
LEFT JOIN aggregate AS a USING (series_id)
ORDER BY estimated_watch_hours DESC, s.series_name;
