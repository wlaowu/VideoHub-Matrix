"""Export the two Matrix draw.io documents as editable PowerPoint decks."""

import base64
import json
import subprocess
from io import BytesIO
from pathlib import Path
from xml.etree import ElementTree as ET

from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.dml import MSO_LINE_DASH_STYLE
from pptx.enum.shapes import MSO_CONNECTOR, MSO_SHAPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.oxml.xmlchemy import OxmlElement
from pptx.util import Pt

ROOT = Path(__file__).resolve().parents[2]
WIDTH, HEIGHT = 1920, 1080


def px(value):
    return Pt(float(value) * 0.75)


def color(value):
    return RGBColor.from_string(value.strip("#").upper())


def style(cell):
    return dict(pair.split("=", 1) for pair in cell.get("style", "").split(";") if "=" in pair)


def load_icons(tabs):
    """Only logos are bitmaps. Rasterize each unique embedded SVG once."""
    keys = sorted({
        style(cell)["image"].split(",", 1)[1] for cell in tabs.iter("mxCell")
        if "image=data:" in cell.get("style", "")
    })
    if not keys:
        return {}
    converter = """
const sharp = require('./server/node_modules/sharp');
const svgs = JSON.parse(require('node:fs').readFileSync(0, 'utf8'));
Promise.all(svgs.map(async svg => (await sharp(Buffer.from(svg, 'base64'),{density:360})
 .resize(192,192,{fit:'contain',background:'#00000000'}).png().toBuffer()).toString('base64')))
 .then(result => process.stdout.write(JSON.stringify(result)));
"""
    encoded = subprocess.check_output(
        ["node", "-e", converter], cwd=ROOT, input=json.dumps(keys).encode()
    )
    return {key: base64.b64decode(data) for key, data in zip(keys, json.loads(encoded), strict=True)}


def text(shapes, x, y, w, h, value, size, tint, bold=False, align="left"):
    # Leave a few pixels for font substitution without changing the anchor.
    pad = min(6, x) if align != "left" else 0
    width = min(w + pad + (0 if align == "right" else 6), WIDTH - x + pad)
    box = shapes.add_textbox(px(x - pad), px(y), px(width), px(h))
    frame = box.text_frame
    frame.word_wrap = False
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.vertical_anchor = MSO_ANCHOR.MIDDLE
    frame.margin_left = frame.margin_top = frame.margin_right = frame.margin_bottom = 0
    par = frame.paragraphs[0]
    par.alignment = {"left": PP_ALIGN.LEFT, "center": PP_ALIGN.CENTER, "right": PP_ALIGN.RIGHT}[align]
    par.space_after = par.space_before = Pt(0)
    run = par.add_run()
    run.text = value
    run.font.name = "Microsoft YaHei"
    run.font.size = px(size)
    run.font.bold = bold
    run.font.color.rgb = color(tint)
    ea = OxmlElement("a:ea")
    ea.set("typeface", run.font.name)
    run._r.get_or_add_rPr().append(ea)


def stroke(shape, s):
    c = s.get("strokeColor", "none")
    if c == "none":
        shape.line.fill.background()
    else:
        shape.line.color.rgb = color(c)
        shape.line.width = px(s.get("strokeWidth", 1))
        if s.get("dashed") == "1":
            shape.line.dash_style = MSO_LINE_DASH_STYLE.DASH


def draw(shapes, cell, value, s, bounds, icons):
    if s.get("opacity") == "0":
        return
    args = [px(v) for v in bounds]
    first = cell.get("style", "").split(";", 1)[0]
    kind = s.get("shape", "rectangle" if "=" in first else first)
    if "image" in s:
        shapes.add_picture(BytesIO(icons[s["image"].split(",", 1)[1]]), *args)
        return
    if kind == "text":
        text(shapes, *bounds, value, s["fontSize"], s["fontColor"],
             s.get("fontStyle") == "1", s.get("align", "left"))
        return

    if kind == "ellipse":
        preset = MSO_SHAPE.OVAL
    elif kind == "rhombus":
        preset = MSO_SHAPE.DIAMOND
    elif kind in ("rectangle", ""):
        preset = MSO_SHAPE.ROUNDED_RECTANGLE if s.get("rounded") == "1" else MSO_SHAPE.RECTANGLE
    else:
        raise ValueError(f"不支持的图形 {kind}")
    shape = shapes.add_shape(preset, *args)
    if preset == MSO_SHAPE.ROUNDED_RECTANGLE:
        shape.adjustments[0] = min(0.5, float(s["arcSize"]) / (2 * min(bounds[2:])))
    shape.shadow.inherit = False
    if s.get("fillColor", "none") == "none":
        shape.fill.background()
    else:
        shape.fill.solid()
        shape.fill.fore_color.rgb = color(s["fillColor"])
    stroke(shape, s)


def check_bounds(x, y, w=0, h=0):
    if not (0 <= x <= x + w <= WIDTH and 0 <= y <= y + h <= HEIGHT):
        raise ValueError(f"图形或连线超出画布 {(x, y, w, h)}")


def wire(shapes, cell, s, coords, offset):
    def endpoint(ref, field):
        x, y, w, h = coords[cell.get(ref)]
        return x + float(s[field + "X"]) * w, y + float(s[field + "Y"]) * h

    points = [endpoint("source", "exit")]
    for p in cell.findall("mxGeometry/Array/mxPoint"):
        points.append((offset[0] + float(p.get("x")), offset[1] + float(p.get("y"))))
    points.append(endpoint("target", "entry"))
    points = [p for i, p in enumerate(points) if not i or p != points[i - 1]]
    for pt in points:
        check_bounds(*pt)
    for i, (a, b) in enumerate(zip(points, points[1:])):
        edge = shapes.add_connector(MSO_CONNECTOR.STRAIGHT, *map(px, a + b))
        stroke(edge, s)
        ends = (("headEnd", "startArrow", i == 0), ("tailEnd", "endArrow", i == len(points) - 2))
        for end, key, terminal in ends:
            if terminal and s[key] != "none":
                arrow = OxmlElement("a:" + end)
                arrow.set("type", "arrow" if s[key] == "open" else "triangle")
                edge.line._get_or_add_ln().append(arrow)


