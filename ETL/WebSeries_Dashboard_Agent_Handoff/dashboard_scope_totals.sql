-- Parameters: [start_epoch_inclusive, end_epoch_exclusive,
--              content_scope ('episodes'|'teasers'|'both'), successful_http_only]
-- Count globally on facts. These are NOT sums of per-series unique IPs.
WITH scoped AS (
    SELECT * FROM mapped
    WHERE epoch >= ? AND epoch < ?
      AND CASE ?
          WHEN 'episodes' THEN NOT is_teaser
          WHEN 'teasers' THEN is_teaser
          WHEN 'both' THEN TRUE
          ELSE error('Choose episodes, teasers or both')
          END
      AND (NOT ? OR status IN (200,206))
)
SELECT count(DISTINCT cliip) AS unique_client_ips,
       count(*) AS ts_requests,
       count(*) * 6.0 / 3600 AS estimated_watch_hours,
       count(*) FILTER (WHERE status IN (200,206)) AS successful_ts_requests,
       count(*) FILTER (WHERE status IN (200,206)) * 6.0 / 3600 AS successful_estimated_hours,
       count(DISTINCT video_key) AS active_video_keys,
       count(DISTINCT series_id) AS active_series
FROM scoped;
