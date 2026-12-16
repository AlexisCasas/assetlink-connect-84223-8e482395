"""Every relaxation has a normal document and hostile variants. All files are generated."""
import importlib.util
import unittest

import romax_fixtures as fx
import text_fixtures
import xlsx_fixtures
import text_reader
import xlsx_reader
from xlsx_fixtures import cell, head, row, sheet
from xlsx_reader import REL

HAS_PDF = importlib.util.find_spec("pypdf") is not None


def docx(data):
    return text_reader.extract(data, text_reader.DOCX)


def descriptions(result):
    return [c["proposal"]["description"] for c in result["candidates"]]


class Base(unittest.TestCase):
    def assert_refused(self, result, *reasons):
        self.assertEqual(result["status"], "unsupported", result)
        self.assertIn(result["reason"], reasons or ("unsafe_structure",), result)
        self.assertEqual((result["evidence"], result["candidates"]), ([], []))


class WordTests(Base):
    def test_header_footer_logo_and_link(self):
        r = docx(fx.tdr_document())
        self.assertEqual(r["status"], "succeeded", r)
        self.assertIn("Retirar cubierta de prueba", descriptions(r))
        self.assertIn("Ficha de referencia", [e["excerpt"] for e in r["evidence"]])
        self.assertNotIn("example.invalid", str(r), "link targets are never copied")

    def test_header_text_is_reported_as_not_read(self):
        r = docx(fx.tdr_document(header=text_fixtures.para("Código ficticio F-00")))
        self.assertEqual((r["status"], r["reason"]), ("partial", "unsupported_format"), r)
        self.assertNotIn("F-00", str(r["evidence"]))

    def test_empty_notes_and_office_extras(self):
        r = docx(fx.tdr_document(extra={
            "word/footnotes.xml": fx.margin("footnotes", "<w:footnote><w:p/></w:footnote>"),
            "docProps/custom.xml": "<Properties/>", "customXml/item1.xml": "<a/>",
            "docProps/thumbnail.jpeg": b"\xff\xd8\xffsynthetic"}))
        self.assertEqual(r["status"], "succeeded", r)

    def test_hostile_fields(self):
        for name, data in {
            "dde_in_footer": fx.tdr_document(footer=fx.field("DDEAUTO cmd \"/c calc\"")),
            "include_in_header": fx.tdr_document(header='<w:fldSimple w:instr="INCLUDETEXT x"/>'),
            "page_in_body": fx.tdr_document(body_extra=fx.field("PAGE")),
            "split_instruction": fx.tdr_document(footer=fx.field("DD") + fx.field("EAUTO x")),
            "data_binding": fx.tdr_document(header="<w:sdt><w:sdtPr><w:dataBinding/></w:sdtPr></w:sdt>"),
        }.items():
            with self.subTest(name=name):
                self.assert_refused(docx(data))

    def test_hostile_links_and_templates(self):
        for name, target in {"file": "file:///c:/synthetic", "unc": "\\\\host\\share",
                             "script": "javascript:alert(1)", "relative": "other.docx"}.items():
            with self.subTest(name=name):
                self.assert_refused(docx(fx.tdr_document(links=(("rId9", "hyperlink", target, True),))))
        for kind in ("image", "attachedTemplate", "oleObject"):
            with self.subTest(kind=kind):
                self.assert_refused(docx(fx.tdr_document(
                    links=(("rId9", kind, "https://example.invalid/x", True),))))

    def test_hostile_pictures(self):
        para = text_fixtures.para
        cases = {
            "shape_with_text": fx.drawing_inline("pic", "<w:txbxContent>" + para("x") + "</w:txbxContent>"),
            "clickable": fx.drawing_inline("pic", "<a:hlinkClick/>"),
            "linked_image": fx.drawing_inline().replace("r:embed", "r:link"),
            "wrong_relationship": fx.drawing_inline().replace('r:embed="rId2"', 'r:embed="rId3"'),
        }
        for name, body in cases.items():
            with self.subTest(name=name):
                self.assert_refused(docx(fx.tdr_document(body_extra=body)))
        self.assert_refused(docx(fx.tdr_document(extra={"word/media/image1.png": b"MZ executable"})))
        self.assert_refused(docx(fx.tdr_document(extra={"word/media/image1.png": fx.PNG + b"0" * 9000000})), "limit")

    def test_still_refused(self):
        para = text_fixtures.para
        for name, body in {"tracked_change": "<w:p><w:ins><w:r><w:t>x</w:t></w:r></w:ins></w:p>",
                           "content_control": "<w:sdt><w:sdtContent>" + para("x") + "</w:sdtContent></w:sdt>",
                           "legacy_picture": "<w:p><w:r><w:pict/></w:r></w:p>",
                           "footnote_reference": "<w:p><w:r><w:footnoteReference w:id=\"1\"/></w:r></w:p>"}.items():
            with self.subTest(name=name):
                self.assert_refused(docx(fx.tdr_document(body_extra=body)), "unsafe_structure", "unsupported_format")


