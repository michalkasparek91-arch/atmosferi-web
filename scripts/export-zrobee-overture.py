"""Load Overture Places businesses for Zrobee into a local SQLite catalogue, one row per place.

Each place keeps the Zrobee subcategory of its business type (zrobee-overture-map.json). Website checks
done later by the dashboard (web_* columns) survive a refresh. Requires DuckDB with httpfs.
"""

from contextlib import closing
import argparse
import hashlib
from concurrent.futures import ThreadPoolExecutor
import json
from pathlib import Path
import re
import sqlite3
from urllib.parse import urljoin
from urllib.request import urlopen
from urllib.error import HTTPError
from time import sleep

import duckdb

COUNTRIES = json.loads((Path(__file__).with_name("country-bounds.json")).read_text(encoding="utf-8"))
BOUNDS = {k: tuple(v) for k, v in COUNTRIES["bounds"].items()}
MIN_CONFIDENCE = COUNTRIES.get("minConfidence", {})

SCHEMA = """
create table if not exists places(place_id text primary key, country text not null, service text not null, category text,
  name text, email text, phone text, website text, city text, postcode text, street text, lat real, lon real,
  datasets text, confidence real, release text, seen integer not null default 1,
  web_status text, web_email text, web_phone text, web_services text, web_source text, checked_at integer);
create index if not exists places_country_service on places(country, service);
create index if not exists places_queue on places(web_status, country);
create table if not exists loads(country text primary key, release text, rows integer, loaded_at integer);
"""


def get_json(url):
    for attempt in range(4):
        try:
            with urlopen(url, timeout=45) as response:
                return json.load(response)
        except OSError as error:
            if attempt == 3 or (isinstance(error, HTTPError) and error.code not in (408, 429, 500, 502, 503, 504)):
                raise
            sleep(2 ** attempt)


def partitions(release, countries):
    collection = f"https://stac.overturemaps.org/{release}/places/place/collection.json"
    links = [urljoin(collection, link["href"]) for link in get_json(collection)["links"] if link["rel"] == "item"]
    boxes = [BOUNDS[c] for c in countries]
    files = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        for item in pool.map(get_json, links):
            west, south, east, north = item["bbox"]
            if any(west <= x2 and east >= x1 and south <= y2 and north >= y1 for x1, y1, x2, y2 in boxes):
                files.append(item["assets"]["aws"]["href"])
    if not files:
        raise ValueError("No intersecting Places partitions")
    return files


