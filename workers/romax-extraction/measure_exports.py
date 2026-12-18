"""Re-save the synthetic documents with a real office suite and report what each reader does.

Measurement only: inputs are generated here, never real documents. Exit status is
non-zero only if the converter itself fails or a reader raises.
"""
import io
import pathlib
import subprocess
import sys
import tempfile
import zipfile

import pypdf
from pypdf.generic import DictionaryObject, IndirectObject

import pdf_reader
import romax_fixtures as fx
import text_reader
import xlsx_reader

READERS = {
    "xlsx": xlsx_reader.extract,
    "docx": lambda data: text_reader.extract(data, text_reader.DOCX),
    "pdf": pdf_reader.extract,
}


def convert(source, target, folder):
    subprocess.run(["soffice", "--headless", "--convert-to", target, "--outdir", str(folder), str(source)],
                   check=True, timeout=120, stdout=subprocess.DEVNULL)
    return (folder / (source.stem + "." + target)).read_bytes()


def pdf_keys(data):
    """Keys, plus annotation objects, to explain a rejection of a synthetic file."""
    reader = pypdf.PdfReader(io.BytesIO(data))
    found = set()
    for generation, entries in reader.xref.items():
        for number in entries if generation != 65535 else ():
            value = IndirectObject(number, generation, reader).get_object() if number else None
            if isinstance(value, DictionaryObject):
                found.update(map(str, value.keys()))
                if "/A" in value or value.get("/Subtype") == "/Link":
                    print("| | objeto | %s | | |" % repr(value)[:400].replace("|", " "))
    return found


def main():
    sources = {"visita.xlsx": fx.visit_workbook(), "cotizacion.xlsx": fx.quote_workbook(),
               "tdr.docx": fx.tdr_document()}
    print("| documento | salida de LibreOffice | resultado | motivo | partidas |")
    print("|---|---|---|---|---|")
    with tempfile.TemporaryDirectory() as temp:
        for name, data in sources.items():
            source = pathlib.Path(temp) / name
            source.write_bytes(data)
            for target in (source.suffix[1:], "pdf"):
                folder = pathlib.Path(temp) / ("out-" + source.stem + "-" + target)
                folder.mkdir()
                output = convert(source, target, folder)
                result = READERS[target](output)
                print("| %s | %s | %s | %s | %d |" % (
                    name, target, result["status"], result.get("reason") or "-", len(result["candidates"])))
                if result["status"] == "unsupported" and target == "pdf":
                    print("| | claves PDF | %s | | |" % " ".join(sorted(pdf_keys(output))))
                if result["status"] == "unsupported" and target != "pdf":
                    with zipfile.ZipFile(folder / (source.stem + "." + target)) as package:
                        print("| | partes | %s | | |" % " ".join(sorted(package.namelist())))


if __name__ == "__main__":
    sys.exit(main())