class ExcelTests(Base):
    def test_visit_format(self):
        r = xlsx_reader.extract(fx.visit_workbook())
        self.assertIn(r["status"], ("succeeded", "partial"), r)
        found = {c["proposal"]["description"]: c["proposal"] for c in r["candidates"]}
        self.assertEqual((found["Plancha ficticia"]["quantity"], found["Plancha ficticia"]["unit_raw"]), ("12", "und"))
        self.assertEqual(found["Desmontar cubierta de prueba"]["quantity"], "40")
        self.assertEqual(found["Andamio ficticio"]["quantity"], "2")
        self.assertNotIn("111", str([c["proposal"] for c in r["candidates"]]), "prices are never proposed")
        cells = [e["location"]["cells"] for e in r["evidence"]]
        self.assertIn("A13:P13", cells)

    def test_quote_format(self):
        r = xlsx_reader.extract(fx.quote_workbook())
        found = {c["proposal"]["description"]: c["proposal"] for c in r["candidates"]}
        self.assertEqual(found["Movilización ficticia"]["unit_raw"], "GLB")
        self.assertEqual(found["Material ficticio valorizado"]["quantity"], "3")
        self.assertNotIn("25", str([p.get("unit_raw") for p in found.values()]))

    def test_vertical_merge_still_needs_review(self):
        rows = [head(), row(2, cell("B2", "Trabajo"), cell("C2", "und"), cell("D2", "2", "n")),
                row(3, cell("C3", "und"))]
        r = xlsx_reader.extract(xlsx_fixtures.workbook([("M", sheet(rows, fx.merge("B2:B3")), "visible")]))
        self.assertIn("merged_cell", r["candidates"][0]["proposal"]["flags"])
        self.assertIsNone(r["candidates"][0]["proposal"]["quantity"])

    def test_formulas_are_never_evaluated(self):
        rows = [head(), row(2, cell("B2", "Trabajo"), cell("C2", "und"),
                            cell("D2", "9", "n", formula="cmd|' /C calc'!A0"))]
        p = xlsx_reader.extract(xlsx_fixtures.workbook([("M", sheet(rows), "visible")]))["candidates"][0]["proposal"]
        self.assertEqual((p["quantity"], p["quantity_raw"]), (None, "9"))

    def test_hostile_defined_names(self):
        for name, value, attribute in (("dde", "cmd|'/c calc'!A1", ""), ("external", "[1]Hoja!$A$1", ""),
                                       ("function", "EXEC(\"calc\")", ""), ("vba", "Hoja!$A$1", ' function="true"'), ("macro", "Hoja!$A$1", ' xlm="1"')):
            data = fx.rezip(fx.visit_workbook(), replace={"xl/workbook.xml": (
                "<definedNames>", '<definedNames><definedName name="x"%s>%s</definedName>'
                % (attribute, value.replace('"', "&quot;")))})
            with self.subTest(name=name):
                self.assert_refused(xlsx_reader.extract(data))

    def test_defined_name_flags_written_as_false(self):
        data = fx.rezip(fx.visit_workbook(), replace={"xl/workbook.xml": (
            'name="_xlnm.Print_Area"', 'function="false" hidden="false" vbProcedure="false" name="_xlnm.Print_Area"')})
        self.assertIn(xlsx_reader.extract(data)["status"], ("succeeded", "partial"))

    def test_hostile_drawings_and_relationships(self):
        base = fx.visit_workbook()
        sheet_rels = "xl/worksheets/_rels/sheet1.xml.rels"
        variants = {
            "shape": {"xl/drawings/drawing1.xml": fx.picture("sp")},
            "chart": {"xl/drawings/drawing1.xml": fx.picture("graphicFrame")},
            "clickable": {"xl/drawings/drawing1.xml": fx.picture(extra="<a:hlinkClick/>")},
            "remote_image": {"xl/drawings/_rels/drawing1.xml.rels": fx.rels(
                ("rId1", "image", "https://example.invalid/x.png", True))},
            "ole": {sheet_rels: fx.rels(("rId1", "oleObject", "../embeddings/oleObject1.bin", False))},
            "file_link": {sheet_rels: fx.rels(("rId1", "hyperlink", "file:///c:/x", True))},
            "escape": {sheet_rels: fx.rels(("rId1", "drawing", "../../../evil.xml", False))},
            "fake_image": {"xl/media/image1.png": b"MZ executable"},
            "macro": {"xl/vbaProject.bin": b"synthetic"},
        }
        for name, extra in variants.items():
            with self.subTest(name=name):
                self.assert_refused(xlsx_reader.extract(fx.rezip(base, extra=extra)))

    def test_still_refused(self):
        base = fx.visit_workbook()
        comments = fx.rezip(base, replace={"xl/worksheets/sheet1.xml": ("<drawing/>", "<legacyDrawing/>")})
        self.assert_refused(xlsx_reader.extract(comments))
        self.assert_refused(xlsx_reader.extract(fx.rezip(base, extra={"xl/externalLinks/externalLink1.xml": "<a/>"})))


