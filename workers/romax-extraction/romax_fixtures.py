"""Invented documents that reproduce the structure of ROMAX formats.

Only section titles and column headings follow the real templates. Every client,
item, quantity and price here is fictitious.
"""
import io
import zipfile

import pdf_fixtures
import text_fixtures
import xlsx_fixtures
from xlsx_fixtures import cell, row, sheet
from xlsx_reader import CT, PKG, REL

PNG = bytes.fromhex("89504e470d0a1a0a0000000d4948445200000001000000010800000000"
                    "3a7e9b550000000a49444154789c63680000008200816ad4a2c20000000049454e44ae426082")
SHEETDR = "http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing"
A = "http://schemas.openxmlformats.org/drawingml/2006/main"
PIC = "http://schemas.openxmlformats.org/drawingml/2006/picture"
WP = "http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"


def rezip(data, extra=None, replace=None):
    """Copy a synthetic package, adding or rewriting parts."""
    with zipfile.ZipFile(io.BytesIO(data)) as source:
        parts = {name: source.read(name) for name in source.namelist()}
    for name, changes in (replace or {}).items():
        for old, new in (changes if isinstance(changes, list) else [changes]):
            assert old.encode() in parts[name], (name, old)
            parts[name] = parts[name].replace(old.encode(), new.encode(), 1)
    parts.update({k: v.encode() if isinstance(v, str) else v for k, v in (extra or {}).items()})
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as target:
        for name, content in parts.items():
            target.writestr(zipfile.ZipInfo(name, date_time=(2026, 1, 1, 0, 0, 0)), content,
                            compress_type=zipfile.ZIP_DEFLATED)
    return out.getvalue()


def rels(*entries):
    return ('<Relationships xmlns="' + PKG + '">' + "".join(
        '<Relationship Id="%s" Type="%s/%s" Target="%s"%s/>'
        % (rid, REL, kind, target, ' TargetMode="External"' if external else "")
        for rid, kind, target, external in entries) + "</Relationships>")


def text(ref, value):
    return cell(ref, value)


def number(ref, value):
    return cell(ref, value, "n")


def visit_rows():
    return [
        row(1, text("A1", "DOCUMENTO DE ALCANCE TÉCNICO")),
        row(2, text("A2", "CLIENTE: Cliente Ficticio"), text("M2", "FECHA DE VISITA: 14/01/2030")),
        row(3, text("A3", "RECURSOS PARA EL REQUERIMIENTO DEL TRABAJO")),
        row(4, text("F4", "CATEGORÍA"), text("I4", "# PERSONAL"), text("K4", "H-H"), text("M4", "DÍAS")),
        row(5, text("F5", "SOLDADOR"), number("I5", "1"), number("M5", "2")),
        row(6, text("F6", "AYUDANTE"), number("I6", "2"), number("M6", "2")),
        row(8, text("A8", "DETALLAR CANTIDADES, METRADOS, ACTIVIDADES CONCRETAS:"),
            text("M8", "CANT."), text("N8", "U.M")),
        row(9, text("A9", "Desmontar cubierta de prueba"), number("M9", "40"), text("N9", "m2")),
        row(10, text("A10", "Descripción de equipos de apoyo"), text("O10", "Cant."), text("P10", "Días")),
        row(11, text("A11", "Andamio ficticio"), number("O11", "2"), number("P11", "3")),
        row(12, text("A12", "DESCRIPCIÓN DEL MATERIAL"), text("M12", "CANT."), text("N12", "U.M."),
            text("O12", "C.U."), text("P12", "C.T.")),
        row(13, text("A13", "Plancha ficticia"), number("M13", "12"), text("N13", "und"),
            number("O13", "111"), cell("P13", "1332", "n", formula="M13*O13")),
    ]


def quote_rows():
    return [
        row(1, text("A1", "COTIZACIÓN RMX-0000-0000")),
        row(3, text("A3", "ITEM"), text("B3", "DESCRIPCION DEL REQUERIMIENTO"), text("F3", "UNID"),
            text("G3", "CANT"), text("H3", "CU"), text("I3", "COSTO PARCIAL")),
        row(4, text("A4", "1.10"), text("B4", "TRABAJOS PRELIMINARES"),
            cell("I4", "100", "n", formula="SUM(I5:I5)")),
        row(5, text("A5", "1.11"), text("B5", "Movilización ficticia"), text("F5", "GLB"),
            number("G5", "1"), number("H5", "100"), cell("I5", "100", "n", formula="G5*H5")),
        row(6, text("A6", "2.01"), text("B6", "Material ficticio valorizado"), text("F6", "und"),
            number("G6", "3"), number("H6", "25"), cell("I6", "75", "n", formula="G6*H6")),
        row(7, text("A7", "2.02"), text("B7", "Material ficticio sin precio"), text("F7", "und"),
            number("G7", "5"), number("H7", "0")),
        row(9, text("A9", "PLAZO DE ENTREGA DEL SERVICIO: 10 días útiles")),
    ]


def merge(*ranges):
    return '<mergeCells count="%d">%s</mergeCells>' % (
        len(ranges), "".join('<mergeCell ref="%s"/>' % r for r in ranges))


def anchor(tag, column, line):
    return ("<xdr:%s><xdr:col>%d</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>%d</xdr:row>"
            "<xdr:rowOff>0</xdr:rowOff></xdr:%s>") % (tag, column, line, tag)


