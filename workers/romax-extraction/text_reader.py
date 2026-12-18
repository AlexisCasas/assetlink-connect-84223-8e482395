"""Strict DOCX/TXT synthetic reader. No Word engine, rendering, actions or network."""
import posixpath
import re
import unicodedata
from xlsx_reader import read_parts, xml, Reject, fail, REL, PKG, CT, MAX_FILE, IMAGE_MAGIC, LINK, DRAWING_DENY, external_link

DOCX="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
TXT="text/plain"
W="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
T=lambda name: "{"+W+"}"+name
PART=re.compile(r"(?:\[Content_Types\]\.xml|_rels/\.rels|docProps/(?:core|app|custom)\.xml|docProps/thumbnail\.(?:jpeg|jpg|png)|word/(?:document|styles|stylesWithEffects|settings|numbering|fontTable|webSettings|footnotes|endnotes)\.xml|word/(?:header|footer)[1-9][0-9]*\.xml|word/_rels/(?:document|header[1-9][0-9]*|footer[1-9][0-9]*)\.xml\.rels|word/theme/theme[1-9][0-9]*\.xml|word/media/image[1-9][0-9]*\.(?:png|jpeg|jpg|gif)|customXml/(?:item|itemProps)[1-9][0-9]*\.xml|customXml/_rels/item[1-9][0-9]*\.xml\.rels)\Z")
REL_TYPES={REL+"/"+k for k in ("officeDocument","styles","settings","numbering","fontTable","webSettings","theme","extended-properties","custom-properties","header","footer","footnotes","endnotes","image","hyperlink","customXml","customXmlProps")} | {PKG+"/metadata/core-properties",PKG+"/metadata/thumbnail","http://schemas.microsoft.com/office/2007/relationships/stylesWithEffects"}
MARGIN=re.compile(r"word/(?:header|footer)[1-9][0-9]*\.xml\Z")
PAGE_FIELD=re.compile(r"\s*(?:PAGE|NUMPAGES|SECTIONPAGES)(?:\s+\\\*\s+[A-Za-z]+)*\s*\Z")
PICTURE="http://schemas.openxmlformats.org/drawingml/2006/picture"
BLIP="{http://schemas.openxmlformats.org/drawingml/2006/main}blip"
# No active fields, links, external data, drawing objects, tracked edits, hidden text or alternative content.
DENY={T(k) for k in ("delInstrText","altChunk","object","pict","control","subDoc","customXml","ins","del","moveFrom","moveTo","vanish","webHidden","footnoteReference","endnoteReference","commentReference","dataBinding","mailMerge","attachedTemplate","updateFields","smartTag")}
def norm(s):
    return " ".join("".join(c for c in unicodedata.normalize("NFKD",s.lower()) if not unicodedata.combining(c)).split())
CATEGORIES=[
 ("exclusion",r"exclusiones?|no incluye|fuera de alcance|no se considera"),
 ("risk",r"riesgos?|seguridad(?: y salud)?|seguridad industrial|prevencion"),
 ("missing_information",r"consultas?|informacion faltante|pendientes|aclaraciones"),
 ("deliverable",r"entregables?|productos a entregar|documentacion a entregar"),
 ("requested_service",r"objeto(?: del servicio)?|servicio solicitado|objetivo(?: del servicio)?"),
 ("scope",r"alcance(?: del servicio| de los trabajos)?|trabajos incluidos|actividades"),
 ("technical_requirement",r"requisitos(?: tecnicos)?|especificaciones(?: tecnicas)?|consideraciones(?: tecnicas)?|condiciones(?: tecnicas)?|normativa"),
]
def classify_heading(line):
    # Explicit headings only; no semantic guesses or invented quantities.
    normalized=norm(line)
    normalized=re.sub(r"^\d+(?:\.\d+)*[.)]?\s+","",normalized)
    for kind,pattern in CATEGORIES:
        m=re.match(r"^(?:"+pattern+r")(?=\s*:|$)",normalized)
        if m:
            return kind
    return None
def unknown_heading(line):
    # Conservative boundary: unknown short label or uppercase heading, never inherit
    # the last section across a likely new section.
    prefix=line.split(":",1)[0].strip()
    return (":" in line and 1<=len(prefix)<=80 and bool(re.search(r"[A-Za-zÀ-ÿ]",prefix))) or (
        len(line)<=100 and any(c.isalpha() for c in line) and line.isupper())

def looks_table(line):
    # Spacing, pipe or tab separators; multiple numeric columns are ambiguous.
    return bool(re.search(r"\t|\|[^\n]*\|| {3,}|\b\d+(?:[.,]\d+)?\s+(?:und|glb|m2|m3|kg|m)\s+\d",line,re.I))


def result(status,reason,evidence=None,candidates=None):
    return {"status":status,"reason":reason,"evidence":evidence or [],"candidates":candidates or []}

