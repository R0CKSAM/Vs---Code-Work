"""Build the India TV NFCT master PDF from the imported deduplicated workbook."""

import argparse
from pathlib import Path
from uuid import uuid4

import duckdb
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen.canvas import Canvas

from mart import DB_PATH

PEERS = ("Aaj Tak", "ABP News", "News18 India", "TV9 Bharatvarsh")
PAGE = (960, 646)
DEFAULT_OUTPUT = Path.home() / "Downloads" / "India TV - NFCT Advertiser Opportunity Master.pdf"
SOURCE = "NFCT_Combined_Deduplicated.xlsx"
NAVY = "#152D4B"
INK = "#182D47"
MUTED = "#50657E"
BLUE = "#235EA9"
ORANGE = "#D95B2B"
PALE = "#EAF3FF"


def source_rows(database, limit):
    with duckdb.connect(str(database), read_only=True) as conn:
        imported_source = conn.execute("SELECT source FROM dataset").fetchone()[0]
        if imported_source != SOURCE:
            raise ValueError(f"Expected the imported {SOURCE}, found {imported_source}.")
        conn.execute("""
            CREATE TEMP VIEW opportunity AS
            WITH scope AS (
                SELECT * FROM facts WHERE channel IN ('India TV','Aaj Tak','ABP News','News18 India','TV9 Bharatvarsh')
                AND (NOT india OR upper(feed)='INDIA TV') AND advertiser_key IS NOT NULL
            )
            SELECT min(advertiser) AS advertiser, count(*) FILTER (WHERE india) AS india_rows,
                sum(seconds) FILTER (WHERE india) AS india_seconds,
                list_value(
                    coalesce(sum(seconds) FILTER (WHERE channel='Aaj Tak'),0),
                    coalesce(sum(seconds) FILTER (WHERE channel='ABP News'),0),
                    coalesce(sum(seconds) FILTER (WHERE channel='News18 India'),0),
                    coalesce(sum(seconds) FILTER (WHERE channel='TV9 Bharatvarsh'),0)
                ) AS peers,
                sum(seconds) FILTER (WHERE NOT india) AS peer_seconds,
                count(*) FILTER (WHERE NOT india AND ownership='Marked in-house') AS inhouse
            FROM scope GROUP BY advertiser_key
            HAVING coalesce(india_seconds,0)=0 AND peer_seconds>0
            """)
        stats = conn.execute("SELECT count(*),sum(peer_seconds) FROM opportunity").fetchone()
        rows = conn.execute("SELECT * FROM opportunity ORDER BY peer_seconds DESC, advertiser LIMIT ?", [limit]).fetchall()
        first,last = conn.execute("SELECT min(day),max(day) FROM coverage").fetchone()
    if not rows or any(sum(row[3]) != row[4] for row in rows):
        raise ValueError("No matching advertisers or channel totals failed reconciliation.")
    return rows, stats, first, last


def num(value):
    raw = str(int(value))
    if len(raw) < 4:
        return raw
    head, tail = raw[:-3], raw[-3:]
    return ",".join([head[:len(head)%2]] * (len(head)%2) +
                    [head[i:i+2] for i in range(len(head)%2,len(head),2)] + [tail])


def fonts():
    folder = Path("C:/Windows/Fonts")
    if all((folder/name).exists() for name in ("segoeui.ttf","segoeuib.ttf")):
        pdfmetrics.registerFont(TTFont("Report Regular", str(folder/"segoeui.ttf")))
        pdfmetrics.registerFont(TTFont("Report Bold", str(folder/"segoeuib.ttf")))
        return "Report Regular", "Report Bold"
    return "Helvetica", "Helvetica-Bold"


