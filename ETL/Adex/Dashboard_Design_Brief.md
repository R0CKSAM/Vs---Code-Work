# India TV Adex dashboard design brief

Design a desktop-first dashboard for India TV’s TV advertising sales team. A stakeholder should quickly see how India TV performed, where the change came from, and which advertisers the team should approach. Propose a layout and visual mockup, with the tables and drill-downs available when someone needs the detail.

## Data available

- The source workbook is `All Channels Raw 2024, 2025 & 2026.xlsx`. The dashboard queries `instance/adex.parquet` with DuckDB. The checked snapshot contains 24,50,060 rows and covers January 2024 through November 2026. The reporting grain is month × channel × advertiser, with finer brand, agency and other breakdowns. Multiple source rows can contribute to the same reporting group.
- Fields include channel, network, channel language, genre, advertiser, advertiser group, brand, sector, category, client type, zone, master agency, sister agency, Inhouse, promo tags and BARC language and region.
- FCT means **Fixed Commercial Time**, measured in seconds. Sum the recorded FCT for the active filters. Share divides a channel’s FCT by total FCT in the same scope. Label the period and comparison channels. The workbook measures recorded ad airtime. Revenue, audience reach and ratings are outside this dataset. Government airtime valuation requires a separate approved rate card.
- Count distinct advertiser names across the requested scope. An advertiser can appear on several channels or in several zones. For overlap and sales cohorts, activity requires positive FCT. A missed advertiser has positive FCT on a selected peer and none on the focus channel in that scope. An exclusive advertiser has FCT on only one channel within the comparison scope.
- Compare matching months for YoY. Show growth when both periods have coverage and the prior value is positive. Use `—` for unavailable comparisons. Missing coverage and a verified zero have different meanings.
- Reporting rolls local variants into North, South, East and West. GOVT and Unassigned stay separate.

## Current dashboard behavior

- Views include Overview, Yearly Overview, Zones, Advertisers, Opportunities, Sales Shortlist, Sales Analysis and Sales Growth. Available detail includes monthly FCT and share, zone-by-channel comparisons, agency and category gaps, advertiser overlap, client movement and monthly buying patterns.
- One shared filter state persists across tabs and refresh. Defaults are India TV, Aaj Tak, News18 India, ABP News and TV9 Bharatvarsh, with Inhouse `#N/A`. Clearing Channel uses all channels that match the other filters. Keep one date selector, one Apply action for pending changes, and the existing reset confirmation. Calendar sheet is an internal source field.

## Real example to design with

Jan–Nov 2026 vs Jan–Nov 2025, with the five default channels and Inhouse `#N/A`.

| Signal | Verified value |
| --- | --- |
| India TV FCT | 35,66,025 sec. vs 45,19,774 sec. · −21.10% YoY |
| India TV share and rank | 15.91% · down 4.60 percentage points · 5th of 5, previously 3rd |
| Main drivers | North and West accounted for 80.3% of the FCT decline |
| India TV advertiser movement | 322 prior → 260 current · 158 retained, 164 lapsed, 102 active in 2026 only |
| Outreach | 56 lapsed advertisers still aired on peers. Another 235 peer advertisers had no India TV FCT in either period. |

## UI direction

Use compact, asymmetric tiles with a clear reading order. Keep the India TV identity, a light surface, strong text contrast and restrained green accents. Use amber or red for declines and blue for peer comparisons. Avoid pink and keep text readable at laptop widths. Show the period and units beside the figures, with full Indian-grouped values where they fit. Prefer a few purposeful charts and direct drill-downs over a row of identical KPI cards. Preserve access to the underlying tables and CSV exports.