def safe_text(s):
    return not any((unicodedata.category(c) in ("Cc","Cf","Cs") and c not in "\t\r\n") or c=="\ufffd" for c in s)

def txt_blocks(data):
    if not isinstance(data,bytes) or len(data)>MAX_FILE: fail("limit")
    if data.startswith((b"PK",b"%PDF-",b"\xd0\xcf\x11\xe0",b"\xff\xfe\x00\x00",b"\x00\x00\xfe\xff")): fail("unsupported_format")
    try:
        text=data.decode("utf-16" if data.startswith((b"\xff\xfe",b"\xfe\xff")) else "utf-8-sig",errors="strict")
    except UnicodeError:
        fail("unsupported_format")
    if not safe_text(text): fail("unsafe_structure")
    for i,line in enumerate(re.split(r"\r\n|\r|\n",text),1):
        if i>999999: fail("limit")
        if line.strip(): yield {"line":i},line,False

def relationships(parts,roots,name,base):
    node=roots[name]
    if node.tag!="{"+PKG+"}Relationships": fail()
    ids=set(); paths=[]
    for r in node:
        typ=r.get("Type");rid=r.get("Id");target=r.get("Target","")
        if r.tag!="{"+PKG+"}Relationship" or typ not in REL_TYPES or not rid or rid in ids: fail()
        if external_link(r):
            ids.add(rid); continue
        if r.get("TargetMode","Internal")!="Internal": fail()
        if any(c in target for c in "\\%?#:"): fail()
        path=target[1:] if target.startswith("/") else base+target
        if ".." in path.split("/"): path=posixpath.normpath(path)
        if not PART.fullmatch(path) or path not in parts: fail()
        ids.add(rid);paths.append((typ,path))
    return paths

def references(roots,name):
    """Every r: reference in a part must point to the right kind of relationship."""
    folder,leaf=name.rsplit("/",1)
    node=roots.get(folder+"/_rels/"+leaf+".rels")
    rels={} if node is None else {r.get("Id"):(r.get("Type"),r.get("TargetMode","Internal")) for r in node}
    allowed={T("headerReference"):REL+"/header",T("footerReference"):REL+"/footer",T("hyperlink"):REL+"/hyperlink",BLIP:REL+"/image"}
    for el in roots[name].iter():
        for key,value in el.attrib.items():
            if not key.startswith("{"+REL+"}"): continue
            expected=allowed.get(el.tag)
            wanted=("{"+REL+"}embed") if el.tag==BLIP else ("{"+REL+"}id")
            if expected is None or key!=wanted or rels.get(value,("",""))[0]!=expected: fail()

def picture_only(drawing):
    for el in drawing.iter():
        local=el.tag.rsplit("}",1)[-1]
        if local in DRAWING_DENY or (local=="graphicData" and el.get("uri")!=PICTURE): fail()

def margin_fields(root):
    """Headers and footers may number pages. No other field is accepted anywhere."""
    for el in root.iter():
        if el.tag==T("instrText") and not PAGE_FIELD.match(el.text or ""): fail()
        if el.tag==T("fldSimple") and not PAGE_FIELD.match(el.get(T("instr"),"")): fail()

def run_text(run,out):
    for n in run:
        if n.tag in (T("rPr"),T("lastRenderedPageBreak"),T("softHyphen")): continue
        if n.tag==T("t"):
            if len(n): fail()
            out.append(n.text or "")
        elif n.tag==T("tab"): out.append("\t")
        elif n.tag==T("noBreakHyphen"): out.append("-")
        elif n.tag==T("drawing"): picture_only(n)
        elif n.tag in (T("br"),T("cr")):
            if n.get(T("type"),"textWrapping") not in ("textWrapping","page"): fail("unsupported_format")
            out.append("\n")
        else: fail("unsupported_format")

def paragraph(p):
    # Only literal runs, no field expansion, no synthetic page numbers.
    out=[]
    for c in p:
        if c.tag in (T("pPr"),T("bookmarkStart"),T("bookmarkEnd"),T("proofErr")): continue
        if c.tag==T("r"): run_text(c,out)
        elif c.tag==T("hyperlink"):
            # Keep the visible words only. The target is never read into evidence.
            for r in c:
                if r.tag==T("r"): run_text(r,out)
                elif r.tag!=T("proofErr"): fail("unsupported_format")
        else: fail("unsupported_format")
    s="".join(out)
    if not safe_text(s): fail()
    return s

