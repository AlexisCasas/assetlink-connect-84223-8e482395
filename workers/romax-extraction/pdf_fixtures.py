"""Synthetic PDF bytes only; classic xref, no customer files."""
import zlib
def stream(data, compressed=False, extra=b""):
    if compressed:
        data=zlib.compress(data)
        extra+=b" /Filter /FlateDecode"
    return b"<< /Length "+str(len(data)).encode()+extra+b" >>\nstream\n"+data+b"\nendstream"
def content(lines):
    def esc(s):
        return s.encode("cp1252").replace(b"\\",b"\\\\").replace(b"(",b"\\(").replace(b")",b"\\)")
    return b"BT /F1 12 Tf 50 750 Td 15 TL\n"+b"\nT*\n".join(b"("+esc(x)+b") Tj" for x in lines)+b"\nET"
def document(pages=None,root_extra=b"",page_extra=b"",extra_objects=(),compressed=False,raw_stream=None,image=False):
    if pages is None:
        pages=[["Objeto: Certificacion ficticia","Alcance: Inspeccion de elementos","Verificar uniones y soportes",
                "Especificaciones tecnicas: Norma ficticia A","Seguridad: Usar proteccion","Exclusiones: No incluye pintura"],
               ["Entregables: Informe firmado","Consultas: Confirmar acceso"]]
    objs=[b"<< /Type /Catalog /Pages 2 0 R "+root_extra+b" >>",b"",b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>"]
    ids=[]
    img_id=None
    if image:
        img_id=len(objs)+1
        objs.append(stream(b"\x80",extra=b" /Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceGray /BitsPerComponent 8"))
    for i,lines in enumerate(pages):
        num=len(objs)+1
        ids.append(num)
        resources=b"<< /Font << /F1 3 0 R >>"
        if image: resources+=b" /XObject << /Im1 "+str(img_id).encode()+b" 0 R >>"
        resources+=b" >>"
        objs.append(b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources "+resources+b" /Contents "+str(num+1).encode()+b" 0 R "+page_extra+b" >>")
        payload=raw_stream if raw_stream is not None else content(lines) if lines else b""
        if image: payload+=b"\nq 100 0 0 100 50 50 cm /Im1 Do Q"
        objs.append(stream(payload,compressed))
    objs[1]=b"<< /Type /Pages /Count "+str(len(ids)).encode()+b" /Kids ["+b" ".join(str(i).encode()+b" 0 R" for i in ids)+b"] >>"
    objs.extend(extra_objects)
    out=bytearray(b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"); offsets=[0]
    for i,obj in enumerate(objs,1):
        offsets.append(len(out))
        out.extend(str(i).encode()+b" 0 obj\n"+obj+b"\nendobj\n")
    start=len(out)
    out.extend(b"xref\n0 "+str(len(offsets)).encode()+b"\n0000000000 65535 f \n")
    for off in offsets[1:]: out.extend(("%010d 00000 n \n"%off).encode())
    out.extend(b"trailer\n<< /Size "+str(len(offsets)).encode()+b" /Root 1 0 R >>\nstartxref\n"+str(start).encode()+b"\n%%EOF\n")
    return bytes(out)
