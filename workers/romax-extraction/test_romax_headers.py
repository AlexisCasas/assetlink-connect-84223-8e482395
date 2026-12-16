import unittest
from xlsx_reader import extract
from xlsx_fixtures import workbook, sheet, row, cell


class RomaxHeaderTests(unittest.TestCase):
    def test_material_and_equipment_synthetic(self):
        for label, unit in [("DESCRIPCIÓN DEL MATERIAL", "U.M."),
                            ("Descripción de equipos de apoyo", "UND")]:
            with self.subTest(label=label):
                rows = [row(1, cell("A1", label), cell("B1", "CANT."), cell("C1", unit)),
                        row(2, cell("A2", "Recurso sintético"), cell("B2", "2", "n"), cell("C2", "UND"))]
                result = extract(workbook([("Alcance", sheet(rows), "visible")]))
                self.assertEqual(result["status"], "succeeded", result)
                self.assertEqual(len(result["candidates"]), 1)
                proposal = result["candidates"][0]["proposal"]
                self.assertEqual((proposal["description"], proposal["quantity"], proposal["unit_raw"]),
                                 ("Recurso sintético", "2", "UND"))
                self.assertEqual(result["evidence"][result["candidates"][0]["evidence_ordinal"]-1]["location"]["cells"], "A2:C2")

    def test_description_alone_is_not_a_table(self):
        rows = [row(1, cell("A1", "DESCRIPCIÓN DEL MATERIAL")),
                row(2, cell("A2", "Recurso sintético"))]
        result = extract(workbook([("Alcance", sheet(rows), "visible")]))
        self.assertEqual(result["status"], "partial")
        self.assertEqual(result["candidates"], [])

    def test_macro_still_rejected(self):
        result = extract(workbook(mutate=lambda parts: parts.update({"xl/vbaProject.bin": "synthetic"})))
        self.assertEqual(result["reason"], "unsafe_structure")
        self.assertEqual(result["candidates"], [])


if __name__ == "__main__":
    unittest.main()
