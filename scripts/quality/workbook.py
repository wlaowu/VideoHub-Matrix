"""T04 only. Build and re-read a one-column XLSX in memory, without user files."""

from io import BytesIO
import json
import re
import sys
from xml.etree import ElementTree as ET
from zipfile import ZipFile, ZIP_DEFLATED

MAIN = "http://schemas.openxmlformats.org/spreadsheetml/2006/main"
DOC = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
PKG = "http://schemas.openxmlformats.org/package/2006/relationships"


def export(ids):
    data = BytesIO()
    sheet = ET.Element("worksheet", xmlns=MAIN)
    rows = ET.SubElement(sheet, "sheetData")
    for i, value in enumerate(ids, 1):
        if not isinstance(value, str) or not re.fullmatch("[0-9]+", value):
            raise ValueError("Expected decimal text")
        row = ET.SubElement(rows, "row", r=str(i))
        cell = ET.SubElement(row, "c", r=f"A{i}", t="inlineStr")
        ET.SubElement(ET.SubElement(cell, "is"), "t").text = value
    with ZipFile(data, "w", ZIP_DEFLATED) as book:
        book.writestr("[Content_Types].xml", """
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
</Types>""")
        book.writestr("_rels/.rels", f"""
<Relationships xmlns="{PKG}">
  <Relationship Id="rId1" Type="{DOC}/officeDocument" Target="xl/workbook.xml"/>
</Relationships>""")
        book.writestr("xl/workbook.xml", f"""
<workbook xmlns="{MAIN}" xmlns:r="{DOC}">
  <sheets><sheet name="T04" sheetId="1" r:id="rId1"/></sheets>
</workbook>""")
        book.writestr("xl/_rels/workbook.xml.rels", f"""
<Relationships xmlns="{PKG}">
  <Relationship Id="rId1" Type="{DOC}/worksheet" Target="worksheets/sheet1.xml"/>
</Relationships>""")
        book.writestr("xl/worksheets/sheet1.xml", ET.tostring(sheet, encoding="utf-8"))
    return data


def read_ids(data):
    with ZipFile(data) as book:
        root = ET.fromstring(book.read("xl/worksheets/sheet1.xml"))
        result = []
        for i, cell in enumerate(root.iter(f"{{{MAIN}}}c"), 1):
            if cell.get("t") != "inlineStr" or cell.get("r") != f"A{i}":
                raise ValueError("Expected ordered text cells")
            result.append(cell.findtext(f"{{{MAIN}}}is/{{{MAIN}}}t"))
        return result


if __name__ == "__main__":
    json.dump(read_ids(export(json.load(sys.stdin))), sys.stdout)