def docx_blocks(data):
    parts=read_parts(data,PART)
    if not {"[Content_Types].xml","_rels/.rels","word/document.xml"}<=parts.keys(): fail("unsupported_format")
    roots={}
    for name,payload in parts.items():
        ext=name.rsplit(".",1)[-1]
        if ext in IMAGE_MAGIC:
            if not payload.startswith(IMAGE_MAGIC[ext]): fail()
        else: roots[name]=xml(payload)
    for name,root in roots.items():
        margin=bool(MARGIN.match(name))
        for el in root.iter():
            if el.tag in DENY or el.tag.startswith("{http://schemas.openxmlformats.org/markup-compatibility/"): fail()
            # Fields and content controls only in page margins, which are not extracted.
            if not margin and el.tag in (T("fldSimple"),T("fldChar"),T("instrText"),T("sdt")): fail()
            if el.tag==T("drawing"): picture_only(el)
        if margin: margin_fields(root)
        if name.startswith("word/") and not name.endswith(".rels"): references(roots,name)
        elif name.endswith(".rels") and name not in ("_rels/.rels","word/_rels/document.xml.rels") and name.startswith("word/"):
            relationships(parts,roots,name,"word/")
    ct=roots["[Content_Types].xml"]
    if ct.tag!="{"+CT+"}Types": fail()
    overrides={}
    for el in ct:
        mime=el.get("ContentType","")
        if el.tag not in {"{"+CT+"}Override","{"+CT+"}Default"} or any(x in mime.lower() for x in ("macroenabled","vba","activex","oleobject")): fail()
        if el.tag=="{"+CT+"}Override":
            path=el.get("PartName","").lstrip("/")
            if path not in parts or path in overrides: fail()
            overrides[path]=mime
    if overrides.get("word/document.xml")!="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml": fail("unsupported_format")
    rootrels=relationships(parts,roots,"_rels/.rels","")
    if [p for t,p in rootrels if t==REL+"/officeDocument"]!=["word/document.xml"]: fail()
    if "word/_rels/document.xml.rels" in parts:
        relationships(parts,roots,"word/_rels/document.xml.rels","word/")
    doc=roots["word/document.xml"]
    if doc.tag!=T("document"): fail()
    body=doc.find(T("body"))
    if body is None or len(doc)!=1: fail("unsupported_format")
    # Text in headers, footers and notes is not extracted: report partial coverage.
    unread=any((t.text or "").strip() for name,root in roots.items() if MARGIN.match(name) or name in ("word/footnotes.xml","word/endnotes.xml") for t in root.iter(T("t")))
    if unread: yield None,"",False
    pn=0;tn=0
    for el in body:
        if el.tag==T("sectPr"): continue
        if el.tag==T("p"):
            pn+=1
            if pn>999999: fail("limit")
            s=paragraph(el)
            if s.strip(): yield {"paragraph":pn},s,False
        elif el.tag==T("tbl"):
            tn+=1
            if tn>999999: fail("limit")
            rn=0
            for row in el:
                if row.tag in (T("tblPr"),T("tblGrid"),T("bookmarkStart"),T("bookmarkEnd")): continue
                if row.tag!=T("tr"): fail("unsupported_format")
                rn+=1;cn=0
                for cell in row:
                    if cell.tag in (T("trPr"),T("tblPrEx")): continue
                    if cell.tag!=T("tc"): fail("unsupported_format")
                    cn+=1
                    if rn>999999 or cn>999999: fail("limit")
                    cp=0
                    for para in cell:
                        if para.tag==T("tcPr"): continue
                        if para.tag!=T("p"): fail("unsupported_format")
                        cp+=1
                        if cp>999999: fail("limit")
                        s=paragraph(para)
                        if s.strip(): yield {"table":tn,"row":rn,"cell":cn,"paragraph":cp},s,True
        else: fail("unsupported_format")

def extract(data,mime):
    try:
        if mime not in (DOCX,TXT): fail("unsupported_format")
        blocks=docx_blocks(data) if mime==DOCX else txt_blocks(data)
        evidence=[];candidates=[];total=0;partial=False;reason="unsupported_format";category=None
        for location,text,table in blocks:
            if location is None:
                partial=True
                continue
            if len(evidence)>=1000 or len(text)>4000 or total+len(text)>200000:
                partial=True;reason="limit";category=None
                continue
            total+=len(text)
            evidence.append({"location":location,"excerpt":text})
            ordinal=len(evidence)
            if table or looks_table(text):
                partial=True;category=None;continue
            heading=classify_heading(text)
            if heading: category=heading
            elif unknown_heading(text):
                partial=True;category=None;continue
            if category is None:
                partial=True;continue
            if heading and (":" not in text or not text.split(":",1)[1].strip()): continue
            if len(text)>2000 or len(candidates)>=500:
                partial=True;reason="limit";continue
            candidates.append({"kind":category,"evidence_ordinal":ordinal,"proposal":{"description":text,"flags":[]}})
        if not evidence: return result("unsupported","limit" if reason=="limit" else "no_text")
        if not candidates: partial=True
        return result("partial" if partial else "succeeded",reason if partial else None,evidence,candidates)
    except Reject as e: return result("unsupported",e.reason)
    except (ValueError,TypeError,KeyError,OverflowError,RecursionError): return result("unsupported","unsafe_structure")
