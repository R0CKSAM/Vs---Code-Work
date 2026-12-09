# NFCT Advertiser Intelligence

Run these PowerShell commands from the workspace root.

Start the local dashboard and open http://127.0.0.1:8835/.

    .\ETL\NFCT\Start-NFCT.ps1

Stop the foreground server with Ctrl+C. Start the same command again to reopen it. The server listens on this PC's loopback address. The browser and charts use locally served assets.

Refresh the dashboard from an updated deduplicated workbook.

    .\ETL\NFCT\Start-NFCT.ps1 -ImportOnly -Source "$env:USERPROFILE\Downloads\NFCT_Combined_Deduplicated.xlsx"

The import creates a validated local DuckDB snapshot. If a browser query has the database open when the refresh completes and Windows refuses to replace it, stop the server and rerun the import. The previous snapshot remains available if the import fails. The required Python environment contains DuckDB, Flask and Waitress.

The importer accepts NFCT Excel Data tabs or CSVs with the same headers. Pass multiple paths as a PowerShell string array for nonoverlapping date ranges. Combine and deduplicate overlapping exports before importing them. Client group mappings use an optional CSV with advertiser and group columns, supplied with the AdvertiserMap parameter.

The bundled advertiser map tags seven exact matches from the supplied Central Govt. presentation. It represents the matched accounts from that deck. Other advertisers are labelled Unclassified unless a verified mapping is supplied.

Channel comparisons include India TV and CN INDIA TV in the India TV benchmark. The competitor picker limits the peers, and the separate source feed filter can select a specific India TV feed. The Deck channels shortcut reproduces the presentation's channel group. Other active filters scope both the target and the competitors.

Airtime uses the start and end times recorded by the source, including clocks stored as Excel fractions and placements that cross midnight. The placement view and CSV preserve the recorded duration for reconciliation. Comparisons use source-day coverage for both date ranges. For similar periods with different day counts, use the coverage panel to interpret the totals.

The CSV button exports the complete filtered view. The placements CSV can exceed Excel's worksheet capacity on wide date ranges. Use a narrower range or read it in a database tool when the result exceeds Excel's row limit.
