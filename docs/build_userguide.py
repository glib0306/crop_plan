# -*- coding: utf-8 -*-
"""Builds the CLIS user guide PDF. Usage: python build_guide.py <output.pdf>"""
import sys, datetime
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import mm
from reportlab.lib import colors
from reportlab.lib.styles import ParagraphStyle
from reportlab.lib.enums import TA_LEFT, TA_CENTER
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import (BaseDocTemplate, PageTemplate, Frame, Paragraph, Spacer, PageBreak, Table,
                                TableStyle, KeepTogether, NextPageTemplate, Flowable, CondPageBreak)
from reportlab.platypus.tableofcontents import TableOfContents

FONTS = 'C:/Windows/Fonts/'
pdfmetrics.registerFont(TTFont('Body', FONTS + 'segoeui.ttf'))
pdfmetrics.registerFont(TTFont('Body-Bold', FONTS + 'segoeuib.ttf'))
pdfmetrics.registerFont(TTFont('Body-Italic', FONTS + 'segoeuii.ttf'))
pdfmetrics.registerFont(TTFont('Body-BoldItalic', FONTS + 'segoeuiz.ttf'))
pdfmetrics.registerFont(TTFont('Light', FONTS + 'segoeuil.ttf'))
pdfmetrics.registerFont(TTFont('Mono', FONTS + 'consola.ttf'))
from reportlab.pdfbase.pdfmetrics import registerFontFamily
registerFontFamily('Body', normal='Body', bold='Body-Bold', italic='Body-Italic', boldItalic='Body-BoldItalic')

GREEN = colors.HexColor('#2E6B3A')
GREEN_D = colors.HexColor('#1F4A28')
GREEN_L = colors.HexColor('#E8F1EA')
INK = colors.HexColor('#222222')
GREY = colors.HexColor('#666666')
RULE = colors.HexColor('#C9D3CB')
BLUE_L = colors.HexColor('#EAF1F8'); BLUE = colors.HexColor('#2F5F8A')
AMBER_L = colors.HexColor('#FDF4E3'); AMBER = colors.HexColor('#B7791F')
RED_L = colors.HexColor('#FBEAEA'); RED = colors.HexColor('#A33A3A')

VERSION = '1.0'
CHAP_PAGES = {}
PREV_PAGES = {}
DATE = 'December 2026'

ss = {}
ss['body'] = ParagraphStyle('body', fontName='Body', fontSize=9.6, leading=14, textColor=INK, spaceAfter=6)
ss['small'] = ParagraphStyle('small', parent=ss['body'], fontSize=8.4, leading=11.5, spaceAfter=0)
ss['cell'] = ParagraphStyle('cell', parent=ss['body'], fontSize=8.6, leading=11.6, spaceAfter=0)
ss['cellb'] = ParagraphStyle('cellb', parent=ss['cell'], fontName='Body-Bold', textColor=colors.white)
ss['h1'] = ParagraphStyle('h1', fontName='Light', fontSize=24, leading=29, textColor=GREEN_D, spaceAfter=4)
ss['h1num'] = ParagraphStyle('h1num', fontName='Body-Bold', fontSize=10, leading=13, textColor=GREEN, spaceAfter=2)
ss['h2'] = ParagraphStyle('h2', fontName='Body-Bold', fontSize=13, leading=17, textColor=GREEN_D, spaceBefore=12, spaceAfter=5)
ss['h3'] = ParagraphStyle('h3', fontName='Body-Bold', fontSize=10.4, leading=14, textColor=INK, spaceBefore=8, spaceAfter=3)
ss['lead'] = ParagraphStyle('lead', parent=ss['body'], fontSize=10.6, leading=15.5, textColor=GREY, spaceAfter=10)
ss['bullet'] = ParagraphStyle('bullet', parent=ss['body'], leftIndent=14, bulletIndent=3, spaceAfter=3)
ss['step'] = ParagraphStyle('step', parent=ss['body'], leftIndent=18, bulletIndent=0, spaceAfter=3)
ss['code'] = ParagraphStyle('code', fontName='Mono', fontSize=8.4, leading=11.5, textColor=INK, backColor=colors.HexColor('#F4F5F4'),
                            borderPadding=(5, 6, 5, 6), leftIndent=6, rightIndent=6, spaceBefore=4, spaceAfter=10)
ss['toc1'] = ParagraphStyle('toc1', fontName='Body-Bold', fontSize=10, leading=15, leftIndent=0, textColor=INK)
ss['toc2'] = ParagraphStyle('toc2', fontName='Body', fontSize=9, leading=12.5, leftIndent=18, textColor=GREY)

# ---------------------------------------------------------------- helpers
story = []
_chapter = [0]
_section = [0]


class Bookmark(Flowable):
    """Zero-size flowable that registers an outline entry and a TOC entry."""
    def __init__(self, title, level, key):
        Flowable.__init__(self)
        self.title, self.level, self.key = title, level, key
    def wrap(self, *a):
        return (0, 0)
    def draw(self):
        c = self.canv
        c.bookmarkPage(self.key)
        c.addOutlineEntry(self.title, self.key, level=self.level, closed=self.level == 0)
        c._doctemplate.notify('TOCEntry', (self.level, self.title, c.getPageNumber(), self.key))


def chapter(title, lead=None, appendix=None):
    _chapter[0] += 1
    _section[0] = 0
    story.append(PageBreak())
    label = appendix if appendix else str(_chapter[0])
    full = ('Appendix %s  ' % label if appendix else '%s  ' % label) + title
    key = 'ch%d' % _chapter[0]
    story.append(Bookmark(full, 0, key))
    story.append(Paragraph(('APPENDIX %s' % label) if appendix else ('CHAPTER %s' % label), ss['h1num']))
    story.append(Paragraph(title, ss['h1']))
    story.append(HRule(GREEN, 1.4, 2, 10))
    if lead:
        story.append(Paragraph(lead, ss['lead']))
    chapter.current = (label, title)


def section(title):
    _section[0] += 1
    label = '%s.%d' % (chapter.current[0], _section[0])
    key = 'sec%d_%d' % (_chapter[0], _section[0])
    story.append(CondPageBreak(30 * mm))
    story.append(Bookmark('%s  %s' % (label, title), 1, key))
    story.append(Paragraph('%s&nbsp;&nbsp;%s' % (label, title), ss['h2']))


def sub(title):
    story.append(Paragraph(title, ss['h3']))


def p(text):
    story.append(Paragraph(text, ss['body']))


def bullets(items):
    for it in items:
        story.append(Paragraph(it, ss['bullet'], bulletText='\u2022'))
    story.append(Spacer(1, 4))


def steps(items):
    for i, it in enumerate(items, 1):
        story.append(Paragraph(it, ss['step'], bulletText='%d.' % i))
    story.append(Spacer(1, 4))


def code(text):
    story.append(Paragraph(text.replace('&', '&amp;').replace('<', '&lt;').replace('\n', '<br/>').replace(' ', '&nbsp;'), ss['code']))


def table(header, rows, widths=None, zebra=True):
    W = 170 * mm
    if widths is None:
        widths = [W / len(header)] * len(header)
    else:
        tot = float(sum(widths)); widths = [W * w / tot for w in widths]
    data = [[Paragraph(h, ss['cellb']) for h in header]]
    for r in rows:
        data.append([Paragraph(c, ss['cell']) for c in r])
    t = Table(data, colWidths=widths, repeatRows=1)
    st = [('BACKGROUND', (0, 0), (-1, 0), GREEN), ('VALIGN', (0, 0), (-1, -1), 'TOP'),
          ('LINEBELOW', (0, 0), (-1, -1), 0.4, RULE), ('TOPPADDING', (0, 0), (-1, -1), 4),
          ('BOTTOMPADDING', (0, 0), (-1, -1), 4), ('LEFTPADDING', (0, 0), (-1, -1), 5), ('RIGHTPADDING', (0, 0), (-1, -1), 5)]
    if zebra:
        for i in range(2, len(data), 2):
            st.append(('BACKGROUND', (0, i), (-1, i), colors.HexColor('#F6F8F6')))
    t.setStyle(TableStyle(st))
    story.append(t)
    story.append(Spacer(1, 9))


def callout(kind, text):
    fg, bg, label = {'note': (BLUE, BLUE_L, 'NOTE'), 'tip': (GREEN, GREEN_L, 'TIP'),
                     'caution': (AMBER, AMBER_L, 'CAUTION'), 'important': (RED, RED_L, 'IMPORTANT')}[kind]
    lab = ParagraphStyle('lab', fontName='Body-Bold', fontSize=7.6, leading=10, textColor=fg)
    t = Table([[Paragraph(label, lab)], [Paragraph(text, ParagraphStyle('ct', parent=ss['body'], spaceAfter=0, fontSize=9.2, leading=13))]],
              colWidths=[170 * mm])
    t.setStyle(TableStyle([('BACKGROUND', (0, 0), (-1, -1), bg), ('LINEBEFORE', (0, 0), (0, -1), 3, fg),
                           ('LEFTPADDING', (0, 0), (-1, -1), 9), ('RIGHTPADDING', (0, 0), (-1, -1), 9),
                           ('TOPPADDING', (0, 0), (-1, 0), 6), ('BOTTOMPADDING', (0, -1), (-1, -1), 7),
                           ('TOPPADDING', (0, 1), (-1, 1), 1), ('BOTTOMPADDING', (0, 0), (-1, 0), 0)]))
    story.append(Spacer(1, 2)); story.append(t); story.append(Spacer(1, 9))


def path(*parts):
    """Menu path such as Farms & fields > Fields."""
    return '<font name="Body-Bold" color="#1F4A28">%s</font>' % ' \u203a '.join(parts)


def ui(label):
    return '<b>%s</b>' % label


class HRule(Flowable):
    def __init__(self, color, width, before=0, after=0, length=170 * mm):
        Flowable.__init__(self)
        self.color, self.w, self.before, self.after, self.length = color, width, before, after, length
    def wrap(self, aw, ah):
        return (self.length, self.before + self.after + self.w)
    def draw(self):
        self.canv.setStrokeColor(self.color); self.canv.setLineWidth(self.w)
        self.canv.line(0, self.after, self.length, self.after)