def picture(body_tag="pic", extra=""):
    return ('<xdr:wsDr xmlns:xdr="' + SHEETDR + '" xmlns:a="' + A + '" xmlns:r="' + REL + '">'
            '<xdr:twoCellAnchor>' + anchor("from", 0, 0) + anchor("to", 2, 3) +
            '<xdr:' + body_tag + '><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr/></xdr:nvPicPr>'
            '<xdr:blipFill><a:blip r:embed="rId1"/><a:stretch><a:fillRect/></a:stretch></xdr:blipFill>'
            '<xdr:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="100000" cy="100000"/></a:xfrm>'
            '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></xdr:spPr>'
            + extra + '</xdr:' + body_tag + '><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>')


def office_parts():
    """Parts that a workbook saved by a desktop office suite normally carries."""
    return {
        "xl/worksheets/_rels/sheet1.xml.rels": rels(
            ("rId1", "drawing", "../drawings/drawing1.xml", False),
            ("rId2", "printerSettings", "../printerSettings/printerSettings1.bin", False),
            ("rId3", "hyperlink", "https://example.invalid/catalogo", True)),
        "xl/drawings/drawing1.xml": picture(),
        "xl/drawings/_rels/drawing1.xml.rels": rels(("rId1", "image", "../media/image1.png", False)),
        "xl/media/image1.png": PNG,
        "xl/printerSettings/printerSettings1.bin": b"\x00\x01synthetic",
        "xl/calcChain.xml": '<calcChain xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"/>',
    }


def visit_workbook():
    merges = merge("A1:P1", "A2:L2", "A8:L8", "A9:L9", "A10:N10", "A11:N11", "A12:L12", "A13:L13")
    extra = merges + '<hyperlinks/><conditionalFormatting sqref="A1"/><dataValidations/><drawing/>'
    base = xlsx_fixtures.workbook([("Alcance", sheet(visit_rows(), extra), "visible")])
    return rezip(base, extra=office_parts(), replace={"xl/workbook.xml": (
        "</sheets>", '</sheets><definedNames><definedName name="_xlnm.Print_Area">'
        "Alcance!$A$1:$P$13</definedName></definedNames><extLst/>")})


def quote_workbook():
    base = xlsx_fixtures.workbook([("Cotizacion", sheet(quote_rows(), merge("A1:I1", "B3:E3", "B4:E4",
                                                                           "B5:E5", "B6:E6", "B7:E7")), "visible")])
    return base


def drawing_inline(name="pic", extra=""):
    return ('<w:p><w:r><w:drawing xmlns:wp="' + WP + '" xmlns:a="' + A + '" xmlns:pic="' + PIC + '">'
            '<wp:inline><a:graphic><a:graphicData uri="' + PIC + '"><pic:' + name + '><pic:blipFill>'
            '<a:blip r:embed="rId2"/></pic:blipFill>' + extra + '</pic:' + name +
            '></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>')


def margin(tag, body):
    return ('<w:' + tag + ' xmlns:w="' + text_fixtures.W + '" xmlns:r="' + REL + '">' + body +
            '</w:' + tag + '>')


def field(instruction):
    return ('<w:p><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText>' + instruction +
            '</w:instrText></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p>')


def tdr_document(body_extra="", extra=None, header="", footer=None, links=()):
    """Terms of reference with a logo, a header, a numbered footer and a link."""
    para = text_fixtures.para
    link = ('<w:p><w:hyperlink r:id="rId5"><w:r><w:t>Ficha de referencia</w:t></w:r></w:hyperlink></w:p>')
    body = (drawing_inline() + para("Objeto: Cambio ficticio de cubierta") +
            para("Alcance: Desmontaje y montaje") + para("Retirar cubierta de prueba") +
            para("Entregables: Informe final") + link + body_extra +
            '<w:sectPr><w:headerReference w:type="default" r:id="rId3"/>'
            '<w:footerReference w:type="default" r:id="rId4"/></w:sectPr>')
    parts = {
        "word/_rels/document.xml.rels": rels(
            ("rId2", "image", "media/image1.png", False), ("rId3", "header", "header1.xml", False),
            ("rId4", "footer", "footer1.xml", False),
            ("rId5", "hyperlink", "https://example.invalid/ficha", True), *links),
        "word/media/image1.png": PNG,
        "word/header1.xml": margin("hdr", header),
        "word/footer1.xml": margin("ftr", footer if footer is not None else field("PAGE   \\* MERGEFORMAT")),
    }
    parts.update(extra or {})
    return rezip(text_fixtures.document(body), extra=parts)


def link_annotation(target=b"(https://example.invalid/ficha)", kind=b"/URI", key=b"/URI", more=b""):
    return (b"<< /Type /Annot /Subtype /Link /Rect [50 700 200 720] /Border [0 0 0] /F 4 /A << /Type /Action /S "
            + kind + b" " + key + b" " + target + b" >> " + more + b">>")


def tdr_pdf(annotation=None, root_extra=b"", extra_objects=(), image=True):
    """Text, a logo and an ordinary clickable link."""
    lines = [["Objeto: Cambio ficticio de cubierta", "Alcance: Desmontaje y montaje"]]
    annotation = link_annotation() if annotation is None else annotation
    return pdf_fixtures.document(lines, image=image, page_extra=b"/Annots [" + annotation + b"]",
                                 root_extra=root_extra, extra_objects=extra_objects)
