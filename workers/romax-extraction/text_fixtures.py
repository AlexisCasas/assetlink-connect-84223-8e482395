"""Generated DOCX and TXT fixtures only."""
import io
import zipfile
from xml.sax.saxutils import escape
from text_reader import W,REL,PKG,CT
def para(s):
    return "<w:p><w:r><w:t>"+escape(s)+"</w:t></w:r></w:p>"
def table(*rows):
    return "<w:tbl>"+ "".join("<w:tr>"+"".join("<w:tc>"+para(c)+"</w:tc>" for c in row)+"</w:tr>" for row in rows)+"</w:tbl>"
def document(body=None,mutate=None,compression=zipfile.ZIP_DEFLATED):
    if body is None:
        body=para("Objeto: Certificación ficticia")+para("Alcance: Inspección")+para("Verificar soportes")+para("Especificaciones técnicas: Norma ficticia")+para("Entregables: Informe")
    parts={
      "[Content_Types].xml":'<Types xmlns="'+CT+'"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
      "_rels/.rels":'<Relationships xmlns="'+PKG+'"><Relationship Id="rId1" Type="'+REL+'/officeDocument" Target="word/document.xml"/></Relationships>',
      "word/document.xml":'<w:document xmlns:w="'+W+'" xmlns:r="'+REL+'"><w:body>'+body+'</w:body></w:document>'
    }
    if mutate: mutate(parts)
    b=io.BytesIO()
    with zipfile.ZipFile(b,"w",compression=compression) as z:
        for name,content in parts.items():
            info=zipfile.ZipInfo(name,date_time=(2026,1,1,0,0,0))
            info.compress_type=compression;z.writestr(info,content)
    return b.getvalue()