class WorkflowDiagram(Flowable):
    """Horizontal chain of status boxes with arrows."""
    def __init__(self, labels, note=None, width=170 * mm):
        Flowable.__init__(self)
        self.labels, self.note, self.width = labels, note, width
    def wrap(self, aw, ah):
        return (self.width, 22 * mm if self.note else 16 * mm)
    def draw(self):
        c = self.canv
        n = len(self.labels); gap = 7 * mm
        bw = (self.width - gap * (n - 1)) / n; bh = 10 * mm
        y = (8 * mm if self.note else 3 * mm)
        for i, lab in enumerate(self.labels):
            x = i * (bw + gap)
            c.setFillColor(GREEN_L if i < n - 1 else colors.HexColor('#EEEEEE')); c.setStrokeColor(GREEN)
            c.roundRect(x, y, bw, bh, 2 * mm, fill=1, stroke=1)
            c.setFillColor(GREEN_D); c.setFont('Body-Bold', 8.4)
            c.drawCentredString(x + bw / 2, y + bh / 2 - 3, lab)
            if i < n - 1:
                ax = x + bw + 1.2 * mm; ay = y + bh / 2
                c.setStrokeColor(GREEN); c.setLineWidth(1); c.line(ax, ay, ax + gap - 2.4 * mm, ay)
                c.setFillColor(GREEN)
                pth = c.beginPath(); tip = ax + gap - 2.4 * mm
                pth.moveTo(tip, ay); pth.lineTo(tip - 2 * mm, ay + 1.2 * mm); pth.lineTo(tip - 2 * mm, ay - 1.2 * mm); pth.close()
                c.drawPath(pth, fill=1, stroke=0)
        if self.note:
            c.setFont('Body-Italic', 8); c.setFillColor(GREY); c.drawString(0, 1 * mm, self.note)


class ProcessFlow(Flowable):
    """Vertical two-column numbered flow of the end-to-end planning process."""
    def __init__(self, items, width=170 * mm):
        Flowable.__init__(self)
        self.items, self.width = items, width
        self.rows = (len(items) + 1) // 2
    def wrap(self, aw, ah):
        return (self.width, self.rows * 15 * mm)
    def draw(self):
        c = self.canv
        colw = (self.width - 8 * mm) / 2
        for i, (title, where) in enumerate(self.items):
            col = 0 if i < self.rows else 1
            row = i if i < self.rows else i - self.rows
            x = col * (colw + 8 * mm); y = (self.rows - row - 1) * 15 * mm + 2 * mm
            c.setFillColor(colors.white); c.setStrokeColor(RULE); c.roundRect(x, y, colw, 11.5 * mm, 1.5 * mm, fill=1, stroke=1)
            c.setFillColor(GREEN); c.circle(x + 6 * mm, y + 5.75 * mm, 3.4 * mm, fill=1, stroke=0)
            c.setFillColor(colors.white); c.setFont('Body-Bold', 8.5); c.drawCentredString(x + 6 * mm, y + 4.6 * mm, str(i + 1))
            c.setFillColor(INK); c.setFont('Body-Bold', 8.8); c.drawString(x + 12 * mm, y + 6.6 * mm, title)
            c.setFillColor(GREY); c.setFont('Body', 7.8); c.drawString(x + 12 * mm, y + 2.6 * mm, where)


# ---------------------------------------------------------------- page decoration
def cover(c, doc):
    W, H = A4
    c.saveState()
    c.setFillColor(GREEN_D); c.rect(0, H * 0.42, W, H * 0.58, fill=1, stroke=0)
    c.setFillColor(GREEN); c.rect(0, H * 0.42 - 6 * mm, W, 6 * mm, fill=1, stroke=0)
    # simple field-row motif
    c.setStrokeColor(colors.HexColor('#3C7E49')); c.setLineWidth(0.7)
    for i in range(14):
        y = H * 0.47 + i * 7 * mm
        c.line(W * 0.55, y, W, y + 18 * mm)
    c.setFillColor(colors.white)
    c.setFont('Body-Bold', 11); c.drawString(25 * mm, H - 35 * mm, 'CLIS')
    c.setFont('Light', 34); c.drawString(25 * mm, H * 0.62, 'User Guide')
    c.setFont('Body', 14); c.drawString(25 * mm, H * 0.62 - 12 * mm, 'Crop Layout & Intelligence System')
    c.setFont('Body', 10.5); c.setFillColor(colors.HexColor('#CFE3D3'))
    c.drawString(25 * mm, H * 0.62 - 21 * mm, 'Farm planning, land design and decision support for offline networks')
    c.setFillColor(INK); c.setFont('Body-Bold', 10); c.drawString(25 * mm, H * 0.32, 'For')
    c.setFont('Body', 10); c.setFillColor(GREY)
    yy = H * 0.32 - 6 * mm
    for line in ['Farm managers, agronomists, engineers and GIS specialists',
                 'Greenhouse and irrigation staff, farmers and field operators',
                 'Organisation administrators and auditors']:
        c.drawString(25 * mm, yy, line); yy -= 5.5 * mm
    c.setStrokeColor(RULE); c.line(25 * mm, 32 * mm, W - 25 * mm, 32 * mm)
    c.setFont('Body', 9); c.setFillColor(GREY)
    c.drawString(25 * mm, 25 * mm, 'Guide version %s   \u2022   %s   \u2022   Applies to CLIS 1.0' % (VERSION, DATE))
    c.restoreState()


def normal_page(c, doc):
    W, H = A4
    c.saveState()
    c.setStrokeColor(RULE); c.setLineWidth(0.5)
    c.line(20 * mm, H - 16 * mm, W - 20 * mm, H - 16 * mm)
    c.setFont('Body', 7.8); c.setFillColor(GREY)
    c.drawString(20 * mm, H - 13.5 * mm, 'CLIS User Guide')
    cur = ''
    for pg, title in sorted(PREV_PAGES.items()):
        if pg <= c.getPageNumber():
            cur = title
    c.drawRightString(W - 20 * mm, H - 13.5 * mm, cur)
    c.line(20 * mm, 15 * mm, W - 20 * mm, 15 * mm)
    c.drawString(20 * mm, 10.5 * mm, 'Version %s  \u2022  %s' % (VERSION, DATE))
    c.setFont('Body-Bold', 8); c.setFillColor(GREEN_D)
    c.drawRightString(W - 20 * mm, 10.5 * mm, str(c.getPageNumber()))
    c.restoreState()


