import json, html
from pathlib import Path
from reportlab.pdfgen import canvas
from reportlab.lib.colors import HexColor
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import Paragraph
from reportlab.lib.styles import ParagraphStyle
import fitz

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / 'public' / 'marketing-lab' / 'pdf'
QA = ROOT.parent / 'work' / 'pdf-qa'
OUT.mkdir(parents=True, exist_ok=True)
QA.mkdir(parents=True, exist_ok=True)
modules = json.loads((ROOT / 'public/marketing-lab/modules.json').read_text(encoding='utf-8'))
pdfmetrics.registerFont(TTFont('Alpha', r'C:\Windows\Fonts\arial.ttf'))
pdfmetrics.registerFont(TTFont('AlphaBold', r'C:\Windows\Fonts\arialbd.ttf'))
W,H=595.276,841.89
INK='#19211F'; CREAM='#F4F2EA'; LIME='#CEFA69'; MOSS='#6C7E55'; GRAY='#59635D'; LINE='#CCD1C7'

def rect(x,y,w,h,col):
    c.setFillColor(HexColor(col)); c.rect(x,H-y-h,w,h,fill=1,stroke=0)
def line(x,y,w,col=LINE):
    c.setStrokeColor(HexColor(col)); c.setLineWidth(.6); c.line(x,H-y,x+w,H-y)
def text(x,y,s,size=10,col=INK,bold=False):
    c.setFillColor(HexColor(col)); c.setFont('AlphaBold' if bold else 'Alpha',size); c.drawString(x,H-y-size,s)
def para(x,y,s,w=511,size=10.5,col=INK,bold=False,leading=None):
    p=Paragraph(html.escape(s).replace('\n','<br/>'),ParagraphStyle('p',fontName='AlphaBold' if bold else 'Alpha',fontSize=size,leading=leading or size*1.45,textColor=HexColor(col)))
    _,h=p.wrap(w,1000)
    assert y+h<777, (module['id'],page,y,h,s[:40])
    p.drawOn(c,x,H-y-h); return y+h
def base(n,section,dark=False):
    global page
    page=n; bg=INK if dark else CREAM; fg=CREAM if dark else INK
    rect(0,0,W,H,bg); rect(42,36,11,11,LIME if dark else INK)
    text(62,34,'ALPHA / DIGITAL AGENCY',9,fg,True)
    text(400,36,'MARKETING WORKBOOK',7,fg,True)
    line(42,69,511,MOSS if dark else LINE)
    line(42,790,511,MOSS if dark else LINE)
    text(42,805,'RETHINKING MARKETING IN THE AI ERA',7,fg)
    text(470,804,f'{index:02} / {n:02}',8,fg,True)
    text(42,94,section.upper(),8,LIME if dark else GRAY,True)

