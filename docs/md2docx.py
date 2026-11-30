import re
from docx import Document
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH

SRC = r"D:\clinic\docs\SYSTEM_DOCUMENTATION.md"
OUT = r"D:\clinic\docs\SYSTEM_DOCUMENTATION.docx"

doc = Document()

# Base style
style = doc.styles['Normal']
style.font.name = 'Calibri'
style.font.size = Pt(10.5)
for lvl, sz in [(1, 20), (2, 15), (3, 12.5), (4, 11)]:
    hs = doc.styles[f'Heading {lvl}']
    hs.font.size = Pt(sz)
    hs.font.color.rgb = RGBColor(0x1E, 0x3A, 0x5F)

lines = open(SRC, encoding='utf-8').read().splitlines()
i = 0
in_code = False
code_buf = []

def flush_code():
    global code_buf
    if not code_buf:
        return
    p = doc.add_paragraph()
    p.paragraph_format.left_indent = Inches(0.3)
    run = p.add_run('\n'.join(code_buf))
    run.font.name = 'Consolas'
    run.font.size = Pt(9)
    code_buf = []

def add_table(rows):
    # rows: list of list-of-cells; first row is header. Pad short rows.
    ncols = max(len(r) for r in rows)
    rows = [r + [''] * (ncols - len(r)) for r in rows]
    t = doc.add_table(rows=len(rows), cols=ncols)
    t.style = 'Table Grid'
    for r, row in enumerate(rows):
        for c, val in enumerate(row):
            cell = t.rows[r].cells[c]
            cell.text = val.strip().replace('**', '')
            for p in cell.paragraphs:
                for run in p.runs:
                    run.font.size = Pt(9)
                    if r == 0:
                        run.bold = True
    doc.add_paragraph()

while i < len(lines):
    line = lines[i]

    if line.strip().startswith('```'):
        if in_code:
            flush_code()
            in_code = False
        else:
            in_code = True
            code_buf = []
        i += 1
        continue
    if in_code:
        code_buf.append(line)
        i += 1
        continue

    s = line.strip()

    # table block
    if s.startswith('|') and s.endswith('|'):
        rows = []
        while i < len(lines) and lines[i].strip().startswith('|'):
            cells = [c for c in lines[i].strip().strip('|').split('|')]
            # skip separator row like |---|---|
            if not all(re.fullmatch(r':?-{2,}:?', c.strip()) for c in cells):
                rows.append(cells)
            i += 1
        if rows:
            add_table(rows)
        continue

    if s.startswith('#'):
        m = re.match(r'(#{1,4})\s+(.*)', s)
        lvl = len(m.group(1))
        text = m.group(2).replace('**', '')
        doc.add_heading(text, level=min(lvl, 4))
    elif s == '---':
        pass
    elif s.startswith('- ') or s.startswith('* '):
        p = doc.add_paragraph(style='List Bullet')
        p.add_run(re.sub(r'\*\*(.+?)\*\*', r'\1', s[2:]))
    elif re.match(r'^\d+\.\s', s):
        p = doc.add_paragraph(style='List Number')
        p.add_run(re.sub(r'\*\*(.+?)\*\*', r'\1', re.sub(r'^\d+\.\s', '', s)))
    elif s.startswith('> '):
        p = doc.add_paragraph()
        p.paragraph_format.left_indent = Inches(0.3)
        run = p.add_run(s[2:])
        run.italic = True
        run.font.color.rgb = RGBColor(0x55, 0x55, 0x55)
    elif s == '':
        pass
    else:
        # paragraph — bold inline markers become bold runs
        p = doc.add_paragraph()
        parts = re.split(r'(\*\*.+?\*\*)', s)
        for part in parts:
            if part.startswith('**') and part.endswith('**'):
                r = p.add_run(part[2:-2])
                r.bold = True
            else:
                p.add_run(part)
    i += 1

doc.save(OUT)
print('saved', OUT)