class GuideDoc(BaseDocTemplate):
    def __init__(self, fn):
        BaseDocTemplate.__init__(self, fn, pagesize=A4, leftMargin=20 * mm, rightMargin=20 * mm, topMargin=22 * mm,
                                 bottomMargin=22 * mm, title='CLIS User Guide', author='CLIS project',
                                 subject='User guide for the Crop Layout & Intelligence System', creator='CLIS documentation')
        fr = Frame(20 * mm, 22 * mm, 170 * mm, A4[1] - 44 * mm, id='f', leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
        self.addPageTemplates([PageTemplate('cover', [fr], onPage=cover), PageTemplate('normal', [fr], onPage=normal_page)])

    def beforeDocument(self):
        PREV_PAGES.clear(); PREV_PAGES.update(CHAP_PAGES); CHAP_PAGES.clear()

    def afterFlowable(self, f):
        if isinstance(f, Bookmark) and f.level == 0:
            CHAP_PAGES[self.page] = f.title


# ================================================================ CONTENT
story.append(NextPageTemplate('normal'))
story.append(Spacer(1, 1))
story.append(PageBreak())

# ---- About this guide (front matter)
story.append(Paragraph('About this guide', ss['h1']))
story.append(HRule(GREEN, 1.4, 2, 10))
p('This guide explains how to use the Crop Layout &amp; Intelligence System (CLIS) day to day: registering farms and fields, '
  'drawing them on the map, designing layouts, choosing and allocating crops, planning irrigation and nutrition, recording '
  'operations and harvests, and reading the results in reports. It also covers the administration screens used to manage '
  'users, roles, sessions and backups.')
p('It does not cover installing the server. Installation, database setup and offline packaging are described in '
  '<i>docs/INSTALL-OFFLINE.md</i>, which is supplied with the software for your system administrator.')
sub('Document information')
table(['Item', 'Value'], [
    ['Document', 'CLIS User Guide'],
    ['Guide version', VERSION],
    ['Software version', 'CLIS 1.0'],
    ['Issue date', DATE],
    ['Audience', 'All CLIS users. Chapters 23 and 24 are mainly for administrators.'],
    ['Related documents', 'Software Requirements Specification (SRS) v1.0; INSTALL-OFFLINE.md; README.md'],
], widths=[1, 3])
sub('Conventions used in this guide')
table(['Convention', 'Meaning'], [
    [path('Farms & fields', 'Fields'), 'A route through the menu or tabs. Follow each item left to right.'],
    [ui('Save'), 'A button, tab, field or other control exactly as it is labelled on screen.'],
    ['<font name="Mono">observed_on</font>', 'Text you type, a column name in an import file, or a file name.'],
    ['FR-009', 'A reference to the functional requirement in the SRS that a screen implements. Shown on most screens under the page title.'],
], widths=[1.2, 3])
callout('note', 'Notes give background that helps you understand what the system is doing.')
callout('tip', 'Tips suggest a quicker or better way of doing something.')
callout('caution', 'Cautions warn you about an action that is hard to undo or that can give a misleading result.')
callout('important', 'Important boxes describe rules the system enforces for safety, data quality or accountability.')
p('What you can see and do depends on the permissions of your role. If a menu item, tab or button described here is missing '
  'from your screen, your role does not include that permission. Chapter 2 explains roles and permissions.')

# ---- TOC
story.append(PageBreak())
story.append(Paragraph('Contents', ss['h1']))
story.append(HRule(GREEN, 1.4, 2, 10))
toc = TableOfContents()
toc.levelStyles = [ss['toc1'], ss['toc2']]
toc.dotsMinLevel = 0
story.append(toc)

# =============================================================== 1 Introduction
chapter('Introduction to CLIS',
        'CLIS is a planning and decision-support system for crop production. It runs entirely on your organisation\'s own '
        'network, with no internet connection.')
section('What CLIS does')
p('CLIS brings the information needed to plan a farm into one place and keeps a full history of every decision. With CLIS you can:')
bullets([
    'register farms, land parcels and fields, and draw their boundaries on an offline map;',
    'import survey and GIS data (GeoJSON, KML, KMZ, zipped shapefiles and GeoTIFF elevation models);',
    'analyse terrain and split fields into plots automatically;',
    'design field, greenhouse, hydroponic, aquaponic, vertical-farm and orchard layouts in 2D and view them in 3D;',
    'keep a crop master library with requirements, growth stages, spacing, pests, diseases and companion crops;',
    'allocate crops to fields and plots, check rotations and intercropping, and calculate plant populations;',
    'design irrigation networks with hydraulic checks, schedules and pump sizing;',
    'calculate fertiliser plans and hydroponic nutrient solutions;',
    'record climate, soil tests, field operations, inventory, harvests and costs;',
    'get AI suggestions for crop suitability, yield, irrigation, rotation and allocation, with uncertainty and explanations;',
    'produce 23 standard reports and export data for use elsewhere.',
])
section('Key principles')
p('A few rules apply across the whole system. Knowing them in advance makes the behaviour of individual screens easier to understand.')
table(['Principle', 'What it means for you'], [
    ['Fully offline', 'CLIS uses no internet services, online maps or cloud storage. Base maps, imagery and elevation data must be '
     'imported from local files. Everything you enter stays on your organisation\'s server.'],
    ['AI advises, people decide', 'AI results are stored as <i>pending recommendations</i>. They never change an approved layout, '
     'allocation or plan by themselves, and every result shows its uncertainty and an explanation. A qualified person must review them.'],
    ['Plans only, no equipment control', 'Irrigation designs and schedules are plans. CLIS never switches pumps, valves or any other equipment.'],
    ['Predicted is not actual', 'Predicted yields from the AI service and actual yields measured at harvest are stored separately and '
     'are never mixed in totals or reports.'],
    ['Validate before saving', 'Imported files are checked as a whole first. If any row or feature is invalid, nothing is imported and '
     'the problems are listed so you can fix them.'],
    ['Versions, not overwrites', 'Layouts, boundaries and recipes keep their history. Older versions are never silently upgraded or replaced.'],
    ['Everything is audited', 'Creating, changing, approving, exporting and signing in are recorded in the audit log with who, when and what changed.'],
], widths=[1.1, 3])
section('How data is organised')
p('Data in CLIS follows the physical structure of a farming business. Understanding this hierarchy helps you find things quickly.')
table(['Level', 'Description', 'Example'], [
    ['Organisation', 'Your company or institution. Users and data belong to one organisation and cannot see other organisations\' data.', 'Green Valley Agri Ltd'],
    ['Branch', 'An optional regional or operational unit of the organisation. Farms can be assigned to a branch.', 'Northern region'],
    ['Farm', 'A registered farm with location, ownership and a boundary.', 'Riverside Farm'],
    ['Land parcel', 'A legal or cadastral parcel within a farm.', 'Parcel 14/2'],
    ['Field', 'A managed growing area with a boundary, usable area and soil information. A field can be part of a larger field.', 'Field N-03'],
    ['Plot', 'A subdivision of a field, created by hand or by automatic subdivision.', 'N-03-P07'],
    ['Allocation', 'A crop (and variety) assigned to a field or plot for a season, with area, spacing and dates.', 'Tomato on N-03, 2027 spring'],
], widths=[0.9, 2.6, 1.2])

# =============================================================== 2 Getting started
chapter('Getting started', 'This chapter covers signing in, the layout of the screen, your profile and how roles control what you can do.')
section('Before you begin')
p('You need a modern web browser (a current version of Chrome, Edge or Firefox) on a computer connected to your organisation\'s '
  'network. You do not need to install anything. Ask your administrator for:')
bullets(['the CLIS address, normally <font name="Mono">http://&lt;server-name&gt;:3000</font>;',
         'your user name; and',
         'a temporary password.'])
callout('note', 'Only the web address on port 3000 is reachable from your computer. The database and the AI service are not '
        'reachable from the network. This is deliberate and protects your data.')
section('Signing in for the first time')
steps([
    'Open the CLIS address in your browser. The sign-in page appears.',
    'Enter your ' + ui('Username') + ' and the temporary ' + ui('Password') + ', then sign in.',
    'Because the password was set by an administrator, CLIS opens ' + ui('My profile') + ' and asks you to change it. '
    'You cannot use any other page until you do.',
    'Enter a ' + ui('New password') + ' and type it again in ' + ui('Repeat new password') + '. The password must be at '
    'least 10 characters long. Then select ' + ui('Change password') + '.',
    'You can now use the menu on the left.',
])
callout('tip', 'Use a passphrase of several words. It is easier to remember and harder to guess than a short complex password.')
sub('Sessions and signing out')
bullets([
    'A session lasts 8 hours by default (your administrator may change this). After that you are asked to sign in again.',
    'Always sign out when you finish on a shared computer: select your name at the right of the top bar, then ' + ui('Sign out') + '.',
    'You can see and end your other sessions (for example one left open on another computer) under ' + path('My profile') + '.',
    'After 5 failed sign-in attempts in a row the account is locked for 15 minutes (your administrator may change these values). Failed attempts are recorded in the audit log.',
])
section('The main screen')
p('Every page has the same frame. The <b>menu</b> runs down the left side; the current page is highlighted in bright green. '
  'The dark green <b>top bar</b> shows, from left to right: the CLIS name, the ' + ui('Farm') + ' picker (which farm the '
  'dashboard map shows), the ' + ui('Local server') + ' indicator (green when the CLIS server answers), the '
  + ui('Offline mode') + ' badge, a bell with the number of AI results waiting for review, and your name and role. '
  'Select your name to open ' + path('My profile') + ', switch between ' + ui('Metric') + ' and ' + ui('Imperial') + ' units, or '
  + ui('Sign out') + '. The <b>page header</b> gives the title of the page, a one-line description and, on wide screens, '
  'a breadcrumb showing where you are. Below the header, larger pages are split into <b>tabs</b>.')
p('The <b>status bar</b> along the bottom of the screen shows the local database, the AI engine, the date of the last '
  'backup and the CLIS version. It is checked every minute. If an item is not shown as connected or running, that part '
  'of the system needs attention (see appendix B, Troubleshooting and FAQ).')
sub('Menu items')
table(['Menu item', 'Used for', 'Chapter'], [
    ['Dashboard', 'Overview of your organisation\'s farms, land and activity', '4'],
    ['Farms & fields', 'Farm register, map, fields, parcels, boundaries, photos', '5'],
    ['Land, terrain & plots', 'Land parcels, terrain (elevation and slope), automatic plot subdivision', '6'],
    ['GIS map layers', 'Importing and managing GIS layers and rasters; coordinate conversion', '7'],
    ['2D / 3D layouts', '2D/3D layouts of fields and facilities', '8'],
    ['Crop master data', 'Crops, varieties, requirements, stages, pests, diseases', '9'],
    ['Crop allocation', 'Assigning crops to fields and plots; comparing options', '10'],
    ['Calculators', 'Plant population and irrigation requirement', '11'],
    ['Rotation & intercrop', 'Rotation checks, plans and scenarios; intercropping partners', '12'],
    ['Irrigation design', 'Water sources, zones, pipe networks, pumps and schedules', '13'],
    ['Greenhouse & orchards', 'Greenhouses, hydroponics, aquaponics, vertical farms, orchards, zones', '14'],
    ['Soil', 'Samples, laboratory results, soil zones and classification', '15'],
    ['Fertiliser & nutrients', 'Fertiliser products, plans and applications', '16'],
    ['Climate', 'Weather stations and daily observations', '17'],
    ['Operations', 'Field operations, tasks and input inventory', '18'],
    ['Harvest & yield', 'Planting, growth, harvest records and yield analysis', '19'],
    ['Economics & costing', 'Expenses, revenue, gross margin and scenarios', '20'],
    ['AI intelligence', 'AI suggestions, review queue and model versions', '21'],
    ['Reports & analytics', 'Standard reports for viewing, printing and export', '22'],
    ['Administration', 'Audit log, users, roles, sessions, organisation, branches, backups', '23'],
], widths=[1.3, 3, 0.6])
sub('Common controls')
table(['Control', 'How it works'], [
    ['Tables', 'Most lists are tables. Click a column heading to sort. Wide tables scroll sideways.'],
    ['Add / create forms', 'Fill in the form above or beside a table and select ' + ui('Create') + ' or ' + ui('Save') + '. '
     'Required fields are marked; the system explains any value it rejects.'],
    ['Edit (pencil icon)', 'Opens the record in the form. Clearing an optional field removes its value. A required field cannot be cleared.'],
    ['Delete (bin icon)', 'Asks for confirmation. Some records cannot be deleted once used (for example an approved recipe); archive them instead.'],
    ['Error messages', 'Shown in a red box at the top of the form or page. They name the field and the rule that failed.'],
], widths=[1, 3.2])
section('Units')
p('Use the ' + ui('Metric') + ' / ' + ui('Imperial') + ' switch in the account menu (select your name in the top bar) to change how areas, lengths, volumes and '
  'temperatures are shown. Data is always stored in metric units, so switching never changes your data. Your default can be '
  'set in ' + path('My profile') + ' (' + ui('Units') + '), and an administrator can set the organisation default.')
section('Roles and permissions')
p('Each user has one or more <b>roles</b>. A role is a set of <b>permissions</b>, and each permission is a <i>module</i> plus an '
  '<i>action</i>, for example <font name="Mono">layouts.approve</font>. The actions are:')
table(['Action', 'Allows you to'], [
    ['view', 'See the module and its records'], ['create', 'Add new records'], ['edit', 'Change existing records'],
    ['delete', 'Remove records'], ['approve', 'Approve plans, layouts, recipes and AI recommendations'],
    ['publish', 'Publish an approved layout'], ['export', 'Export data and reports'], ['import', 'Import files'],
], widths=[0.8, 3])
p('CLIS ships with twelve standard roles, matching the user categories in the SRS. Your administrator may also create roles of '
  'their own (section 23.3).')
table(['Role', 'Typical user', 'Main abilities beyond viewing'], [
    ['Super Administrator', 'System owner', 'Everything, including system settings, backups and shared reference data.'],
    ['Organization Administrator', 'IT or office lead', 'Everything within the organisation except system settings.'],
    ['Farm Manager', 'Manager of one or more farms', 'Create, edit, approve and export farms, land, fields, GIS, layouts, allocations, operations, harvest, economics and rotation; approve AI results.'],
    ['Agricultural Engineer', 'Design engineer', 'Create and edit farm design, greenhouses, hydroponics, aquaponics, vertical farms, orchards and irrigation; import and export.'],
    ['Agronomist', 'Crop specialist', 'Create, edit and approve crops, allocations, rotation, intercropping, soil, nutrients and orchards; run and approve AI.'],
    ['GIS Specialist', 'Surveyor or GIS analyst', 'Create, edit, import and export GIS layers, land, fields and farms.'],
    ['Greenhouse Manager', 'Greenhouse or CEA lead', 'Create, edit and approve greenhouses, hydroponics, aquaponics and vertical farms.'],
    ['Irrigation Engineer', 'Irrigation designer', 'Create, edit, approve and export irrigation and nutrients.'],
    ['Researcher', 'Research staff', 'Work with AI, crops, climate and soil data; manage AI model versions.'],
    ['Farmer', 'Grower', 'Create and edit operations and harvest records.'],
    ['Agricultural Operator', 'Field worker', 'View farms, fields and layouts; update operations; record harvests.'],
    ['Auditor', 'Internal or external auditor', 'View everything, read the audit log and export reports. Cannot change data.'],
], widths=[1.25, 1.1, 3])

# =============================================================== 3 Typical workflow
chapter('A typical planning workflow',
        'Most farms use CLIS in roughly the same order. This chapter gives the big picture; later chapters give the details.')
story.append(ProcessFlow([
    ('Register the farm', 'Farms & fields'), ('Import map data', 'GIS map layers'), ('Draw fields and parcels', 'Farms & fields'),
    ('Analyse terrain, make plots', 'Land, terrain & plots'), ('Record soil tests', 'Soil'), ('Load climate data', 'Climate'),
    ('Check crops and varieties', 'Crop master data'), ('Plan rotation', 'Rotation & intercrop'),
    ('Allocate crops', 'Crop allocation'), ('Design the layout', '2D / 3D layouts'), ('Design irrigation', 'Irrigation design'),
    ('Plan nutrients', 'Fertiliser & nutrients'), ('Record operations', 'Operations'), ('Record harvests', 'Harvest & yield'),
    ('Review costs and margin', 'Economics & costing'), ('Report', 'Reports & analytics'),
]))
story.append(Spacer(1, 6))
p('AI intelligence can be used at several points: to check crop suitability before allocating, to optimise allocation, to '
  'suggest rotations, to estimate irrigation needs and to predict yield. Every AI result goes to the review queue first.')
callout('tip', 'Start small. Register one farm, draw two or three fields and work through the steps above before importing your full data set.')

# =============================================================== 4 Dashboard
chapter('Dashboard', 'The dashboard is the first page after sign-in and gives an overview of your organisation.')
p('The tiles at the top give totals for your organisation: ' + ui('Total farms') + ', ' + ui('Total land area') + ', '
  + ui('Total fields') + ', ' + ui('Total plots') + ', ' + ui('Active allocations') + ' and ' + ui('Expected production') + '. '
  'Expected production is the potential yield of each allocated crop multiplied by its area. It is a planning figure, not an AI '
  'prediction and not a measured harvest. Super administrators with more than one organisation also see ' + ui('Organisations') + '.')
p('Below the tiles:')
bullets([
    ui('Farm GIS map & field layout') + ' shows the farm chosen in the ' + ui('Farm') + ' picker in the top bar. The farm boundary is '
    'drawn in yellow and each field is coloured by its current crop and labelled with its code, crop and area. There is no '
    'online base map; the background stays plain unless map tiles have been installed locally.',
    ui('Crop distribution by area') + ' is a ring chart of the area under each crop in active allocations.',
    ui('AI recommendations') + ' lists AI results waiting for review. Select ' + ui('Review') + ' to open them in '
    + path('AI intelligence') + '. Nothing is applied until a person approves it.',
    ui('Upcoming planting') + ' and ' + ui('Expected harvest') + ' list allocations with a planting or harvest date in the next 60 days.',
    ui('Water') + ' is the volume planned by approved irrigation schedules for the next 30 days. ' + ui('Costs') + ' is the total '
    'of costs recorded in the last 12 months, with the measured harvest for the same period below it.',
    ui('System status') + ' shows whether the local server, the database and the AI engine are running.',
])
p('Figures are shown in the units selected in the account menu. Select a menu item to go to the module behind any figure.')

# =============================================================== 5 Farms & fields
chapter('Farms and fields',
        'Farms & fields is the centre of CLIS. Here you register farms, draw their boundaries and fields on the map, and keep the history of every change.')
section('Registering a farm')
steps([
    'Open ' + path('Farms & fields') + '. The ' + ui('Farms') + ' list shows the farms registered in your organisation.',
    'Select the add button. Enter the ' + ui('Code') + ' (a short unique reference), ' + ui('Name') + ', ' + ui('Farm type') + ', '
    + ui('Address') + ', ' + ui('Owner') + ' and ' + ui('Ownership') + ' (for example owned or leased).',
    'Enter the ' + ui('Latitude') + ' and ' + ui('Longitude') + ' of the farm centre in decimal degrees (WGS 84) and, if known, the ' + ui('Elevation (m)') + '.',
    'Select ' + ui('Save') + '. Open the farm by selecting its row.',
])
section('The farm page')
p('The farm page has an interactive map, the farm details, and lists of fields, parcels, layouts, land utilisation and photos. '
  'Use the edit button to change farm details at any time; every change is audit-logged.')
sub('Map tools')
table(['Tool', 'Use'], [
    ['Polygon', 'Click to add vertices and click the first vertex (or double-click) to close the shape. Used for fields, parcels and boundaries.'],
    ['Line', 'Click to add vertices and double-click to finish. Used for roads, pipes, drains, hedges.'],
    ['Point', 'Click once. Used for wells, buildings, gates, sample points.'],
    ['Measure', 'Click points to measure distance and area. Measurements are not saved.'],
    ['Select', 'Click a field, parcel or saved feature to select it and see its properties.'],
], widths=[0.8, 3.5])
p('The map shows only data that is stored on the CLIS server: the farm boundary, fields, parcels, imported layers and rasters. '
  'There is no online base map. To see aerial imagery, import it as a GeoTIFF in ' + path('GIS map layers') + ' (chapter 7).')
section('Saving what you draw')
p('After you finish a shape, a panel asks where to save it. Choose an option in ' + ui('Save as') + ':')
table(['Save as', 'Result'], [
    ['Field', 'Creates a new field. Enter the ' + ui('Field code') + ', ' + ui('Field name') + ' and, optionally, the '
     + ui('Land parcel') + ', ' + ui('Part of field') + ' (parent field) and ' + ui('Unusable area inside (m²)') + '. The area is calculated from the shape.'],
    ['Replace field boundary', 'Replaces the boundary of the selected field. The previous boundary is kept in the field history.'],
    ['Farm boundary', 'Sets a new farm boundary. Earlier boundaries remain available in boundary history.'],
    ['Parcel', 'Creates a land parcel from the shape.'],
    ['Feature', 'Saves the shape to a map layer. Choose an existing ' + ui('Layer') + ' or type a ' + ui('New layer name') + ', and give a ' + ui('Feature name') + '.'],
], widths=[1.2, 3.4])
p('Lines and points can only be saved as features. Select ' + ui('Discard') + ' to throw the drawing away.')
section('Editing fields')
p('Select a field in the list or on the map and use the edit button. You can change its code, name, parcel, parent field, '
  + ui('Classification') + ', ' + ui('Status') + ', ' + ui('Unusable area (m²)') + ' and ' + ui('Description') + '. CLIS checks that:')
bullets([
    'the parcel and the parent field belong to the same farm;',
    'a field cannot become a part of itself, directly or through a chain of parent fields;',
    'the usable area does not fall below the area already allocated to active crops.',
])
sub('Field history')
p('Select ' + ui('History') + ' (or ' + ui('Field history') + ' for the selected field) to see its earlier boundaries, its '
  'allocations and harvests over time. Users with the audit permission also see who changed which values and when.')
section('Farm boundary history')
p('Every boundary saved for a farm is kept. Open the boundary history to see when each version was saved and by whom, and '
  'select an older version to show it on the map for comparison. Older versions are never changed.')
section('Selecting features and spatial analysis')
p('Click a saved feature on the map to select it. The selection panel shows its layer and properties, and lets you '
  + ui('Rename') + ' or ' + ui('Delete') + ' it. Two analyses are available:')
table(['Analysis', 'Selected item', 'Result'], [
    [ui('Features inside'), 'A polygon', 'Lists the features of the layer chosen in ' + ui('Against layer') + ' that lie inside the polygon.'],
    [ui('Nearest features'), 'A point', 'Lists the nearest features of the chosen layer with their distance in metres.'],
], widths=[1.2, 1, 3])
callout('note', 'A feature counts as "inside" when its centre lies inside the polygon. Overlay operations such as intersection or '
        'union of polygons are not available.')
section('Land utilisation')
p('The land utilisation tables show, per year, the area cropped compared with the area available (<i>cropping intensity</i>) '
  'and, per field, how much of its usable area is allocated. Use them to find under-used land.')
section('Layouts from the farm page')
p('Select ' + ui('New layout') + ' on a field row to start a layout for that field, or ' + ui('Create farm-level layout') +
  ' for the whole farm. Enter a ' + ui('Layout name') + '; the layout designer opens (chapter 8).')
section('Photos')
p('Upload photos of the farm, fields or problems seen on site. Photos are checked for a valid image type and size before they are '
  'stored. Each photo keeps its caption, the user who uploaded it and the date.')

# =============================================================== 6 Land
chapter('Land, terrain and plots', 'Land terrain & plots has three tabs: Parcels, Terrain and Plot subdivision.')
section('Land parcels')
p('The ' + ui('Parcels') + ' tab lists the land parcels of each ' + ui('Farm') + ' with their code, area, ownership and legal '
  'reference. Add parcels here or draw them on the farm map (section 5.3).')
section('Terrain analysis')
p('Terrain analysis calculates elevation and slope for a farm or field from a digital elevation model (DEM) in GeoTIFF format '
  'stored on the server.')
steps([
    'Import the DEM in ' + path('GIS map layers') + ' as a raster, or upload it here.',
    'Choose the ' + ui('Farm') + ' and, optionally, the ' + ui('Field') + '. Set the ' + ui('Cell size') + ' for the analysis grid.',
    'If the GeoTIFF has no coordinate system, choose one in ' + ui('Source CRS (only if the GeoTIFF has none)') + '.',
    'Select ' + ui('Analyse') + ' to see minimum, mean and maximum elevation, slope classes and aspect. Select '
    + ui('Analyse and save to farm') + ' to store the result, and ' + ui('Update parcel (optional)') + ' to record it on a parcel.',
    'Optionally choose ' + ui('Attach terrain to layout') + ' and ' + ui('Save as new layout version') + ' so the 3D view shows the '
    'ground surface. ' + ui('3D grid max side') + ' limits the number of grid points to keep the 3D view responsive.',
])
callout('caution', 'BigTIFF, JPEG-compressed and rotated GeoTIFF files are not supported. Convert them to a plain GeoTIFF in your GIS software first.')
section('Plot subdivision')
p('Plot subdivision divides a field into a regular grid of plots, for trials, leases or management units.')
steps([
    'Choose the ' + ui('Farm') + ' and ' + ui('Field') + '.',
    'Enter the number of ' + ui('Rows') + ' and ' + ui('Columns') + ' and the grid ' + ui('Angle') + ' (rotation in degrees, for '
    'fields that are not aligned north-south).',
    'Optionally set a ' + ui('Code prefix (default: field code-)') + '.',
    'Select ' + ui('Preview') + ' to see the plots on the map. Only the parts of each grid cell inside the field are used.',
    'Select ' + ui('Save plots') + '. Tick ' + ui("Replace the field's existing plots") + ' to remove the field\'s existing plots first.',
])
callout('caution', 'Plots that already have crop allocations cannot be replaced. Finish or cancel those allocations first.')

# =============================================================== 7 Map layers
chapter('Map layers (GIS)', 'Map layers stores vector and raster data from local files and converts between coordinate systems.')
section('Importing a layer')
steps([
    'Open ' + path('GIS map layers') + '.',
    'Enter a ' + ui('Layer name') + ' and, optionally, a ' + ui('Farm (optional)') + ' so the layer appears on that farm\'s map.',
    'If the file has no coordinate system information, choose the ' + ui('Source coordinate system') + '.',
    'Choose the file. CLIS reads and validates the whole file before saving anything.',
    'If validation succeeds, the layer is saved in WGS 84 and listed with its number of features. If not, the problems are listed and nothing is saved.',
])
sub('Supported formats')
table(['Format', 'Extension', 'Notes'], [
    ['GeoJSON', '.geojson, .json', 'FeatureCollection, Feature or geometry. Points, lines, polygons and their multi-part forms.'],
    ['KML', '.kml', 'Placemarks with points, lines and polygons. Files that reference external entities are rejected for security.'],
    ['KMZ', '.kmz', 'Zipped KML. The main KML inside the archive is read.'],
    ['Shapefile', '.zip', 'A zip containing at least the .shp, .shx and .dbf files; a .prj file is used for the coordinate system if present.'],
    ['GeoTIFF', '.tif, .tiff', 'Imported as a raster (imagery or elevation). Not supported: BigTIFF, JPEG-compressed or rotated files.'],
], widths=[0.9, 1, 3.2])
sub('Coordinate systems')
p('CLIS stores all map data in WGS 84 (EPSG:4326). On import it can convert from EPSG:3857 (Web Mercator) and WGS 84 UTM zones. '
  'NAD83, ETRS89 and GDA94 UTM zones are treated as WGS 84 UTM, which is accurate to about a metre; a note is shown when this applies.')
section('Rasters')
p('Imported rasters appear in the raster list. Use the ' + ui('opacity') + ' slider to blend imagery with the vector data and '
  + ui('delete raster') + ' to remove one. Elevation rasters can be used for terrain analysis (section 6.2).')
section('Coordinate converter')
p('The converter turns coordinates from one system into another. Paste coordinates into '
  + ui('x y (one point per line; lon lat for EPSG:4326)') + ', choose the source and target systems and select ' + ui('Convert') +
  '. ' + ui('Suggest UTM zone') + ' proposes the right UTM zone from a longitude and latitude.')
section('Exporting a layer')
p('Each layer can be exported as GeoJSON or KML for use in other GIS software. Exports are recorded in the audit log. Use '
  + ui('delete layer') + ' to remove a layer you no longer need.')

# =============================================================== 8 Layouts
chapter('Layout designer', 'The layout designer is a scaled 2D drawing board with a 3D viewer for planning beds, rows, trees, '
        'paths, buildings, tanks and pipes.')
section('Opening a layout')
p('Create a layout from a farm page (section 5.8). ' + path('2D / 3D layouts') + ' lists all layouts with their farm, field, '
  'status and latest version; select one to open it.')
section('The drawing area')
p('The designer has a tool list on the left, the drawing area in the centre and the properties of the selected object on the '
  'right. Use the ' + ui('2D') + ' / ' + ui('3D') + ' switch above the drawing to change the view.')
sub('Tools')
table(['Tool', 'Use'], [
    [ui('Select / move'), 'Select an object to edit its properties; drag to move it.'],
    [ui('Measure'), 'Click two points to measure a distance.'],
    [ui('Field boundary'), 'Draw the outline of the area. Click to add vertices; click the first or last vertex to close it.'],
    ['Object tools', 'Add a ' + ', '.join(['bed', 'path', 'road', 'building', 'greenhouse', 'tree row', 'tree', 'water tank', 'pipe',
                                            'pump', 'hydro channel', 'rack']) + '. Click in the drawing to place it.'],
], widths=[1, 3.4])
sub('Object properties')
p('Each object has a ' + ui('Label') + ', ' + ui('Width E-W (m)') + ', ' + ui('Length N-S (m)') + ', ' + ui('Rotation °') +
  ' and, for buildings and racks, ' + ui('Height m') + '. Beds and tree rows also take a ' + ui('Crop') + ', ' + ui('Row spacing m') +
  ', ' + ui('Plant spacing m') + ' and ' + ui('Arrangement') + '; CLIS then calculates the number of rows and plants.')
sub('Keyboard shortcuts')
table(['Keys', 'Action'], [
    ['Ctrl+Z', 'Undo'], ['Ctrl+Y', 'Redo'], ['Ctrl+D', 'Duplicate the selected object'],
    ['Delete', 'Delete the selected object'], ['Esc', 'Return to Select / move and clear the selection'],
], widths=[1, 3])
p('Objects snap to the grid. Drag with the mouse to pan and use the mouse wheel to zoom.')
section('Using the field boundary from the map')
p('Select ' + ui('Use field boundary') + ' to copy the field\'s boundary (or the farm boundary for a farm-level layout) from the map '
  'into the designer. The shape is converted into metres, with the origin at the south-west corner, so that the layout matches the '
  'real field. ' + ui('Clear boundary') + ' removes it.')
section('Layers')
p('Layer switches hide or show object types, for example to hide pipes while arranging beds. Hidden objects are not deleted; the '
  'switches apply to both 2D and 3D views.')
section('Saving and versions')
p('Each save creates a new numbered <b>version</b>. You can add a comment to say what changed. The version list shows every '
  'version with its date and author. Open an older version to view it; saving it again restores it as a new version, so no '
  'history is lost. When you save, CLIS validates the layout (for example objects that overlap or extend outside the field boundary) and '
  'shows the problems and statistics such as bed area and plant numbers.')
section('Approval workflow')
story.append(WorkflowDiagram(['Draft', 'In review', 'Approved', 'Published', 'Archived'],
                             note='Approving needs layouts.approve; publishing needs layouts.publish. Archive keeps all versions.'))
story.append(Spacer(1, 6))
bullets([
    'A new layout starts as <b>Draft</b>. Save your changes, then select ' + ui('Submit for review') + ' when it is ready.',
    'A user with the approve permission selects ' + ui('Approve') + '. Approval is only possible when the layout is saved and has no validation errors. The approval is recorded with the user and time.',
    ui('Publish') + ' marks the approved layout as the one to use on the farm.',
    ui('Archive') + ' retires a layout. Its versions are kept.',
])
callout('important', 'Saving changes to an approved or published layout creates a new version and returns the layout to Draft. '
        'The approved version stays in the history unchanged. AI suggestions never change an approved layout.')
section('Exporting')
p('Use ' + ui('SVG') + ' or ' + ui('PNG') + ' to download the drawing, or ' + ui('Print / PDF') + ' to print it or save it as '
  'PDF through the browser\'s print dialog. Every export is recorded in the audit log.')
section('3D view')
p('The 3D view shows the layout in perspective, with heights for buildings, racks and trees and the terrain surface if one has been '
  'attached (section 6.2). Drag to rotate, right-drag to pan and scroll to zoom. The 3D view is for viewing only; make changes in 2D.')

# =============================================================== 9 Crops
chapter('Crop master data', 'The crop library holds everything CLIS knows about each crop. Many other modules use it.')
section('Reference and organisation crops')
p('CLIS is supplied with reference crops covering cereals, legumes, vegetables and fruit, with families, requirements, FAO-56 crop '
  'coefficient (Kc) stages, spacing and compatibility. Your organisation can add its own crops with ' + ui('New crop') + '.')
callout('caution', 'Reference values are generic defaults. An agronomist should review them for your region and varieties before '
        'they drive decisions. Reference crops and their varieties can only be changed by a super administrator.')
section('Crop details')
table(['Button', 'What you can edit'], [
    [ui('Edit crop'), 'Names, species, ' + ui('Category') + ', family, days to maturity, ' + ui('perennial') + ' and ' + ui('N-fixer') + ' flags, planting and harvest seasons.'],
    [ui('Requirements'), 'Temperature range, rainfall, soil pH, texture, drainage, salinity tolerance, nutrient requirement (N-P<sub>2</sub>O<sub>5</sub>-K<sub>2</sub>O).'],
    [ui('Stages'), 'Growth stages with their length and crop coefficient Kc (used by irrigation).'],
    [ui('Root & canopy'), 'Rooting depth, canopy width and height (used by layouts and spacing).'],
], widths=[1, 3.4])
p('Further sections hold <b>varieties</b> (with rootstock and pollination group), <b>spacing</b>, <b>diseases</b>, <b>pests</b>, '
  '<b>companion pairs</b> and <b>rotation gaps</b> (the minimum number of seasons before the same crop or family returns).')

# =============================================================== 10 Allocation
chapter('Crop allocation', 'An allocation assigns a crop to a field or plot for a period. It is the core planning record.')
section('Creating an allocation')
steps([
    'Open ' + path('Crop allocation', 'Allocations') + '.',
    'Choose the field (and plot, if any), the crop and variety.',
    'Enter the ' + ui('Area') + ', ' + ui('Planting date') + ', ' + ui('Row spacing') + ' and ' + ui('Plant spacing') + '.',
    'Select ' + ui('Create (status: planned)') + '.',
])
p('CLIS checks that the area fits within the field\'s usable area, minus other active allocations, and calculates the plant '
  'population and expected harvest date from the spacing and the crop\'s days to maturity. Warnings are shown for rotation gaps, '
  'soil pH or texture outside the crop\'s requirements, and frost risk.')
section('Allocation lifecycle')
story.append(WorkflowDiagram(['Planned', 'Approved', 'Planted', 'Harvested', 'Cancelled'],
                             note='Cancelled can be reached from any status before Harvested.'))
story.append(Spacer(1, 6))
p('Each row in the list has buttons for the next step: ' + ui('Approve') + ' (needs the approve permission), ' + ui('Mark planted') + ', '
  + ui('Mark harvested') + ', ' + ui('Back to planned') + ' and ' + ui('Cancel') + '. The tiles above the list count active '
  'allocations (planned, approved or planted), their area, those awaiting approval, planted, harvested and the crops in use.')
section('Comparing options')
p('The ' + ui('Compare') + ' tab places up to eight allocations side by side. First pick existing allocations, then optionally add '
  'unsaved alternatives (crop, variety, area, planting date, price and cost). For each option CLIS shows the area, spacing, plant '
  'population and density, planting and estimated harvest dates, reference yield and production, the AI predicted yield with its '
  'range, the measured yield, the gross margin and any warnings. Use it to choose between crops or varieties before approving.')
section('History')
p('The ' + ui('History') + ' tab shows, for a chosen field or plot, every allocation over time with its crop, family, planting and '
  'harvest dates, area, status, measured yield and the list of status changes.')

# =============================================================== 11 Calculators
chapter('Calculators', 'Calculators show their formula with every result, so the figures can be checked by hand.')
section('Plant population')
p('Enter the ' + ui('Field length') + ' and ' + ui('Field width') + ' (or the ' + ui('Area') + '), the ' + ui('Row spacing') + ' and '
  + ui('Plant spacing') + ', and the ' + ui('Arrangement') + ' (square, rectangular or triangular). Choosing a ' +
  ui('Crop (fills spacing from master data)') + ' fills the spacing. For bed systems, add ' + ui('Bed width') + ', '
  + ui('Path width') + ', ' + ui('Border each side') + ' and ' + ui('Headland each end') + '.')
p('To work out seed quantities, add the ' + ui('1000-seed weight') + ', ' + ui('Seeds / hill') + ', ' + ui('Germination') + ' and '
  + ui('Establishment') + ' rates.')
section('Irrigation requirement')
p('Calculates the gross irrigation need for a ' + ui('Period') + ' from reference evapotranspiration ET0, the ' +
  ui('Crop coefficient Kc') + ', ' + ui('Rain in period') + ' and the application efficiency of the ' + ui('Method') + ' (drip, '
  'sprinkler or surface; use ' + ui('Efficiency override') + ' for a measured value).')
p('If you leave ' + ui('Reference ET0 (leave empty to use Hargreaves)') + ' empty, ET0 is estimated with the Hargreaves equation '
  'from ' + ui('Tmax') + ', ' + ui('Tmin') + ', ' + ui('Latitude') + ' and ' + ui('Day of year') + '. For drip systems, '
  + ui('Emitter flow') + ', ' + ui('Emitter spacing') + ' and ' + ui('Lateral spacing') + ' give the run time per event.')

# =============================================================== 12 Rotation
chapter('Rotation and intercropping', 'Rotation & intercrop has four tabs: Quick check, Rotation plans, Rotation scenarios and Intercropping partners.')
section('Quick check')
p('Enter a sequence of crops and select ' + ui('Check rotation') + '. CLIS reports breaches of the minimum gap between crops of the '
  'same family, the number of legumes (nitrogen fixers) in the sequence and other warnings from the crop library.')
section('Rotation plans')
p('A rotation plan is a saved, multi-year sequence for a field. Plans move from Draft to Validated (checked without errors) to '
  'Approved, and can be archived. Approved plans are used by allocation checks and reports.')
section('Rotation scenarios')
p('Compare several possible crop sequences side by side. CLIS checks each scenario with the same rules as the quick check, then '
  'ranks them: valid rotations first, then by score. The best scenario is named at the top.')
section('Intercropping partners')
p('Choose a ' + ui('System') + ' (row, strip, mixed, relay, companion, alley or temporal) and two or more crops with ' + ui('+ crop') +
  ' and ' + ui('− crop') + ', then select ' + ui('Evaluate') + '. For each pair CLIS gives a score and an explanation based on the '
  'companion and antagonist records in the crop library, shading (plant heights and shade tolerance), rooting depth, growth '
  'duration, family and nitrogen fixing. You can also search for good partners for a given crop.')

# =============================================================== 13 Irrigation
chapter('Irrigation design', 'Irrigation design has four tabs: Zones & network, Water sources, Pumps and Schedules.')
callout('important', 'Designs and schedules in CLIS are plans only. CLIS never switches pumps, valves or controllers.')
section('Water sources')
p('Record each ' + ui('Water sources') + ' entry with its type (for example well, river, reservoir or mains), capacity, water salinity (EC) and '
  'location.')
section('Zones and the network designer')
p('An irrigation zone is an area watered at the same time. For each zone, design the pipe network graphically:')
steps([
    'Choose the ' + ui('Farm') + ' and the zone. Optionally choose ' + ui('Draw over field layout (optional)') + ' to see the layout underneath.',
    'Add <b>nodes</b>: the source, junctions and outlets. For the source, set ' + ui('Supply pressure head') + ' in metres, or leave it blank to let CLIS size a pump. For outlets, choose the ' + ui('Emitter type') + ' and ' + ui('Required pressure') + '.',
    'Connect nodes with <b>pipes</b> and choose the ' + ui('Material') + ' and diameter.',
    'Set the network limits: ' + ui('Max velocity') + ' (default 1.5 m/s), minor losses and pump efficiency.',
    'Read the results: flow, velocity, friction and minor losses per pipe, and pressure at every node. Problems are highlighted.',
    'Select ' + ui('Save as new version') + '. Earlier versions are kept.',
])
callout('note', 'Friction losses use the Hazen-Williams equation; multiple-outlet laterals use the Christiansen factor. 1 bar is '
        'about 10.2 m of head. Use ' + ui('Check against pump') + ' to compare the required duty with a pump from the Pumps tab.')
section('Pumps')
p('Record pumps with their rated flow, head, power and efficiency curve points. The pump check compares a network\'s required flow '
  'and head with the pump and reports whether it is within its operating range.')
section('Schedules')
p('A schedule lists irrigation events (' + ui('Start') + ', ' + ui('End') + ', depth or volume) for a zone. Use ' + ui('Filter by zone') +
  ' to narrow the list. ' + ui('Basis') + ' records how the schedule was calculated (calculator, AI suggestion or manual).')
p('Schedules are created with ' + ui('Add draft') + ', then ' + ui('Approve') + 'd by a user with the approve permission, and '
  + ui('Archive') + 'd when no longer used. Drafts can be deleted.')

# =============================================================== 14 CEA
chapter('Greenhouse, CEA and orchards',
        'This module designs controlled-environment systems and orchards. Its tabs are Greenhouses, Hydroponics, Aquaponics, Vertical farms, Orchards and Environmental zones.')
section('Creating a structure')
p('In each tab, choose the ' + ui('Farm') + ', enter a ' + ui('Name') + ' and the main dimensions and select ' + ui('Create') + '. '
  'Use ' + ui('Generate &amp; save structure') + ' to create the internal layout (bays, beds, channels, racks or tree rows) automatically '
  'from the dimensions. Capacity (plant sites, growing area) is calculated and shown.')
table(['Tab', 'Main inputs', 'Calculated'], [
    ['Greenhouses', ui('Structure') + ' type, size, ' + ui('Bed orientation') + ', ventilation, heating', 'Growing area, beds, plants, ventilation and lighting needs'],
    ['Hydroponics', ui('System') + ' (NFT, DWC, drip, ebb and flow), channels, ' + ui('Crop type'), 'Plant sites, reservoir volume, nutrient use'],
    ['Aquaponics', ui('Fish species') + ', tank volume, ' + ui('Filtration') + ', grow beds', 'Fish-to-plant ratio, feed rate, stocking density'],
    ['Vertical farms', 'Racks, shelves, spacing, lighting', 'Growing area, plant sites, daily light integral (DLI), energy'],
    ['Orchards', ui('Crop') + ', varieties, row and tree spacing, pollinators', 'Tree numbers, pollination compatibility'],
    ['Environmental zones', 'Temperature, humidity, CO<sub>2</sub> and light targets per zone', 'Comparison of readings against targets'],
], widths=[1, 2.2, 2])
section('Production cycles and environment readings')
p('For hydroponic, aquaponic and vertical systems you can record production cycles (crop, start and end, plants, yield) and '
  'environment readings (temperature, humidity, CO<sub>2</sub>, light, EC and pH). Readings outside the zone targets are flagged.')
section('Nutrient solution calculator')
p('Hydroponics, aquaponics and vertical farms have a ' + ui('Nutrient solution') + ' panel that works out how much of each fertiliser '
  'salt to dissolve to reach a target solution.')
steps([
    'Choose a preset (Hoagland 1, Hoagland 2 or half-strength Hoagland 2) or enter target concentrations in mg/L for N, P, K, Ca, Mg, S and the micronutrients.',
    'Enter the source water analysis, especially Ca, Mg and bicarbonate. Bicarbonate is neutralised with nitric or phosphoric acid, leaving 0.5 meq/L as a buffer.',
    'Set the tank volumes and stock concentration. Salts are split between tank A (calcium and iron salts) and tank B (phosphates and sulphates) so they do not precipitate.',
    'Read the result: grams per 1000 L, kilograms per stock tank, estimated EC, ion balance and ammonium share. Warnings show solubility limits, deviations from target and excess sulphate.',
    'Save the recipe. An approved recipe replaces the previous approved recipe, which is archived. Only drafts can be deleted.',
    'Use print to produce a mixing sheet for staff.',
])
callout('caution', 'EC is estimated from the ions in solution and is a guide only. Always measure EC and pH after mixing and adjust.')
sub('Distribution and reservoir checks')
p('For vertical farms, the distribution check estimates how evenly each shelf receives solution from the pump head, the runoff, '
  'how many days the reservoir lasts and the salts used per day. For hydroponic systems, the reservoir check estimates daily '
  'uptake and when to top up.')
section('Orchards')
p('The orchard panel designs tree rows within the orchard boundary and checks that each variety has a compatible pollinator in the '
  'same flowering group within a suitable distance.')

# =============================================================== 15 Soil
chapter('Soil', 'Soil has three tabs: Samples & tests, Soil zones and Soil classification.')
section('Samples and tests')
steps([
    'Choose the ' + ui('Farm') + ' and ' + ui('Field') + ', and optionally the ' + ui('Soil zone') + '.',
    'Enter the ' + ui('Sample code') + ', ' + ui('Sampled on') + ' date and the depth (' + ui('Depth from') + ' and ' + ui('Depth to') + ' in cm).',
    'Enter the laboratory results: ' + ui('Sand') + ', ' + ui('Silt') + ', ' + ui('Clay') + ' (%), pH, EC, ' + ui('Organic matter') +
    ', ' + ui('Moisture') + ', and N, P (Olsen), K and micronutrients.',
    'Select ' + ui('Save') + '. The texture class is derived from sand, silt and clay.',
])
p('The latest result for each field is used by crop suitability, allocation checks, fertiliser plans and AI.')
callout('tip', 'Sand, silt and clay must add up to 100 %. CLIS rejects a sample that does not.')
section('Soil zones')
p('Soil zones group areas of a farm with similar soil, for example from a soil survey. Draw or describe the zone and link samples to it.')
section('Soil classification')
p('The ' + ui('Soil classification catalogue') + ' lists soil types with their properties. Administrators can add local soil types.')

# =============================================================== 16 Nutrients
chapter('Fertiliser and nutrients', 'This module holds fertiliser products, calculates fertiliser plans and records applications.')
section('Fertiliser products')
p('The ' + ui('Fertiliser products') + ' list holds each product\'s nutrient content (N, P<sub>2</sub>O<sub>5</sub>, K<sub>2</sub>O '
  'and secondary nutrients), form and price. Common products are supplied; add your own as needed.')
section('Calculating a fertiliser plan')
steps([
    'Choose the ' + ui('Crop (uses its N-P2O5-K2O requirement)') + ' and enter the ' + ui('Area') + '.',
    'Enter the soil test values ' + ui('Soil P (Olsen)') + ' and ' + ui('Soil K') + ' (filled from the latest soil test when available).',
    'Tick ' + ui('Previous crop was a legume (N credit)') + ' if relevant.',
    'Optionally restrict ' + ui('Products to use (empty = all)') + '.',
    'Select ' + ui('Calculate') + '. The sequential method chooses the phosphate source first, then potash, then tops up nitrogen.',
    'Save the result as a ' + ui('Plan') + '.',
])
section('Applications')
p('Record each ' + ui('Applications') + ' entry when fertiliser is actually applied: date, field, product, rate and method. '
  'Applications are compared with the plan in reports.')

# =============================================================== 17 Climate
chapter('Climate', 'Climate stores weather stations and daily observations. Derived values are calculated when you save.')
section('Weather stations')
p('Add each ' + ui('Weather stations') + ' entry with its name, location and elevation, and link it to the farms it represents.')
section('Daily observations')
p('Enter observations one day at a time or import them. For every day CLIS calculates the mean temperature, growing degree days '
  '(base 10 °C, upper cap 30 °C), frost (minimum below 0 °C) and, if not supplied, reference ET0 by the Hargreaves method.')
section('Importing observations')
steps([
    'Choose the ' + ui('Station') + '.',
    'Paste CSV text with a header row into the text box, or choose an .xlsx file (its first sheet is read and shown as CSV so you can check it).',
    'Select ' + ui('Validate and import') + '.',
])
p('Allowed columns (any order; only <font name="Mono">observed_on</font> is required):')
table(['Column', 'Meaning', 'Unit'], [
    ['observed_on', 'Date (YYYY-MM-DD; Excel date cells are converted)', '-'],
    ['tmin_c / tmax_c', 'Minimum / maximum air temperature', '°C'],
    ['rh_pct', 'Mean relative humidity', '%'],
    ['rain_mm', 'Rainfall', 'mm'],
    ['wind_m_s', 'Mean wind speed', 'm/s'],
    ['solar_mj_m2', 'Solar radiation', 'MJ/m²'],
    ['et0_mm', 'Reference evapotranspiration (if measured)', 'mm'],
], widths=[1.1, 2.6, 0.6])
code('observed_on,tmin_c,tmax_c,rain_mm\n2027-05-01,11.2,24.8,0\n2027-05-02,12.0,22.1,6.4')
callout('important', 'Every row is checked first. If any row is invalid, nothing is imported and the faulty rows are listed. '
        'Excel workbooks that use the 1904 date system are rejected; save them with the 1900 date system.')
section('Monthly summary')
p('The monthly summary shows mean temperatures, total rain, growing degree days, frost days and ET0 per month.')

# =============================================================== 18 Operations
chapter('Operations and inventory', 'Operations has two tabs: Operations and Inventory.')
section('Field operations')
p('An operation is planned work on a field: soil preparation, sowing, spraying, weeding, pruning, irrigation and so on. Each '
  'operation can have tasks assigned to people, with inputs used, machinery and hours.')
bullets([
    ui('Start') + ' sets an operation to in progress.',
    ui('Done') + ' marks it complete. If no completion date was given, today\'s date is recorded.',
])
callout('tip', 'Operators can update operations from a tablet in the field. The operator role can see farms, fields and layouts and record work.')
section('Inventory')
p('The ' + ui('Inventory') + ' tab lists inputs such as seed, fertiliser, chemicals and fuel with their farm, category, quantity, unit '
  'and unit cost. Update quantities when stock is received or used.')

# =============================================================== 19 Harvest
chapter('Harvest and yield', 'Harvest & yield has four tabs: Records, Yield analysis, Production batches and History.')
section('Records')
p('Choose a ' + ui('Crop allocation') + ' to see and add its ' + ui('Planting') + ' details, ' + ui('Growth observations') +
  ' (stage, height, health, pests seen) and ' + ui('Harvest events') + ' (date, quantity, quality grade).')
section('Yield analysis')
p('Choose a ' + ui('Farm') + ' and ' + ui('Year') + ' to compare ' + ui('Measured yield (actual)') + ' by field and crop with the '
  'expected yield and with earlier years.')
callout('important', 'Measured yields are stored separately from AI predictions. Reports label each figure as actual or predicted and never combine them.')
section('Production batches')
p('A production batch tracks a crop from a greenhouse, hydroponic, aquaponic or vertical system through to harvest and dispatch, '
  'for traceability. Record the facility, crop, status and notes.')
section('History')
p('The ' + ui('History') + ' tab shows changes to harvest records with user and time.')

# =============================================================== 20 Economics
chapter('Economics', 'Economics records costs and revenue and calculates gross margin. Tabs: Actuals, Expenses, Revenue, Scenario planner and Cost calculators.')
section('Expenses and revenue')
p('Record ' + ui('Expenses') + ' (category, amount, currency, date, farm, field or allocation) and ' + ui('Revenue') + ' (crop, '
  'quantity, price, buyer). Totals are kept per currency; CLIS never converts between currencies.')
section('Actuals')
p('The ' + ui('Actuals') + ' tab shows costs, revenue and gross margin by farm, field and crop, per hectare and in total.')
section('Scenario planner')
p('Build scenarios with a ' + ui('Name') + ', ' + ui('Area') + ', expected ' + ui('Yield') + ' and ' + ui('Price') + ' and costs. '
  'Add several scenarios and select ' + ui('Compare') + ' to see revenue, cost, gross margin, break-even yield and break-even price side by side. '
  + ui('Remove last') + ' removes the last scenario.')
section('Cost calculators')
p('Two calculators help estimate common cost items: ' + ui('Seed cost') + ' (from plant population, seed weight and price) and '
  + ui('Irrigation pumping energy cost') + ' (from flow, head, pump efficiency, hours and energy price). Each shows its formula. '
  'Lighting energy for vertical farms is calculated in the Vertical farms tab (chapter 14).')

# =============================================================== 21 AI
chapter('AI intelligence',
        'AI intelligence runs on the local server without internet access. It suggests; qualified people decide.')
callout('important', 'Every AI result is stored as a pending recommendation for professional review. It never changes approved '
        'layouts, allocations or schedules, and AI irrigation advice never operates equipment.')
section('What every result shows')
bullets([
    '<b>The suggestion</b>, for example a suitability class or a yield figure;',
    '<b>uncertainty</b>, as a range or confidence level;',
    '<b>an explanation</b> of the main factors behind the result; and',
    '<b>the model version</b> that produced it.',
])
section('Tabs')
table(['Tab', 'What it does', 'Main inputs'], [
    ['Crop suitability', 'Ranks crops for a field or set of conditions', 'Field, or ' + ui('Soil pH') + ', ' + ui('Soil texture') + ', ' + ui('Soil EC') + ', ' + ui('Annual rainfall') + ', ' + ui('Mean growing-season temperature') + ', ' + ui('Absolute minimum temperature') + ', ' + ui('Frost risk') + ', ' + ui('Irrigation available')],
    ['Yield prediction', 'Predicts yield with a range', ui('Allocation') + ' or ' + ui('Crop') + ', ' + ui('Variety') + ', ' + ui('Area') + ', ' + ui('Plant population') + ', ' + ui('Planting date') + ', ' + ui('Fertiliser level') + ', ' + ui('Water supply')],
    ['Irrigation', 'Suggests irrigation amount and interval', ui('Crop') + ', ' + ui('Days after planting') + ', ' + ui('Available water') + ', ' + ui('ET0 (blank = farm climate records)')],
    ['Rotation', 'Suggests next crops in a rotation', ui('Field (previous crops from its history)') + ' or ' + ui('Previous crops (codes, oldest first)') + ', ' + ui('Seasons in the cycle')],
    ['Allocation optimiser', 'Proposes how to share fields between crops', 'Fields, candidate crops, ' + ui('Method') + ', constraints'],
    ['Review queue', 'Pending results to accept or reject', '-'],
    ['History', 'All past results and decisions', '-'],
    ['Models', 'Model versions and their status', '-'],
], widths=[1.1, 1.5, 3])
p('Tick ' + ui("Override the field's records with the values below") + ' to test "what if" conditions without changing the field.')
section('Reviewing a recommendation')
steps([
    'Open ' + ui('Review queue') + '.',
    'Read the suggestion, uncertainty and explanation. Compare with your own knowledge of the field.',
    'Select ' + ui('Approve') + ' or ' + ui('Reject') + ' and add a comment. This needs the AI approve permission.',
    'Approving does not change any plan. Make the change yourself in the relevant module. For an approved allocation optimiser result, a user who may create allocations can select ' + ui('Apply…') + ' to create the proposed allocations as new planned allocations, which then follow the normal allocation lifecycle.',
])
section('Model versions')
p('The ' + ui('Models') + ' tab lists each model and version with its training date, accuracy figures and status. Researchers with '
  'the model management permission can register and activate new versions. Results always record the version used, and earlier '
  'results are never re-labelled when a new version is activated.')

# =============================================================== 22 Reports
chapter('Reports', 'Reports gives 23 standard reports. Each can be viewed on screen, printed or saved as PDF from the browser, or exported.')
section('Running a report')
steps([
    'Open ' + path('Reports & analytics') + ' and choose the report.',
    'Set the filters (farm, period and so on).',
    'Select ' + ui('View / print') + ' to show the report. Use the browser\'s print dialog (Ctrl+P) to print it or save it as PDF.',
    'Or export it as CSV or Excel. Exports are recorded in the audit log.',
])
section('Available reports')
reps = [('Farms', 'Farm register with areas and ownership'), ('Fields', 'Fields with areas, usable area and status'),
        ('Crop distribution', 'Area per crop by farm and season'), ('Plant population', 'Plants and densities per allocation'),
        ('Soil', 'Latest soil tests per field'), ('Yield', 'Actual yields (and, labelled separately, predictions)'),
        ('Climate', 'Monthly climate summary per station'), ('Irrigation', 'Zones, schedules and water use'),
        ('Fertiliser', 'Plans and applications'), ('Greenhouse', 'Greenhouse structures and capacity'),
        ('Harvest', 'Harvest events and quantities'), ('Economics', 'Costs, revenue and gross margin'),
        ('Rotation', 'Rotation plans and checks'), ('Farm performance', 'Key indicators per farm'),
        ('Organisation', 'Organisation activity summary'), ('Land utilisation', 'Cropping intensity by year and field'),
        ('Land parcels', 'Parcels with areas and terrain'), ('Intercropping', 'Intercropping combinations'),
        ('Hydroponics', 'Hydroponic systems and cycles'), ('Vertical farming', 'Vertical farm capacity and cycles'),
        ('Production', 'Production batches'), ('Costs', 'Expenses by category'), ('AI recommendations', 'AI results and review decisions')]
table(['Report', 'Content'], [[a, b] for a, b in reps], widths=[1.2, 3])
callout('note', 'A report only includes the farms and modules you have permission to view.')

# =============================================================== 23 Administration
chapter('Administration', 'Administration is for organisation administrators, super administrators and auditors. Tabs appear according to your permissions.')
section('Audit log')
p('The ' + ui('Audit log') + ' lists every recorded action: sign-ins and failed sign-ins, creation, changes (with values before and '
  'after), deletions, approvals, imports and exports. Filter by user, action, record type and date. The audit log cannot be edited.')
section('Users')
steps([
    'Open ' + path('Administration', 'Users') + ' and select ' + ui('Add user') + '.',
    'Enter the ' + ui('Username') + ', ' + ui('Full name') + ', ' + ui('Email') + ' and ' + ui('Category') + '.',
    'Choose one or more ' + ui('Roles') + '.',
    'Enter a ' + ui('Temporary password') + ' and select ' + ui('Create') + '. Give the password to the user in person; they must change it at first sign-in.',
])
p('From the user list you can edit details, change roles, deactivate a user (they can no longer sign in; their history is kept) and '
  'reset a password. A reset password must also be changed at next sign-in.')
section('Roles and permissions')
p('The ' + ui('Roles & permissions') + ' tab lists ' + ui('system') + ' roles (the twelve standard roles) and ' + ui('organisation') +
  ' roles created by your organisation. To create a role, enter its ' + ui('Code') + ', ' + ui('Name') + ' and ' + ui('Description') +
  ', then tick permissions in the module-by-action grid.')
callout('important', 'Nobody can grant a permission they do not hold themselves. System roles can only be changed by a super administrator.')
section('Sessions')
p('The ' + ui('Sessions') + ' tab lists active sessions in the organisation with the ' + ui('User') + ', ' + ui('Signed in (UTC)') +
  ', ' + ui('Expires (UTC)') + ' and ' + ui('Browser') + '. Sign out a session to end it immediately, for example for a lost laptop.')
section('Organisation and branches')
p('The ' + ui('Organisation') + ' tab holds your organisation\'s name, contact details and ' + ui('Default units') + ', and shows activity '
  'statistics. Super administrators can create and edit organisations. The ' + ui('Branches') + ' tab manages branches; farms can be '
  'assigned to a ' + ui('Branch') + '.')
section('Backups')
p('The ' + ui('Backups') + ' tab lists backups made on the server with their date, ' + ui('Size') + ', ' + ui('Contents') + ' and whether they are '
  + ui('Encrypted') + '. A warning appears when the newest backup is too old, or when a backup has ' + ui('no database dump') + ' or '
  + ui('no checksums') + '.')
callout('caution', 'Backups are created and restored by the system administrator with the backup scripts on the server. Store the '
        'encryption key separately from the backups; without it an encrypted backup cannot be restored.')

# =============================================================== 24 Profile
chapter('My profile', 'Open My profile from the profile icon at the top right.')
section('Profile details')
p('Edit your ' + ui('Full name') + ', ' + ui('Email') + ', ' + ui('Language code') + ' and ' + ui('Units') + ', then select ' + ui('Save profile') + '.')
section('Changing your password')
p('Enter the current password, the ' + ui('New password') + ' (at least 10 characters) and ' + ui('Repeat new password') + ', then select '
  + ui('Change password') + '. All your other sessions are signed out automatically; the session you are using stays signed in.')
section('Your sessions')
p('The list shows every computer or browser where you are signed in. ' + ui('this session') + ' marks the one you are using. '
  'Select ' + ui('Sign out') + ' next to any other session to end it.')

# =============================================================== Appendix: import/export
chapter('Import and export reference', 'A summary of all file formats CLIS reads and writes.', appendix='A')
table(['Where', 'Import', 'Export'], [
    ['GIS map layers', 'GeoJSON, KML, KMZ, zipped shapefile, GeoTIFF', 'GeoJSON, KML'],
    ['Land, terrain & plots', 'GeoTIFF elevation model', '-'],
    ['2D / 3D layouts', '-', 'SVG, PNG, print / PDF'],
    ['Climate', 'CSV text, .xlsx (first sheet)', 'Through reports'],
    ['Farms & fields', 'Photos (validated image files)', '-'],
    ['Reports & analytics', '-', 'CSV, Excel, print / PDF'],
    ['Nutrient solution', '-', 'Printed mixing sheet'],
], widths=[1.2, 2, 1.6])
sub('Rules for all imports')
bullets([
    'The whole file is validated before anything is saved. If anything is wrong, nothing is saved and the problems are listed.',
    'File type is checked from the contents, not just the extension. Files that are too large are rejected.',
    'KML files that refer to external entities are rejected for security.',
    'Every import and export is recorded in the audit log, with the user and the file name.',
])

# =============================================================== Appendix: Troubleshooting
chapter('Troubleshooting and FAQ', appendix='B')
faq = [
    ('A menu item or button described in this guide is missing.', 'Your role does not include that permission. Ask your administrator.'),
    ('I am sent to My profile whenever I open a page.', 'Your password was set or reset by an administrator. Change it (section 24.2) and the other pages become available.'),
    ('I was signed out while working.', 'Your session expired (8 hours by default) or was ended by you or an administrator. Sign in again; saved work is not lost, but unsaved form entries are.'),
    ('"Invalid CSRF token" or "session expired" message.', 'Reload the page. If it continues, sign out and in again. Do not use CLIS in two different user accounts in the same browser at once.'),
    ('The map is blank or has no background.', 'CLIS has no online base map. Import imagery as a GeoTIFF in Map layers, or zoom to the farm using the farm boundary.'),
    ('My import was rejected.', 'Read the list of problems: each one names the row or feature and the rule. Fix the file and import again. Nothing was saved.'),
    ('A GeoTIFF cannot be read.', 'BigTIFF, JPEG-compressed and rotated GeoTIFFs are not supported. Export a plain (uncompressed or LZW/Deflate) GeoTIFF from your GIS.'),
    ('I cannot save an allocation because the area is too large.', 'The area exceeds the usable area of the field minus active allocations. Reduce the area, or finish or cancel another allocation.'),
    ('My approved layout went back to Draft.', 'Saving changes to an approved layout creates a new draft version. The approved version is still in the version list.'),
    ('I cannot delete a recipe or schedule.', 'Only drafts can be deleted. Archive approved items instead.'),
    ('The AI result was not applied to my plan.', 'This is by design. AI results are recommendations. After approval, make the change yourself, or use Apply… for an allocation optimiser result.'),
    ('Excel dates import wrongly.', 'Use the 1900 date system (Excel default on Windows) or write dates as text YYYY-MM-DD.'),
    ('Figures look different from a colleague\'s.', 'Check the metric / imperial switch. Data is the same; only the units shown differ.'),
]
table(['Problem', 'What to do'], [[a, b] for a, b in faq], widths=[1.6, 3])
p('If a problem remains, note the time, the page and the message shown, and contact your system administrator. The audit log and '
  'server logs help them find the cause.')

# =============================================================== Appendix: Glossary
chapter('Glossary', appendix='C')
gl = [
    ('Allocation', 'Assignment of a crop and variety to a field or plot for a season.'),
    ('Approval', 'Recorded decision by an authorised user that a plan, layout, recipe or recommendation may be used.'),
    ('Audit log', 'Permanent record of actions in the system.'),
    ('Christiansen factor (F)', 'Factor that reduces friction loss in a pipe with many evenly spaced outlets.'),
    ('CRS', 'Coordinate reference system, for example WGS 84 (EPSG:4326) or a UTM zone.'),
    ('DEM', 'Digital elevation model: a raster of ground heights.'),
    ('DLI', 'Daily light integral: the amount of photosynthetic light received per day (mol/m²/day).'),
    ('EC', 'Electrical conductivity, a measure of dissolved salts in soil or nutrient solution (mS/cm or dS/m).'),
    ('ET0', 'Reference evapotranspiration: water use of a reference grass surface (mm/day).'),
    ('FAO-56', 'FAO publication giving crop coefficients and the method for crop water requirements.'),
    ('GDD', 'Growing degree days: heat accumulated above a base temperature.'),
    ('GeoJSON / KML / KMZ', 'Common file formats for map features.'),
    ('GeoTIFF', 'Image file with geographic coordinates, used for imagery and elevation.'),
    ('Gross margin', 'Revenue minus variable costs.'),
    ('Hargreaves', 'Method of estimating ET0 from temperature and latitude.'),
    ('Hazen-Williams', 'Equation for friction loss in water pipes.'),
    ('Kc', 'Crop coefficient: crop water use relative to ET0 at a growth stage.'),
    ('Parcel', 'Legal or cadastral unit of land.'),
    ('Permission', 'A module and action, for example layouts.approve, that a role may perform.'),
    ('Plot', 'Subdivision of a field.'),
    ('Role', 'A named set of permissions given to users.'),
    ('Session', 'A period of signed-in use in one browser.'),
    ('UTM', 'Universal Transverse Mercator: map projection in 6° zones measured in metres.'),
    ('Version', 'A saved state of a layout, boundary or design. Earlier versions are kept.'),
]
table(['Term', 'Meaning'], [[a, b] for a, b in gl], widths=[1.2, 3.4])

# ---------------------------------------------------------------- build
out = sys.argv[1]
doc = GuideDoc(out)
doc.multiBuild(story)
print('ok', out)