def draw_missed_advertisers(canvas, rows, stats, first, last):
    regular,bold = fonts()
    width,height = PAGE

    def fill(x, y, w, h, color):
        canvas.setFillColor(HexColor(color))
        canvas.rect(x, y, w, h, stroke=0, fill=1)

    def label(s, x, y, size=10, color=INK, heavy=False, right=False):
        canvas.setFont(bold if heavy else regular, size)
        canvas.setFillColor(HexColor(color))
        (canvas.drawRightString if right else canvas.drawString)(x,y,str(s))

    canvas.bookmarkPage("missed-advertiser-airtime")
    canvas.addOutlineEntry("Missed advertisers ranked by airtime","missed-advertiser-airtime")
    fill(0, height-9, width, 9, NAVY)
    fill(0, height-9, 124, 9, ORANGE)
    label("INDIA TV  /  NFCT OPPORTUNITY MASTER",32,609,10.7,BLUE,True)
    label(f"Top {len(rows)} advertisers with no India TV airtime",32,575,28,NAVY,True)
    label(f"{first:%d %b %Y} to {last:%d %b %Y}  |  All advertiser groups  |  Ranked by competitor ad duration in seconds",32,550,12,MUTED)
    top_total=sum(row[4] for row in rows)
    fill(32,505,896,32,PALE)
    label(f"{num(stats[0])} matched the filter",44,517,11.2,BLUE,True)
    label(f"{num(top_total)} sec across the top {len(rows)}",288,517,11.2,BLUE,True)
    label(f"{100*top_total/stats[1]:.1f}% of eligible competitor airtime",606,517,11.2,BLUE,True)

    widths=(34,253,73,74,78,81,103,96,104)
    headings=("#","Advertiser","India TV","Aaj Tak","ABP News","News18 India","TV9 Bharatvarsh","Total peer sec","Leading peer")
    assert sum(widths)==896
    start,head,row_h=490,24,16
    fill(32,start-head,896,head,NAVY)
    x=32
    for i,(w,h) in enumerate(zip(widths,headings)):
        right=i in range(2,8)
        label(h,x+w-8 if right else x+6,start-15,9.4,"#FFFFFF",True,right)
        x+=w
    for rank,(advertiser,india_rows,india_seconds,peers,peer_total,inhouse) in enumerate(rows,1):
        top=start-head-(rank-1)*row_h
        fill(32,top-row_h,896,row_h,"#F4F7FB" if rank%2 else "#FFFFFF")
        max_peer=max(peers)
        name=advertiser+(" *" if inhouse else "")
        if pdfmetrics.stringWidth(name,bold,9.1)>241:
            raise ValueError(f"Advertiser name cannot fit the report: {name}")
        values=[rank,name,
                "—" if not india_rows else ("N/A" if india_seconds is None else num(india_seconds)),
                *(num(sec) if sec else "—" for sec in peers), num(peer_total),
                "/".join(peer for peer,value in zip(PEERS,peers) if value==max_peer)]
        x=32
        for i,(w,value) in enumerate(zip(widths,values)):
            strongest=3<=i<=6 and peers[i-3]==max_peer
            if strongest:
                fill(x+2,top-row_h+1,w-4,row_h-2,PALE)
            right=i in range(2,8)
            label(value,x+w-8 if right else x+6,top-11,9.1,BLUE if strongest else (MUTED if value=="—" else INK),
                  i in (1,7) or strongest,right)
            x+=w
    footer=start-head-len(rows)*row_h-15
    label("Blue cells mark each advertiser’s leading competitor. A dash means no recorded airtime. * Source marks in-house activity.",32,footer,9.1,MUTED)
    label("Scope matches the pasted pivot. India TV refers to the main INDIA TV feed. Airtime uses recorded start and end times.",32,footer-15,9.1,MUTED)
    label(f"Source   {SOURCE}",32,footer-30,9.1,MUTED)
    canvas.showPage()


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--db",type=Path,default=DB_PATH)
    parser.add_argument("--output",type=Path,default=DEFAULT_OUTPUT)
    parser.add_argument("--top",type=int,choices=(20,25),default=25)
    parser.add_argument("--replace",action="store_true")
    args=parser.parse_args()
    if args.output.exists() and not args.replace:
        parser.error(f"The master PDF already exists at {args.output}. Use --replace to update it.")
    rows,stats,first,last=source_rows(args.db,args.top)
    partial=args.output.with_name(f".nfct_{uuid4().hex}.pdf")
    try:
        canvas=Canvas(str(partial),pagesize=PAGE,pageCompression=1)
        canvas.setTitle("India TV - NFCT Advertiser Opportunity Master")
        # Add future presentation sections here so the master keeps one filename.
        draw_missed_advertisers(canvas,rows,stats,first,last)
        canvas.save()
        partial.replace(args.output)
    finally:
        partial.unlink(missing_ok=True)
    print(f"{len(rows)} ranked advertisers; {num(sum(row[4] for row in rows))} sec of competitor airtime.")
    print(args.output)


if __name__=="__main__":
    main()