def load(release, database, countries, mapping, min_confidence, source=None):
    if not re.fullmatch(r"\d{4}-\d{2}-\d{2}\.\d+", release):
        raise ValueError("Expected YYYY-MM-DD.N release")
    source_key = [(str(p), Path(p).stat().st_mtime_ns) for p in source] if source else None
    fingerprint = hashlib.sha256(json.dumps([2, release, countries, mapping, min_confidence, source_key,
        [MIN_CONFIDENCE.get(c) for c in countries], [BOUNDS[c] for c in countries]], sort_keys=True).encode()).hexdigest()
    staging = Path(str(database) + ".load-" + "-".join(countries) + ".sqlite")
    if staging.exists():
        with closing(sqlite3.connect(staging)) as previous:
            has_meta = previous.execute("select 1 from sqlite_master where name='completed_download'").fetchone()
            saved = previous.execute("select counts,last from completed_download where fingerprint=?", (fingerprint,)).fetchone() if has_meta else None
        if saved:
            counts = json.loads(saved[0])
            merge(database, staging, countries, release, counts, saved[1])
            staging.unlink(missing_ok=True)
            print(json.dumps({"release": release, "rows": counts, "resumed": True}), flush=True)
            return
    files = source or partitions(release, countries)
    xmin = min(BOUNDS[c][0] for c in countries); ymin = min(BOUNDS[c][1] for c in countries)
    xmax = max(BOUNDS[c][2] for c in countries); ymax = max(BOUNDS[c][3] for c in countries)
    con = duckdb.connect()
    con.execute("set threads=3")
    if not source:
        con.execute("install httpfs; load httpfs")
    con.execute("create table m(category varchar, service varchar)")
    con.executemany("insert into m values (?,?)", list(mapping.items()))
    # The primary category decides; a mapped alternate category is used only when the primary is unmapped.
    # Countries with few high-confidence places use a lower threshold (country-bounds.json).
    rules = " ".join("when '%s' then %s" % (c, float(MIN_CONFIDENCE[c])) for c in countries if c in MIN_CONFIDENCE)
    confidence_rules = "(case upper(addresses[1].country) %s else ? end)" % rules if rules else "?"
    # The whole download and filter runs in DuckDB first; the SQLite catalogue is locked only for the short write.
    con.execute(f"""
        create temp table found as
        with base as (
          select id, names.primary as name, taxonomy.primary as primary_category, coalesce(taxonomy.alternates, []) as alternates,
                 emails, phones, websites, addresses[1] as a, bbox, confidence,
                 list_distinct(list_transform(sources, lambda s: s.dataset)) as datasets
          from read_parquet(?)
          where bbox.xmin between ? and ? and bbox.ymin between ? and ?
            and operating_status is distinct from 'permanently_closed'
            and confidence >= {confidence_rules}
            and upper(addresses[1].country) in ({",".join("'" + c + "'" for c in countries)})
            and (len(emails) > 0 or len(phones) > 0 or len(websites) > 0)
        ), picked as (
          select b.*, coalesce(m1.category, (select m2.category from m m2 where list_contains(b.alternates, m2.category) limit 1)) as category
          from base b left join m m1 on m1.category = b.primary_category
        )
        select p.id, upper(p.a.country), m.service, p.category, p.name, p.emails[1], p.phones[1], p.websites[1],
               p.a.locality, p.a.postcode, p.a.freeform, cast(p.bbox.ymin as double), cast(p.bbox.xmin as double),
               array_to_string(p.datasets, ', '), cast(p.confidence as double)
        from picked p join m on m.category = p.category
    """, [files, xmin, xmax, ymin, ymax, min_confidence])
    # 1) The new list goes into its own staging file: no other process waits for it.
    building = staging.with_suffix(".building")
    building.unlink(missing_ok=True)
    with closing(sqlite3.connect(building, isolation_level=None)) as stage:
        stage.executescript("""pragma journal_mode=off; pragma synchronous=off;
          create table found(place_id text primary key, country text, service text, category text, name text, email text, phone text,
            website text, city text, postcode text, street text, lat real, lon real, datasets text, confidence real)""")
        result = con.execute("select * from found")
        stage.execute("begin")
        while chunk := result.fetchmany(5000):
            stage.executemany("insert or replace into found values (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)", chunk)
        stage.execute("commit")
        counts = {c: 0 for c in countries}
        counts.update(dict(stage.execute("select country, count(*) from found group by country").fetchall()))
        last = stage.execute("select coalesce(max(rowid), 0) from found").fetchone()[0]
        stage.execute("create table completed_download(fingerprint text, counts text, last integer)")
        stage.execute("insert into completed_download values(?,?,?)", (fingerprint, json.dumps(counts), last))
    con.close()
    building.replace(staging)
    merge(database, staging, countries, release, counts, last)
    staging.unlink(missing_ok=True)
    print(json.dumps({"release": release, "rows": counts}), flush=True)


def merge(database, staging, countries, release, counts, last, step=5000, pause=0.05):
    """2) Merge into the shared catalogue in short transactions, writing only rows that changed.

    Unchanged places are not rewritten (a full rewrite of Germany grew the write-ahead log by gigabytes),
    and the lock is released after every few thousand rows so the dashboard keeps writing its web checks.
    """
    with closing(sqlite3.connect(database, timeout=60, isolation_level=None)) as db:
        merge_batches(db, staging, countries, release, counts, last, step, pause)


