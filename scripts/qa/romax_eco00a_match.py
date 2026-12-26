"""Conservative matching of matrix rows against an exported catalog; no writes."""
import unicodedata
from collections import Counter

def norm(value):
    return " ".join(unicodedata.normalize("NFKC", str(value or "")).casefold().split())

def key(row):
    return tuple(norm(row.get(f)) for f in ("name","unit","specification","brand","presentation"))

def classify(source, catalog):
    """Inputs are normalized-field dictionaries; return status and candidate IDs.
    No fuzzy matches are automatically accepted. Codes must agree with identity.
    """
    if not norm(source.get("name")) or not norm(source.get("unit")):
        return "incomplete", []
    code = norm(source.get("code"))
    by_code = [r for r in catalog if code and norm(r.get("code")) == code]
    exact = [r for r in catalog if key(r) == key(source)]
    if len(by_code) > 1 or len(exact) > 1:
        return "ambiguous", [r["id"] for r in by_code + exact]
    if by_code:
        if key(by_code[0]) == key(source):
            return "exact", [by_code[0]["id"]]
        return "review_conflict", [by_code[0]["id"]]
    if exact:
        return "review_identity", [exact[0]["id"]]
    similar = [r for r in catalog if norm(r.get("name")) == norm(source["name"])]
    return ("review_identity", [r["id"] for r in similar]) if similar else ("new_candidate", [])

def summarize(rows, catalog):
    return dict(Counter(classify(row, catalog)[0] for row in rows))
