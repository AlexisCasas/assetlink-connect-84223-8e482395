"""Row-by-row homologation of the price matrix against the tenant catalog. Read-only.

Nothing approximate is ever confirmed: only an existing 'confirmed' source mapping whose
source fields, catalog item and unit still agree is eligible for import.
"""
import re
import unicodedata
from collections import Counter, defaultdict

from romax_eco00a_match import norm

# Spelling variants of the same unit. No quantity conversion happens here.
UNIT_ALIASES = {"UNIDAD": "UND", "UN": "UND", "PZA": "UND", "ML": "M", "MT": "M",
                "M²": "M2", "M³": "M3", "KILO": "KG", "L": "LT", "GALON": "GAL", "RLL": "ROLLO"}
# Units the catalog does not define; they need a commercial decision.
UNRESOLVED_UNITS = {"ZZ", "GL"}

CONFIRMED = "confirmada"
NAME_CHANGE = "modificacion_de_nombre"
UNIT_DIFF = "diferencia_de_unidad"
SPEC_DIFF = "diferencia_de_especificacion"
DUP_CODE = "codigo_duplicado"
NEW = "material_nuevo"
AMBIGUOUS = "ambigua"
INACTIVE = "inactivo"
PENDING = "pendiente_de_revision"


def unit_code(value):
    text = str(value or "").strip().upper()
    text = "".join(c for c in unicodedata.normalize("NFD", text) if unicodedata.category(c) != "Mn")
    return UNIT_ALIASES.get(text, text)


def loose(value):
    """Spelling-insensitive name, used only to flag look-alikes for a person."""
    text = unicodedata.normalize("NFD", norm(value))
    text = "".join(c for c in text if unicodedata.category(c) != "Mn")
    text = text.replace("thiner", "thinner")
    words = [w for w in re.split(r"[^a-z0-9/]+", text) if w and w not in ("de", "del", "para", "y", "x")]
    return " ".join(w[:-1] if len(w) > 3 and w.endswith("s") else w for w in words)


def classify_rows(rows, sources, items):
    """rows: matrix dicts (code,name,unit,specification,brand,cost);
    sources: tenant source mappings; items: tenant catalog items."""
    codes = Counter(norm(r["code"]) for r in rows)
    by_code = defaultdict(list)
    for source in sources:
        by_code[norm(source["source_code"])].append(source)
    by_item = {i["id"]: i for i in items}
    lookalikes = defaultdict(set)
    for r in rows:
        lookalikes[loose(r["name"])].add(r["code"])
    catalog_names = defaultdict(list)
    for item in items:
        catalog_names[loose(item["name"])].append(item)

    result = []
    for row in rows:
        code = norm(row["code"])
        mapped = by_code.get(code, [])
        status, reason, item_id = PENDING, "", None
        similar = sorted(lookalikes[loose(row["name"])] - {row["code"]})
        if codes[code] > 1 or len(mapped) > 1:
            status, reason = DUP_CODE, "el código aparece más de una vez"
        elif not mapped:
            matches = catalog_names.get(loose(row["name"]), [])
            if matches or similar:
                status, reason = AMBIGUOUS, "sin correspondencia; hay nombres parecidos"
            else:
                status, reason = NEW, "código sin correspondencia ni nombre parecido"
        else:
            source = mapped[0]
            item = by_item.get(source.get("cost_item_id"))
            if norm(row["name"]) != norm(source["source_name"]):
                status, reason = NAME_CHANGE, "el nombre cambió respecto de la fuente registrada"
            elif unit_code(row["unit"]) != unit_code(source["source_unit"]):
                status, reason = UNIT_DIFF, "la unidad cambió respecto de la fuente registrada"
            elif any(norm(row.get(a)) != norm(source.get(b)) for a, b in
                     (("specification", "source_specification"), ("brand", "source_brand"))):
                status, reason = SPEC_DIFF, "especificación o marca distinta de la fuente registrada"
            elif source["mapping_status"] == "confirmed":
                if item is None:
                    status, reason = PENDING, "correspondencia sin recurso en la organización"
                elif not item.get("is_active"):
                    status, reason = INACTIVE, "el recurso está inactivo"
                elif unit_code(item["default_unit_code"]) != unit_code(row["unit"]):
                    status, reason = UNIT_DIFF, "la unidad del recurso no coincide"
                elif norm(item["name"]) != norm(row["name"]):
                    status, reason = NAME_CHANGE, "el nombre del recurso no coincide"
                else:
                    status, item_id = CONFIRMED, item["id"]
            else:
                near = catalog_names.get(loose(row["name"]), [])
                other_unit = [i for i in near if unit_code(i["default_unit_code"]) != unit_code(row["unit"])]
                if unit_code(row["unit"]) in UNRESOLVED_UNITS:
                    status, reason = UNIT_DIFF, "unidad no definida en el catálogo (" + str(row["unit"]) + ")"
                elif other_unit:
                    status, reason = UNIT_DIFF, "recurso parecido en otra unidad: " + _codes(other_unit)
                elif similar:
                    status, reason = AMBIGUOUS, "nombre parecido en: " + ", ".join(similar)
                elif near:
                    status, reason = AMBIGUOUS, "posible recurso existente: " + _codes(near)
                else:
                    status, reason = PENDING, "correspondencia pendiente sin candidato exacto"
        result.append({"code": row["code"], "status": status, "reason": reason, "item_id": item_id})
    return result


def _codes(items):
    return ", ".join(sorted(str(i.get("code")) for i in items))
