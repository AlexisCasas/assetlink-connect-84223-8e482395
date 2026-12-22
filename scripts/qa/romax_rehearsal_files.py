"""Writes the two synthetic files of the rehearsal and prints their SHA-256. No network, no real data.

Usage: python3 scripts/qa/romax_rehearsal_files.py <new or empty folder>
The bytes are always the same, so the hashes can be compared before authorizing a reading.
"""
import hashlib
import os
import sys

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "workers", "romax-extraction"))
import xlsx_fixtures as x  # noqa: E402

TXT_NAME, XLSX_NAME = "ensayo-ficticio-alcance.txt", "ensayo-ficticio-metrado.xlsx"


def item(n, description, unit="", quantity="", price=""):
    cells = [x.cell("B%d" % n, description)]
    if unit:
        cells.append(x.cell("C%d" % n, unit))
    if quantity:
        # A dot-decimal or whole number is a numeric cell; anything else stays as written text.
        cells.append(x.cell("D%d" % n, quantity, "n" if quantity.replace(".", "", 1).isdigit() else "inlineStr"))
    if price:
        cells.append(x.cell("F%d" % n, price, "n"))
    return x.row(n, *cells)


def files():
    text = ("Objeto: Servicio ficticio de ensayo QA\n"
            "Alcance: Inspeccion sintetica de soportes ficticios\n"
            "Especificaciones tecnicas: Norma ficticia QA-01\n").encode()
    visible = x.sheet([x.head(),
                       item(2, "Plancha ficticia QA", "m2", "12", "9999"),
                       item(3, "Anclaje ficticio QA"),
                       item(4, "Pintura ficticia QA", "gal", "1,250"),
                       item(5, "Plancha ficticia QA", "m2", "15")])
    hidden = x.sheet([x.head(), item(2, "Fila ficticia de hoja oculta", "und", "8")])
    return {TXT_NAME: text,
            XLSX_NAME: x.workbook([("Metrado", visible, "visible"), ("Oculta", hidden, "hidden")])}


if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit(__doc__)
    os.makedirs(sys.argv[1], exist_ok=True)
    for name, data in files().items():
        with open(os.path.join(sys.argv[1], name), "xb") as handle:  # never overwrites
            handle.write(data)
        print(hashlib.sha256(data).hexdigest(), name, len(data))
