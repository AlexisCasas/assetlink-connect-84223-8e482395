"""Strict DOCX/TXT synthetic reader. No Word engine, rendering, actions or network."""
import re
import unicodedata
from xlsx_reader import read_parts, xml, Reject, fail, REL, PKG, CT, MAX_FILE

DOCX="application/vnd.openxmlformats-officedocument.wordprocessingml.document"
TXT="text/plain"
W="http://schemas.openxmlformats.org/wordprocessingml/2006/main"
T=lambda name: "{"+W+"}"+name
PART=re.compile(r"(?:\[Content_Types\]\.xml|_rels/\.rels|docProps/(?:core|app)\.xml|word/(?:document|styles|settings|numbering|fontTable|webSettings)\.xml|word/_rels/document\.xml\.rels|word/theme/theme[1-9][0-9]*\.xml)\Z")
REL_TYPES={REL+"/"+k for k in ("officeDocument","styles","settings","numbering","fontTable","webSettings","theme","extended-properties")} | {PKG+"/metadata/core-properties"}
# No active fields, links, external data, drawing objects, tracked edits, hidden text or alternative content.
DENY={T(k) for k in ("hyperlink","fldSimple","fldChar","instrText","delInstrText","altChunk","object","pict","drawing","control","subDoc","customXml","sdt","ins","del","moveFrom","moveTo","vanish","webHidden","headerReference","footerReference","footnoteReference","endnoteReference","commentReference","dataBinding","mailMerge","attachedTemplate","updateFields","smartTag")}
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
        if r.tag!="{"+PKG+"}Relationship" or typ not in REL_TYPES or not rid or rid in ids or r.get("TargetMode","Internal")!="Internal": fail()
        if any(c in target for c in "\\%?#:") or ".." in target.split("/"): fail()
        path=target[1:] if target.startswith("/") else base+target
        if not PART.fullmatch(path) or path not in parts: fail()
        ids.add(rid);paths.append((typ,path))
    return paths

def paragraph(p):
    # Only literal runs, no field expansion, no synthetic page numbers.
    out=[]
    for c in p:
        if c.tag==T("pPr"): continue
        if c.tag not in {T("r"),T("bookmarkStart"),T("bookmarkEnd"),T("proofErr")}:
            fail("unsupported_format")
        if c.tag!=T("r"): continue
        for n in c:
            if n.tag==T("rPr"): continue
            if n.tag==T("t"):
                if len(n): fail()
                out.append(n.text or "")
            elif n.tag==T("tab"): out.append("\t")
            elif n.tag in (T("br"),T("cr")):
                if n.get(T("type"),"textWrapping")!="textWrapping": fail("unsupported_format")
                out.append("\n")
            else: fail("unsupported_format")
    s="".join(out)
    if not safe_text(s): fail()
    return s

def docx_blocks(data):
    parts=read_parts(data,PART)
    if not {"[Content_Types].xml","_rels/.rels","word/document.xml"}<=parts.keys(): fail("unsupported_format")
    roots={k:xml(v) for k,v in parts.items()}
    for name,root in roots.items():
        for el in root.iter():
            if el.tag in DENY or el.tag.startswith("{http://schemas.openxmlformats.org/markup-compatibility/") or any(k.startswith("{"+REL+"}") for k in el.attrib): fail()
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
                if row.tag in (T("tblPr"),T("tblGrid")): continue
                if row.tag!=T("tr"): fail("unsupported_format")
                rn+=1;cn=0
                for cell in row:
                    if cell.tag==T("trPr"): continue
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
