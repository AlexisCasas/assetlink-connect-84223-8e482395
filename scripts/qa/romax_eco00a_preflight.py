"""Read-only ROMAX workbook inspection. Never prints individual prices or records."""
import argparse
from collections import Counter
from pathlib import Path
from openpyxl import load_workbook

def inspect(path):
    book = load_workbook(path, read_only=True, data_only=True)
    try:
        result = {}
        for name in ("Matriz materiales", "Dados de Alta", "Historial precios", "Parámetros", "Categorías"):
            sheet = book[name]
            sheet.reset_dimensions()
            rows = list(sheet.iter_rows(values_only=True))
            result[name] = {"nonempty_rows": sum(any(v is not None for v in r) for r in rows),
                            "excel_errors": sum(isinstance(v,str) and v in ("#REF!","#DIV/0!","#VALUE!","#N/A","#NAME?","#NUM!","#NULL!") for r in rows for v in r)}
        return result
    finally:
        book.close()

if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("workbook", type=Path)
    args = parser.parse_args()
    for name, stats in inspect(args.workbook).items():
        print(name, stats)
