"""Local-only bounded parsing. No raw uploaded files are persisted."""
import sys,json,base64,io,zipfile
from pathlib import Path
def parse(name, data):
    suffix=Path(name).suffix.lower()
    if suffix=='.txt':
        try: value=data.decode('utf-8-sig')
        except UnicodeDecodeError:
            try: value=data.decode('gb18030')
            except UnicodeDecodeError: raise ValueError('文本编码无法识别，请另存为UTF-8 TXT或直接粘贴。')
    elif suffix=='.pdf':
        from pypdf import PdfReader
        reader=PdfReader(io.BytesIO(data))
        if reader.is_encrypted: raise ValueError('暂不支持加密PDF，请解密后重试或粘贴文本。')
        if len(reader.pages)>40: raise ValueError('简历最多支持40页，请缩减后重试。')
        parts=[p.extract_text() or '' for p in reader.pages]
        low=[str(i+1) for i,t in enumerate(parts) if len(t.strip())<12]
        if low: raise ValueError('PDF第'+','.join(low)+'页没有足够可提取文字，可能是扫描页。本版未实现OCR，请粘贴这些页面的文字后继续。')
        value='\n'.join(parts)
    elif suffix=='.docx':
        from docx import Document
        with zipfile.ZipFile(io.BytesIO(data)) as z:
            if sum(x.file_size for x in z.infolist())>20000000: raise ValueError('DOCX解压体积过大，请缩减文件。')
        doc=Document(io.BytesIO(data))
        # Traverse XML once to retain paragraphs and table text in document order.
        from docx.oxml.ns import qn
        value='\n'.join(''.join(t.text or '' for t in p.iter(qn('w:t'))) for p in doc.element.body.iter(qn('w:p')))
    else: raise ValueError('只支持PDF、DOCX、TXT，请转换格式或粘贴文本。')
    if not value.strip(): raise ValueError('未提取到文字，请检查文件或直接粘贴。')
    if len(value)>30000: raise ValueError('文本超过30000字符，请缩减后重试。')
    return value.strip()
if __name__=='__main__':
    try:
        req=json.load(sys.stdin); data=base64.b64decode(req['data'],validate=True)
        if len(data)>8000000: raise ValueError('文件最大8MB。')
        print(json.dumps({'text':parse(req['name'],data)},ensure_ascii=False))
    except Exception as e:
        print(json.dumps({'error':str(e) if isinstance(e,ValueError) else '文件解析失败，请确认格式正确且未损坏，或直接粘贴文字。'},ensure_ascii=False))