def merge_batches(db, staging, countries, release, counts, last, step, pause):
    import time
    db.executescript("pragma journal_mode=WAL; pragma busy_timeout=60000;" + SCHEMA)
    db.execute("attach database ? as s", (str(staging),))
    columns = "country,service,category,name,email,phone,website,city,postcode,street,lat,lon,datasets,confidence"
    changed = " or ".join(f"places.{c} is not excluded.{c}" for c in columns.split(","))
    source_changed = "excluded.website is not places.website or excluded.service is not places.service or excluded.category is not places.category"
    clear_proof = ", ".join(f"{col}=case when {source_changed} then null else places.{col} end" for col in ("web_status", "web_services", "checked_at"))
    upsert = f"""insert into places(place_id,{columns},release,seen)
      select place_id,{columns},?,1 from s.found where rowid between ? and ? order by rowid
      on conflict(place_id) do update set country=excluded.country, service=excluded.service, category=excluded.category, name=excluded.name,
        email=excluded.email, phone=excluded.phone, city=excluded.city, postcode=excluded.postcode, street=excluded.street,
        lat=excluded.lat, lon=excluded.lon, datasets=excluded.datasets, confidence=excluded.confidence, release=excluded.release, seen=1,
        {clear_proof},
        web_email=case when excluded.website is not places.website then null else places.web_email end,
        web_phone=case when excluded.website is not places.website then null else places.web_phone end,
        web_source=case when excluded.website is not places.website then null else places.web_source end,
        website=excluded.website
      where {changed}"""
    # Keep the writer lock short even when the shared disk is busy building indexes.
    scope = ",".join(sorted(countries))
    fingerprint = db.execute("select fingerprint from s.completed_download").fetchone()[0]
    # A rebuilt stage can contain the same input in a different row order.
    signature = f"{fingerprint}:{Path(staging).stat().st_mtime_ns}"
    db.execute("""create table if not exists catalog_merge_progress(scope text primary key, signature text,
        phase text, after_row integer, updated_at integer)""")
    progress = db.execute("select phase,after_row from catalog_merge_progress where scope=? and signature=?",
                          (scope, signature)).fetchone()

    def batches(phase, top, apply):
        if progress and phase == "merge" and progress[0] == "prune":
            return
        low = progress[1] + 1 if progress and progress[0] == phase else 1
        size = min(250, step)
        while low <= top:
            high = min(top, low + size - 1)
            db.execute("begin immediate")
            started = time.monotonic()
            try:
                apply(low, high)
                db.execute("insert or replace into catalog_merge_progress values(?,?,?,?,?)",
                           (scope, signature, phase, high, int(time.time())))
                db.execute("commit")
            except Exception:
                db.rollback()
                raise
            elapsed = time.monotonic() - started
            low = high + 1
            if elapsed > 0.5:
                size = max(min(25, step), size // 2)
            elif elapsed < 0.15:
                size = min(step, size * 2)
            time.sleep(pause)

    batches("merge", last, lambda low, high: db.execute(upsert, (release, low, high)))
    marks = ",".join("?" * len(countries))
    top = db.execute("select coalesce(max(rowid), 0) from places").fetchone()[0]
    prune = f"""delete from places where rowid between ? and ? and country in ({marks})
        and not exists(select 1 from s.found f where f.place_id=places.place_id)"""
    batches("prune", top, lambda low, high: db.execute(prune, (low, high, *countries)))
    db.execute("begin immediate")
    for country in countries:
        db.execute("insert or replace into loads values (?,?,?,strftime('%s','now')*1000)", (country, release, counts.get(country, 0)))
    db.execute("delete from catalog_merge_progress where scope=? and signature=?", (scope, signature))
    db.execute("commit")
    db.execute("detach database s")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("release")
    parser.add_argument("database", type=Path)
    parser.add_argument("--countries", default="AT,DE")
    parser.add_argument("--map", type=Path, default=Path(__file__).with_name("zrobee-overture-map.json"))
    parser.add_argument("--min-confidence", type=float, default=0.8)
    parser.add_argument("--parquet", help="Local Places parquet instead of the release partitions (tests)")
    args = parser.parse_args()
    countries = [c.strip().upper() for c in args.countries.split(",") if c.strip()]
    if not countries or any(c not in BOUNDS for c in countries):
        raise SystemExit("Unsupported country list")
    mapping = json.loads(args.map.read_text(encoding="utf-8"))["map"]
    load(args.release, args.database, countries, mapping, args.min_confidence, [args.parquet] if args.parquet else None)
