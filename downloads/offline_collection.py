"""Build a portable DarkAges SQLite edition from a local or hosted release manifest."""

import argparse
from contextlib import closing
from hashlib import sha256
import gzip
import json
from pathlib import Path, PurePosixPath
import sqlite3
from tempfile import TemporaryDirectory
from urllib.parse import urljoin, urlsplit
from urllib.request import urlopen


def compact(value):
    return json.dumps(value, ensure_ascii=False, separators=(",", ":"), allow_nan=False)


SCHEMA = """
CREATE TABLE release(schema_version INTEGER, revision TEXT, audience TEXT, domains TEXT);
CREATE TABLE query_config(name TEXT PRIMARY KEY,value TEXT) WITHOUT ROWID;
CREATE TABLE entries(kind TEXT, id TEXT, title TEXT, summary TEXT, record TEXT, PRIMARY KEY(kind,id)) WITHOUT ROWID;
CREATE TABLE citations(kind TEXT, id TEXT, ordinal INTEGER, citation TEXT, PRIMARY KEY(kind,id,ordinal)) WITHOUT ROWID;
CREATE TABLE relationships(kind TEXT, id TEXT, relation TEXT, target_kind TEXT, target_id TEXT, url TEXT);
CREATE INDEX incoming ON relationships(target_kind,target_id,relation);
CREATE TABLE passages(kind TEXT, id TEXT, edition INTEGER, position INTEGER, source_id TEXT, text TEXT,
    PRIMARY KEY(kind,id,edition,position)) WITHOUT ROWID;
CREATE VIRTUAL TABLE search USING fts5(kind UNINDEXED,id UNINDEXED,title,aliases,facts,passage,tokenize='porter unicode61');
CREATE VIEW payouts AS SELECT e.id, p.key AS ordinal, p.value AS report, json_extract(p.value,'$.stat') AS stat,
    json_extract(p.value,'$.minimum') AS minimum, json_extract(p.value,'$.maximum') AS maximum
    FROM entries e,json_each(e.record,'$.data.payouts') p WHERE e.kind='rewards';
CREATE VIEW workflow_variants AS SELECT e.id, v.key AS ordinal, json_extract(v.value,'$.name') AS name,
    json_extract(v.value,'$.status') AS status,json_extract(v.value,'$.outcome') AS outcome,v.value AS report
    FROM entries e,json_each(e.record,'$.data.variants') v WHERE e.kind='workflows';
CREATE VIEW acquisitions AS SELECT id,json_extract(record,'$.data.item_id') AS item_id,
    json_extract(record,'$.data.method') AS method,json_extract(record,'$.data.provider.name') AS provider,
    json_extract(record,'$.data.location.map_name') AS map_name,json_extract(record,'$.data.evidence') AS evidence
    FROM entries WHERE kind='item-acquisition';
CREATE VIEW editions AS SELECT e.id,v.key+1 AS edition,v.value AS descriptor
    FROM entries e,json_each(e.record,'$.data.reading_editions') v WHERE e.kind='library-works';
"""


class ReleaseFiles:
    def __init__(self, location):
        self.location = str(location)
        self.remote = self.location.startswith(("https://", "http://"))
        self.manifest = json.loads(self.read(self.location))

    def read(self, name):
        if self.remote:
            with urlopen(name, timeout=90) as stream:
                return stream.read()
        return Path(name).read_bytes()

    def part(self, metadata):
        path = PurePosixPath(metadata["path"])
        if path.is_absolute() or ".." in path.parts or urlsplit(str(path)).scheme or "\\" in str(path):
            raise ValueError("Invalid part path in release manifest.")
        name = urljoin(self.location, str(path)) if self.remote else Path(self.location).parent.joinpath(*path.parts)
        data = self.read(name)
        if sha256(data).hexdigest() != metadata["sha256"]:
            raise ValueError(f"Release checksum mismatch for {path}.")
        return json.loads(gzip.decompress(data))


def insert_record(db, row, document):
    kind, identity = row["kind"], str(row["id"])
    title, aliases, facts, passage = document["search"]
    db.execute("INSERT INTO entries VALUES(?,?,?,?,?)", (kind, identity, row.get("reader_title") or row["title"],
                                                          row["summary"], compact(row)))
    db.executemany("INSERT INTO citations VALUES(?,?,?,?)",
                   ((kind, identity, index, compact(citation)) for index, citation in enumerate(row["citations"])))
    db.executemany("INSERT INTO relationships VALUES(?,?,?,?,?,?)",
                   ((kind, identity, link["rel"], link.get("kind"), link.get("id"), link.get("url")) for link in row["links"]))
    pages = document.get("pages", ())
    db.executemany("INSERT INTO passages VALUES(?,?,?,?,?,?)",
                   ((kind, identity, edition, position, source_id, body) for edition, position, source_id, body in pages))
    db.execute("INSERT INTO search VALUES(?,?,?,?,?,?)", (kind, identity, title, " ".join(aliases), facts, passage))


def build_database(location, destination, domains=()):
    files = ReleaseFiles(location)
    manifest = files.manifest
    if manifest.get("schema_version") != 2 or manifest.get("audience") not in {"player", "application", "curator"}:
        raise ValueError("Choose a version 2 purpose-specific download manifest.")
    selected = set(domains) or set(manifest["domains"])
    if unknown := selected.difference(manifest["domains"]):
        raise ValueError(f"Unknown domains: {sorted(unknown)}")
    destination = Path(destination).resolve()
    destination.parent.mkdir(parents=True, exist_ok=True)
    count = 0
    with TemporaryDirectory(dir=destination.parent) as temp:
        candidate = Path(temp) / "candidate.sqlite"
        with closing(sqlite3.connect(candidate)) as db, db:
            db.executescript(SCHEMA)
            db.execute("INSERT INTO release VALUES(?,?,?,?)", (2, manifest["data_revision"], manifest["audience"], compact(sorted(selected))))
            db.executemany("INSERT INTO query_config VALUES(?,?)", [
                ("routes", compact(files.part(manifest["query_routes"]))),
                ("discovery", compact([k for k, g in manifest["collections"].items() if g["discover"]]))])
            for kind, group in manifest["collections"].items():
                if group["domain"] not in selected:
                    continue
                actual = 0
                for metadata in group["parts"]:
                    for record, document in files.part(metadata):
                        if kind != record["kind"]:
                            raise ValueError("Record outside its collection.")
                        insert_record(db, record, document)
                        actual += 1
                if actual != group["count"]:
                    raise ValueError(f"Record count mismatch for {kind}.")
                count += actual
            if db.execute("PRAGMA quick_check").fetchone() != ("ok",):
                raise ValueError("SQLite integrity check failed.")
        candidate.replace(destination)
    return {"data_revision": manifest["data_revision"], "audience": manifest["audience"], "entries": count}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("manifest", help="Path or URL of player.json, application.json or curator.json")
    parser.add_argument("destination", type=Path)
    parser.add_argument("--domain", action="append", default=[])
    args = parser.parse_args()
    print(compact(build_database(args.manifest, args.destination, args.domain)))


if __name__ == "__main__":
    main()