for index,module in enumerate(modules,1):
    path=OUT / (module['id']+'.pdf')
    c=canvas.Canvas(str(path),pagesize=(W,H))
    c.setTitle(module['name']+' | Rethinking Marketing in the AI Era')
    c.setAuthor('Alpha Digital Agency')
    base(1,'Fondasi dan data',True)
    y=para(40,137,module['name'],490,38,CREAM,True,42)+20
    y=para(42,y,module['intro'],490,13,CREAM)+30
    text(42,y,'KAPAN DIGUNAKAN',8,LIME,True); y+=24
    y=para(42,y,module['when'],490,11,CREAM)+28
    text(42,y,'DATA YANG PERLU DISIAPKAN',8,LIME,True); y+=24
    y=para(42,y,module['data'],490,11,CREAM)+28
    text(42,y,'HASIL BELAJAR',8,LIME,True); y+=24
    y=para(42,y,'Kumpulkan data, pahami fondasi, ambil satu keputusan, lalu buat materi atau eksperimen yang bisa digunakan pada bisnis Anda.',490,11,CREAM)+26
    para(42,y,'Tandai setiap klaim: BUKTI (sumber dan tanggal), INTERPRETASI (kesimpulan sementara), atau ASUMSI (belum diuji). Jawaban AI bukan bukti tentang pelanggan.',490,10,LIME)
    c.showPage()

    base(2,'Kerangka dan contoh')
    text(42,130,'Cara membaca kerangka',25,INK,True)
    y=181
    for label,desc in module['fields']:
        text(42,y,label,10,INK,True)
        y=para(215,y,desc,338,9.5)+10
        line(42,y,511); y+=11
    y+=10
    text(42,y,'CONTOH LATIHAN',8,MOSS,True); y+=23
    y=para(42,y,module['example'],511,10)+18
    para(42,y,'Contoh di atas adalah ilustrasi pembelajaran, bukan hasil riset atau kinerja bisnis tertentu. Gunakan data usaha sendiri saat mengerjakan.',511,9,GRAY)
    c.showPage()

    base(3,'Lembar kerja bisnis Anda')
    text(42,130,'Dari data ke keputusan',25,INK,True)
    text(42,178,'Bisnis / nama peserta: __________________________________________',10)
    text(42,202,'Tujuan dan periode analisis: ____________________________________',10)
    y=240
    gap=43 if len(module['fields'])>6 else 59
    for label,_ in module['fields']:
        text(42,y,label,10,INK,True)
        text(337,y,'Bukti / Interpretasi / Asumsi',8,GRAY)
        line(42,y+32,511); y+=gap
    y+=12
    text(42,y,'Sumber data dan tanggal: ______________________________________',9); y+=31
    text(42,y,'Keputusan prioritas: __________________________________________',9); y+=31
    text(42,y,'Yang akan dibuat atau diuji: ____________________________________',9); y+=31
    text(42,y,'Ukuran hasil dan tanggal evaluasi: ______________________________',9)
    assert y<760
    c.showPage()

    base(4,'Praktik dengan AI')
    text(42,130,'Analisis lalu buat sesuatu',25,INK,True)
    y=178
    for n,step in enumerate(module['steps'],1):
        text(42,y,f'{n:02}',10,MOSS,True)
        y=para(72,y,step,481,9.5)+10
    y+=8
    text(42,y,'PROMPT SIAP DIADAPTASI',8,MOSS,True); y+=23
    prompt='Bertindak sebagai fasilitator marketing. Analisis bisnis saya menggunakan '+module['name']+'. Konteks bisnis: [isi]. Tujuan: [isi]. Data, periode, dan sumber: [isi]. Jawaban lembar kerja: [isi]. Pisahkan bukti, interpretasi, dan asumsi. Jangan mengarang angka, sumber, atau pengalaman pelanggan. Jika data kritis kurang, ajukan maksimal tiga pertanyaan sebelum menyimpulkan. '
    y=para(42,y,prompt,511,9.5)+10
    y=para(42,y,module['output'],511,9.5)+17
    text(42,y,'PERIKSA SEBELUM DIGUNAKAN',8,MOSS,True); y+=22
    y=para(42,y,module['mistake'],511,9.5)+10
    y=para(42,y,module['metric'],511,9.5)+16
    text(42,y,'REFERENSI DAN PENGGUNAAN',8,MOSS,True); y+=22
    for label,url in module['source']:
        text(42,y,label,8,GRAY)
        c.linkURL(url,(42,H-y-13,553,H-y+1),relative=0,thickness=0)
        y+=18
    para(42,y,'Referensi ditinjau 30 November 2026. Klik judul referensi untuk membuka sumber. Lembar latihan disusun ulang oleh Alpha Digital Agency; bukan template resmi pemilik framework. Hilangkan identitas pelanggan sebelum membagikan data ke AI.',511,8,GRAY)
    c.save()
    doc=fitz.open(path)
    assert len(doc)==4
    for n,p in enumerate(doc):
        assert p.get_text().strip()
        p.get_pixmap(matrix=fitz.Matrix(1,1)).save(QA/f'{module["id"]}-{n+1}.png')
    print(path.name, len(doc),'pages',path.stat().st_size,'bytes')

from PIL import Image, ImageOps, ImageDraw
for p in range(1,5):
    sheet=Image.new('RGB',(1260,1800),'#DBDED6')
    for i,m in enumerate(modules):
        im=Image.open(QA/f'{m["id"]}-{p}.png').convert('RGB'); im.thumbnail((400,566))
        sheet.paste(im,((i%3)*420+10,(i//3)*600+10))
    sheet.save(QA/f'review-page-{p}.png')