def diagram(shapes, model, offset, icons):
    # Resolve group coordinates before painting. The wire layer can precede both endpoints.
    children = {}
    coords = {}
    cells = model.findall("root/*")
    ids = {item.get("id") for item in cells}
    if "0" not in ids or not all(ids) or len(ids) != len(cells):
        raise ValueError("图页对象缺少编号或编号重复")
    for item in cells:
        cell = item if item.tag == "mxCell" else item.find("mxCell")
        if cell is None or (item.get("id") == "0" and cell.get("parent")):
            raise ValueError("无效的 draw.io 图层结构")
        children.setdefault(cell.get("parent"), []).append((item, cell))

    visited = {"0"}

    def layout(parent, ox, oy):
        for item, cell in children.get(parent, []):
            key = item.get("id")
            visited.add(key)
            if cell.get("vertex"):
                g = cell.find("mxGeometry")
                if g is None:
                    raise ValueError(f"对象 {key} 缺少图形坐标")
                x, y = ox + float(g.get("x", 0)), oy + float(g.get("y", 0))
                coords[key] = (x, y, float(g.attrib["width"]), float(g.attrib["height"]))
                check_bounds(*coords[key])
                layout(key, x, y)
            else:
                layout(key, ox, oy)

    def paint(parent, container):
        for item, cell in children.get(parent, []):
            s = style(cell)
            key = item.get("id")
            if cell.get("edge"):
                wire(container, cell, s, coords, offset)
            elif cell.get("style", "").startswith("group;"):
                group = container.add_group_shape()
                group.name = item.get("title", key)
                paint(key, group.shapes)
            elif cell.get("vertex"):
                value = item.get("label", cell.get("value", ""))
                draw(container, cell, value, s, coords[key], icons)
            else:
                paint(key, container)

    layout("0", *offset)
    if visited != ids or not coords:
        raise ValueError("图页为空或存在未挂接的图形或连线")
    paint("0", shapes)
    for ref in shapes._spTree.xpath(".//a:effectRef"):
        ref.set("idx", "0")


def export(source, target, title, *, atlas=False):
    tabs = ET.parse(source / "VideoHub-Matrix-3.0.drawio").getroot()
    notes = json.loads((source / "讲解.json").read_text(encoding="utf8"))
    license_note = (source / "图标许可.txt").read_text(encoding="utf8")
    if not notes or len(tabs) != len(notes) or len({tab.get("id") for tab in tabs}) != len(tabs):
        raise ValueError("图页编号重复，或源图与讲稿页数不符")

    deck = Presentation()
    deck.slide_width, deck.slide_height = px(WIDTH), px(HEIGHT)
    deck.core_properties.title = title
    deck.core_properties.author = "VideoHub Matrix"
    deck.core_properties.comments = "SVG Logos / Simple Icons (CC0), Lucide (ISC). See slide 1 notes."
    icons = load_icons(tabs)
    # The 03 source includes its own master. Only the 05 atlas needs separate headings.
    offset, canvas = ((60, 126), (1800, 860)) if atlas else ((0, 0), (WIDTH, HEIGHT))
    ink, muted, blue = "#102641", "#526882", "#1A5BD5"
    for i, (tab, note) in enumerate(zip(tabs, notes, strict=True), 1):
        if not tab.get("id") or tab.get("id") != note["id"] or len(note["notes"]) != 4:
            raise ValueError(f"第 {i} 页图页编号、顺序或讲稿步骤错误")
        model = tab.find("mxGraphModel")
        if model is None or (int(model.get("pageWidth", 0)), int(model.get("pageHeight", 0))) != canvas:
            raise ValueError(f"第 {i} 页需使用未压缩的 {canvas} 画布")
        slide = deck.slides.add_slide(deck.slide_layouts[6])
        shapes = slide.shapes
        if atlas:
            text(shapes, 60, 15, 1390, 56, f'{i:02d}    {note["title"]}', 36, ink, True)
            text(shapes, 60, 73, 1760, 35, note["lead"], 20, muted)
            text(shapes, 1440, 25, 420, 43, f'VIDEOHUB   /   3.0      {i:02d}  /  {len(notes)}',
                 19, blue, True, "right")
        try:
            diagram(shapes, model, offset, icons)
        except (KeyError, ValueError) as exc:
            raise ValueError(f'第 {i} 页 {note["title"]} 导出失败，{exc}') from exc
        takeaway = "评审提问　" + note["check"]
        if atlas:
            text(shapes, 60, 1000, 148, 58, note["stage"], 19, blue, True)
            text(shapes, 224, 1000, 1636, 58, takeaway, min(20, 1560 / len(takeaway)), ink)
        script = "\n\n".join(f"{j}. {t}\n{s}" for j, (t, s) in enumerate(note["notes"], 1))
        script += "\n\n" + takeaway
        if i == 1:
            script += "\n\n图标许可\n" + license_note
        slide.notes_slide.notes_text_frame.text = note["title"] + "\n" + note["lead"] + "\n\n" + script

    deck.save(target)
    print(target, len(deck.slides))


if __name__ == "__main__":
    folder = ROOT / "docs/03-架构演示"
    export(folder / "源图", folder / "VideoHub-Matrix-3.0.pptx", "VideoHub Matrix 3.0 技术架构与业务流程")