@unittest.skipUnless(HAS_PDF, "needs the pinned pypdf")
class PdfTests(Base):
    XMP = b"<< /Type /Metadata /Subtype /XML /Length 8 >>\nstream\n<x:xmp/>\nendstream"

    def read(self, data):
        import pdf_reader
        return pdf_reader.extract(data)

    def test_text_logo_and_links(self):
        for name, data in {
            "web": fx.tdr_pdf(),
            "internal": fx.tdr_pdf(fx.link_annotation(b"[0 /Fit]", b"/GoTo", b"/D")),
            "mail": fx.tdr_pdf(fx.link_annotation(b"(mailto:alguien@example.invalid)")),
            "indirect": fx.tdr_pdf(
                b"<< /Type /Annot /Subtype /Link /Rect [1 1 2 2] /A 7 0 R >>",
                extra_objects=(b"<< /Type /Action /S /URI /URI (https://example.invalid/) >>",)),
        }.items():
            with self.subTest(name=name):
                r = self.read(data)
                self.assertIn(r["status"], ("succeeded", "partial"), r)
                self.assertIn("Objeto: Cambio ficticio de cubierta", descriptions(r))
                self.assertNotIn("example.invalid", str(r))

    def test_xmp_metadata(self):
        data = fx.tdr_pdf(image=False, root_extra=b"/Metadata 6 0 R", extra_objects=(self.XMP,))
        self.assertEqual(self.read(data)["status"], "succeeded", self.read(data))

    def test_opening_view_only(self):
        data = fx.tdr_pdf(root_extra=b"/OpenAction [4 0 R /XYZ null null 0]", image=False)
        self.assertIn(self.read(data)["status"], ("succeeded", "partial"), self.read(data))
        for name, value in {"action": b"<< /S /JavaScript /JS (x) >>", "launch": b"[4 0 R /Launch]",
                            "nested": b"[4 0 R /XYZ << /S /Launch >>]", "no_page": b"[(x) /Fit]"}.items():
            with self.subTest(name=name):
                self.assert_refused(self.read(fx.tdr_pdf(root_extra=b"/OpenAction " + value, image=False)))

    def tagged(self, attributes):
        element = b"<< /Type /StructElem /S /P /P 6 0 R /A " + attributes + b" >>"
        return fx.tdr_pdf(image=False, root_extra=b"/StructTreeRoot 6 0 R", extra_objects=(
            b"<< /Type /StructTreeRoot /K 7 0 R >>", element))

    def test_tagged_layout_attributes(self):
        r = self.read(self.tagged(b"<< /O /Layout /Placement /Block /BBox [1 1 2 2] >>"))
        self.assertIn(r["status"], ("succeeded", "partial"), r)

    def test_hostile_tag_attributes(self):
        for name, attributes in {
            "action": b"<< /Type /Action /S /Launch /F (calc.exe) >>",
            "disguised": b"<< /O /Layout /S /JavaScript /JS (x) >>",
            "nested": b"<< /O /Layout /Placement << /S /Launch >> >>",
            "unknown_owner": b"<< /O /JavaScript >>",
        }.items():
            with self.subTest(name=name):
                self.assert_refused(self.read(self.tagged(attributes)))

    def test_hostile_links(self):
        link = fx.link_annotation
        for name, annotation in {
            "launch": link(b"(calc.exe)", b"/Launch", b"/F"),
            "script_action": link(b"(app.alert)", b"/JavaScript", b"/JS"),
            "script_uri": link(b"(javascript:alert)"),
            "file_uri": link(b"(file:///c:/x)"),
            "remote_document": link(b"(other.pdf)", b"/GoToR", b"/F"),
            "chained": link(more=b"").replace(b" >> >>", b" /Next << /S /Launch >> >> >>"),
            "extra_trigger": link(more=b"/AA << /E << /S /JavaScript /JS (x) >> >> "),
            "widget": b"<< /Type /Annot /Subtype /Widget /Rect [1 1 2 2] >>",
            "attachment": b"<< /Type /Annot /Subtype /FileAttachment /Rect [1 1 2 2] >>",
        }.items():
            with self.subTest(name=name):
                self.assert_refused(self.read(fx.tdr_pdf(annotation)))

    def test_approved_link_does_not_open_other_doors(self):
        action = b"<< /Type /Action /S /URI /URI (https://example.invalid/) >>"
        annotation = b"<< /Type /Annot /Subtype /Link /Rect [1 1 2 2] /A 7 0 R >>"
        self.assert_refused(self.read(fx.tdr_pdf(annotation, root_extra=b"/OpenAction 7 0 R",
                                                 extra_objects=(action,))))
        self.assert_refused(self.read(fx.tdr_pdf(extra_objects=(action,))))

    def test_hostile_metadata(self):
        self.assert_refused(self.read(fx.tdr_pdf(root_extra=b"/Metadata 3 0 R")))
        bomb = (b"<< /Type /Metadata /Subtype /XML /Length 9000000 >>\nstream\n"
                + b"0" * 9000000 + b"\nendstream")
        self.assert_refused(self.read(fx.tdr_pdf(image=False, root_extra=b"/Metadata 6 0 R",
                                                 extra_objects=(bomb,))), "limit")


if __name__ == "__main__":
    unittest.main()
