"""Homologation and plan building with invented materials and amounts."""
import tempfile
import unittest
from datetime import date
from pathlib import Path

import romax_eco00a_import as imp
from romax_eco00a_homologate import classify_rows


def row(code, name="Pieza ficticia", unit="UND", cost=50, **extra):
    base = dict(code=code, name=name, unit=unit, specification=None, brand=None,
                supplier="PROVEEDOR INVENTADO | RUC 20000000001", cost=cost,
                consulted=date(2030, 3, 1), days=120, fii_exceptional=None,
                with_igv=None, without_igv=None, state="Pendiente")
    base.update(extra)
    return base


def source(code, name="Pieza ficticia", unit="UND", item="i1", status="confirmed"):
    return dict(source_code=code, source_name=name, source_unit=unit, source_specification=None,
                source_brand=None, mapping_status=status, cost_item_id=item if status == "confirmed" else None)


def item(ident, name="Pieza ficticia", unit="UND", active=True):
    return dict(id=ident, code=ident, name=name, default_unit_code=unit, is_active=active)


class ClassificationTest(unittest.TestCase):
    def one(self, r, sources, items, others=()):
        return classify_rows([r, *others], sources, items)[0]["status"]

    def test_each_outcome(self):
        items = [item("i1")]
        self.assertEqual(self.one(row("A"), [source("A")], items), "confirmada")
        self.assertEqual(self.one(row("A", name="Otra cosa"), [source("A")], items), "modificacion_de_nombre")
        self.assertEqual(self.one(row("A", unit="KG"), [source("A")], items), "diferencia_de_unidad")
        self.assertEqual(self.one(row("A", specification="3 mm"), [source("A")], items),
                         "diferencia_de_especificacion")
        self.assertEqual(self.one(row("A"), [source("A")], [item("i1", active=False)]), "inactivo")
        self.assertEqual(self.one(row("A"), [source("A")], items, [row("A")]), "codigo_duplicado")
        self.assertEqual(self.one(row("Z", name="Nunca visto"), [], items), "material_nuevo")
        self.assertEqual(self.one(row("Z"), [], items), "ambigua")
        self.assertEqual(self.one(row("A", name="Sin par"), [source("A", name="Sin par", status="needs_review")],
                                  items), "pendiente_de_revision")

    def test_unit_spelling_is_equivalent_but_look_alikes_never_confirm(self):
        self.assertEqual(self.one(row("A", unit="ML"), [source("A", unit="ML")], [item("i1", unit="M")]),
                         "confirmada")
        pending = source("A", name="PIEZAS FICTICIAS", status="needs_review")
        self.assertEqual(self.one(row("A", name="PIEZAS FICTICIAS"), [pending], [item("i1")]), "ambigua")


class PlanTest(unittest.TestCase):
    def setUp(self):
        self.catalog = {"sources": [source("A")], "items": [item("i1")]}

    def record(self, ident, cost, when, evidence="x.zip | ENERO/FACTURAS/F001-1.pdf"):
        return dict(record=ident, code="A", consulted=when, cost=cost, days=120,
                    supplier="PROVEEDOR INVENTADO | RUC 20000000001", evidence=evidence, notes=None)

    def build(self, rows, records):
        return imp.build_plan(rows, records, self.catalog, "0" * 64, date(2030, 4, 1))

    def test_history_is_draft_and_current_is_pending(self):
        current = row("A", cost=12.345678)
        records = [self.record("H2", 12.345678, date(2030, 3, 1)),
                   self.record("H1", 10, date(2030, 1, 1)),
                   self.record("H1b", 10, date(2030, 1, 1))]
        plan, report, summary = self.build([current], records)
        self.assertEqual([r["status"] for r in plan["rates"]], ["draft", "pending_review"])
        self.assertEqual([r["unit_cost_original"] for r in plan["rates"]], ["10", "12.345678"])
        self.assertEqual(plan["rates"][1]["tax_treatment"], "inclusive")
        self.assertEqual(plan["rates"][1]["source_type"], "supplier_invoice")
        self.assertEqual(plan["rates"][1]["valid_until"], "2030-06-29")
        self.assertEqual(summary["no_importado"], {"historial_duplicado_exacto": 1})
        self.assertNotIn("approved", [r["status"] for r in plan["rates"]])

    def test_references_are_stable_between_runs(self):
        a = self.build([row("A")], [])[0]["rates"]
        b = self.build([row("A")], [])[0]["rates"]
        self.assertEqual(a[0]["source_reference"], b[0]["source_reference"])

    def test_no_price_or_unconfirmed_rows_are_left_out(self):
        plan, report, summary = self.build([row("A", cost=0), row("B", name="Nunca visto")], [])
        self.assertEqual(plan["rates"], [])
        self.assertEqual(report[0]["costo_con_igv"], "Precio pendiente de validación")
        self.assertEqual(summary["no_importado"], {"sin_costo_valido": 1, "homologacion_material_nuevo": 1})

    def test_supplier_needs_a_tax_number(self):
        self.assertIsNone(imp.parse_supplier("Tienda sin documento"))
        self.assertIsNone(self.build([row("A", supplier=None)], [])[0]["rates"][0]["tax_id"])

    def test_more_than_six_decimals_and_workbook_mismatch_stop(self):
        self.assertRaises(imp.Abort, self.build, [row("A", cost=1.1234567)], [])
        self.assertRaises(imp.Abort, self.build, [row("A", with_igv=1, without_igv=1)], [])

    def test_private_output_is_refused_inside_a_repository(self):
        with tempfile.TemporaryDirectory() as folder:
            (Path(folder) / ".git").mkdir()
            self.assertRaises(imp.Abort, imp.outside_repository, Path(folder) / "out")


if __name__ == "__main__":
    unittest.main()
