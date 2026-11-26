import os
import sqlite3
import docx
from docx.shared import Pt, Inches, RGBColor
from docx.enum.text import WD_ALIGN_PARAGRAPH
from docx.enum.table import WD_TABLE_ALIGNMENT
from docx.oxml import OxmlElement, parse_xml
from docx.oxml.ns import nsdecls, qn

BASE_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
TEMPLATE_PATH = os.path.join(BASE_DIR, "MidtermReport_2026.docx")
OUTPUT_PATH = os.path.join(BASE_DIR, "MidtermReport_2026.docx")
DB_PATH = os.path.join(BASE_DIR, "data", "everleaf.sqlite")
SEED_SQL_PATH = os.path.join(BASE_DIR, "data", "everleaf_seed.sql")


def set_cell_shading(cell, fill_hex):
    shading = parse_xml(f'<w:shd {nsdecls("w")} w:fill="{fill_hex}"/>')
    cell._tc.get_or_add_tcPr().append(shading)


def set_cell_margins(cell, top=80, bottom=80, left=120, right=120):
    tcPr = cell._tc.get_or_add_tcPr()
    tcMar = OxmlElement("w:tcMar")
    for m, val in [("top", top), ("bottom", bottom), ("left", left), ("right", right)]:
        node = OxmlElement(f"w:{m}")
        node.set(qn("w:w"), str(val))
        node.set(qn("w:type"), "dxa")
        tcMar.append(node)
    tcPr.append(tcMar)


def set_table_borders(table, color="CBD5E1", sz="4"):
    tblPr = table._tbl.tblPr
    borders = parse_xml(
        f'<w:tblBorders {nsdecls("w")}>'
        f'<w:top w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:bottom w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:left w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:right w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:insideH w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f'<w:insideV w:val="single" w:sz="{sz}" w:space="0" w:color="{color}"/>'
        f"</w:tblBorders>"
    )
    tblPr.append(borders)


def add_heading_block(doc, title, subtitle):
    p_title = doc.add_paragraph()
    p_title.paragraph_format.space_before = Pt(14)
    p_title.paragraph_format.space_after = Pt(2)
    p_title.paragraph_format.keep_with_next = True
    r_title = p_title.add_run(title)
    r_title.bold = True
    r_title.font.name = "Times New Roman"
    r_title.font.size = Pt(14)
    r_title.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

    p_sub = doc.add_paragraph()
    p_sub.paragraph_format.space_before = Pt(0)
    p_sub.paragraph_format.space_after = Pt(6)
    p_sub.paragraph_format.keep_with_next = True
    r_sub = p_sub.add_run(subtitle)
    r_sub.italic = True
    r_sub.font.name = "Times New Roman"
    r_sub.font.size = Pt(11)
    r_sub.font.color.rgb = RGBColor(0x47, 0x55, 0x69)


def add_body_paragraph(doc, text, space_after=6):
    p = doc.add_paragraph()
    p.paragraph_format.space_before = Pt(2)
    p.paragraph_format.space_after = Pt(space_after)
    p.paragraph_format.line_spacing = 1.15
    r = p.add_run(text)
    r.font.name = "Times New Roman"
    r.font.size = Pt(11.5)
    r.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)
    return p


def add_code_block(doc, code_text):
    tbl = doc.add_table(rows=1, cols=1)
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    cell = tbl.cell(0, 0)
    set_cell_shading(cell, "F8FAFC")
    set_cell_margins(cell, top=100, bottom=100, left=140, right=140)
    set_table_borders(tbl, color="CBD5E1", sz="4")

    p = cell.paragraphs[0]
    p.paragraph_format.space_before = Pt(0)
    p.paragraph_format.space_after = Pt(0)
    p.paragraph_format.line_spacing = 1.08
    r = p.add_run(code_text.strip())
    r.font.name = "Consolas"
    r.font.size = Pt(8.5)
    r.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(6)


def add_styled_table(doc, headers, rows, font_size=9.5):
    tbl = doc.add_table(rows=len(rows) + 1, cols=len(headers))
    tbl.alignment = WD_TABLE_ALIGNMENT.CENTER
    set_table_borders(tbl, color="CBD5E1", sz="4")

    # Header row
    hdr_row = tbl.rows[0]
    trPr = hdr_row._tr.get_or_add_trPr()
    trPr.append(OxmlElement("w:tblHeader"))
    for idx, h in enumerate(headers):
        cell = hdr_row.cells[idx]
        set_cell_shading(cell, "1E293B")
        set_cell_margins(cell, top=80, bottom=80, left=90, right=90)
        p = cell.paragraphs[0]
        p.paragraph_format.space_before = Pt(0)
        p.paragraph_format.space_after = Pt(0)
        r = p.add_run(str(h))
        r.bold = True
        r.font.name = "Times New Roman"
        r.font.size = Pt(font_size)
        r.font.color.rgb = RGBColor(0xFF, 0xFF, 0xFF)

    # Data rows
    for r_idx, row_data in enumerate(rows):
        row = tbl.rows[r_idx + 1]
        trPr = row._tr.get_or_add_trPr()
        trPr.append(OxmlElement("w:cantSplit"))
        bg = "F8FAFC" if r_idx % 2 == 1 else "FFFFFF"
        for c_idx, val in enumerate(row_data):
            cell = row.cells[c_idx]
            set_cell_shading(cell, bg)
            set_cell_margins(cell, top=60, bottom=60, left=90, right=90)
            p = cell.paragraphs[0]
            p.paragraph_format.space_before = Pt(0)
            p.paragraph_format.space_after = Pt(0)
            r = p.add_run(str(val) if val is not None else "NULL")
            r.font.name = "Times New Roman"
            r.font.size = Pt(font_size)
            r.font.color.rgb = RGBColor(0x1E, 0x29, 0x3B)

    sp = doc.add_paragraph()
    sp.paragraph_format.space_before = Pt(0)
    sp.paragraph_format.space_after = Pt(8)


def main():
    doc = docx.Document(TEMPLATE_PATH)

    # 1. Keep paragraphs 0..3 (RVCE Header) intact and fill Table 0 (Title & Team)
    t0 = doc.tables[0]

    # Row 0: TITLE (merged across cols 0..2)
    title_cell = t0.rows[0].cells[0]
    for p in title_cell.paragraphs[1:]:
        p._element.getparent().remove(p._element)
    p0 = title_cell.paragraphs[0]
    p0.text = ""
    p0.alignment = WD_ALIGN_PARAGRAPH.CENTER
    r0 = p0.add_run("EverLeafDB: Urban Tree Lifecycle Management with Spatial & Vector Similarity Search")
    r0.bold = True
    r0.font.name = "Times New Roman"
    r0.font.size = Pt(12)

    # Team rows: keep "TEAM" in col 0, populate USN & Name placeholders cleanly
    team_entries = [
        ("1RV24IS___", "Karthik K P"),
        ("1RV24IS___", "[Team Member 2]"),
        ("1RV24IS___", "[Team Member 3]"),
    ]
    for idx, (usn, name) in enumerate(team_entries, start=1):
        c_usn = t0.rows[idx].cells[1]
        c_name = t0.rows[idx].cells[2]
        for cell, val in [(c_usn, usn), (c_name, name)]:
            p = cell.paragraphs[0]
            p.text = ""
            r = p.add_run(val)
            r.font.name = "Times New Roman"
            r.font.size = Pt(11.5)

    # 2. Remove all paragraphs after P[3] (the blank placeholder headings & red instructions)
    for p in list(doc.paragraphs[4:]):
        p._element.getparent().remove(p._element)

    # Connect to live SQLite database
    conn = sqlite3.connect(DB_PATH)
    cur = conn.cursor()

    # -------------------------------------------------------------------------
    # SECTION 1: Tables created details
    # -------------------------------------------------------------------------
    add_heading_block(doc, "Tables created details", "(List of all tables that you have created)")
    add_body_paragraph(
        doc,
        "The EverLeafDB schema is normalized to Third Normal Form (3NF) and comprises 14 relational tables "
        "governing botanical taxonomy, municipal ward boundaries, geo-tagged urban trees, field inspections, "
        "CLIP image embeddings, clinical diagnoses, treatment protocols, crew work orders, automated risk alerts, "
        "citizen hazard reports, RBAC users, and an immutable audit trail."
    )

    table_descriptions = [
        ("species", "species_id", "Botanical taxonomy, lifespan, growth rate, carbon sequestration & native status"),
        ("wards", "ward_id", "Municipal administrative zones, area (sq km), canopy cover % & assigned inspector"),
        ("trees", "tree_id", "Core geo-tagged tree inventory (lat/lng, DBH, height, health status, condition score)"),
        ("diseases", "disease_id", "Pathology catalog with pathogen type, severity, mortality risk & treatment"),
        ("treatments", "treatment_id", "Standardized arboricultural protocols, unit costs & cure windows"),
        ("users", "user_id", "Role-based system operators (arborist, inspector, supervisor, dispatcher)"),
        ("inspections", "inspection_id", "Field clinical assessments (crown vigor, bark condition, structural defects)"),
        ("inspection_images", "image_id", "Pathology specimen images paired with 512-dim CLIP feature embeddings"),
        ("diagnoses", "diagnosis_id", "Confirmed pathology diagnoses linking inspections, diseases & similarity scores"),
        ("treatment_records", "record_id", "Historical intervention outcomes (SUCCESSFUL / MONITORING / FAILED) & costs"),
        ("work_orders", "work_order_id", "Field crew dispatch orders with priority (P1-P3), vehicle & SLA dates"),
        ("alerts", "alert_id", "Automated critical outbreak alerts triggered by severe pathogen detections"),
        ("citizen_reports", "report_id", "Public hazard submissions with coordinates, photos & triage status"),
        ("audit_log", "log_id", "Immutable DML audit trail capturing INSERT/UPDATE/DELETE operations"),
    ]

    summary_rows = []
    for i, (tname, pk, desc) in enumerate(table_descriptions, start=1):
        cur.execute(f"SELECT COUNT(*) FROM {tname}")
        cnt = cur.fetchone()[0]
        summary_rows.append([i, tname, pk, desc, cnt])

    add_styled_table(
        doc,
        ["#", "Table Name", "Primary Key", "Domain / Description", "Rows"],
        summary_rows,
        font_size=9.5,
    )

    # -------------------------------------------------------------------------
    # SECTION 2: Table creation Queries
    # -------------------------------------------------------------------------
    add_heading_block(doc, "Table creation Queries", "(For all the tables)")
    add_body_paragraph(
        doc,
        "The following SQL Data Definition Language (DDL) statements define all 14 tables, primary/foreign key "
        "referential integrity constraints, CHECK constraints, and B-Tree performance indexes:"
    )

    cur.execute(
        "SELECT name, sql FROM sqlite_master WHERE type='table' AND name != 'sqlite_sequence' ORDER BY rowid"
    )
    ddl_tables = cur.fetchall()
    cur.execute("SELECT sql FROM sqlite_master WHERE type='index' AND sql IS NOT NULL")
    ddl_indexes = [row[0] + ";" for row in cur.fetchall()]

    # Group DDL in clean readable chunks (2-3 tables per block or one clean combined block per group)
    ddl_text_part1 = "\n\n".join(sql.strip() + ";" for _, sql in ddl_tables[:7])
    ddl_text_part2 = "\n\n".join(sql.strip() + ";" for _, sql in ddl_tables[7:])
    ddl_indexes_text = "\n".join(ddl_indexes)

    add_code_block(doc, ddl_text_part1)
    add_code_block(doc, ddl_text_part2)
    add_body_paragraph(doc, "Performance Indexes:", space_after=2)
    add_code_block(doc, ddl_indexes_text)

    # -------------------------------------------------------------------------
    # SECTION 3: Table Population Queries
    # -------------------------------------------------------------------------
    add_heading_block(doc, "Table Population Queries", "(For at least 3 tables)")
    add_body_paragraph(
        doc,
        "Representative SQL INSERT statements used to populate core tables (species, wards, diseases, "
        "treatments, trees, and citizen_reports). The complete seed dataset populates 120 geo-tagged trees "
        "and 120 clinical inspections across 10 Bengaluru municipal wards."
    )

    with open(SEED_SQL_PATH, "r", encoding="utf-8") as f:
        seed_lines = f.readlines()

    target_tables = ["species", "wards", "diseases", "treatments", "trees", "citizen_reports"]
    for tname in target_tables:
        prefix = f"INSERT INTO {tname} "
        matched = [line.strip() for line in seed_lines if line.startswith(prefix)]
        sample = matched[:4]
        p_lbl = doc.add_paragraph()
        p_lbl.paragraph_format.space_before = Pt(4)
        p_lbl.paragraph_format.space_after = Pt(2)
        p_lbl.paragraph_format.keep_with_next = True
        r_lbl = p_lbl.add_run(f"Populating '{tname}' ({len(matched)} total records; showing first {len(sample)}):")
        r_lbl.bold = True
        r_lbl.font.name = "Times New Roman"
        r_lbl.font.size = Pt(10.5)
        add_code_block(doc, "\n".join(sample))

    # -------------------------------------------------------------------------
    # SECTION 4: Query execution for data retrieval required for your project
    # -------------------------------------------------------------------------
    add_heading_block(
        doc,
        "Query execution for data retrieval required for your project",
        "(At least 5 queries)"
    )
    add_body_paragraph(
        doc,
        "The following 7 SQL queries demonstrate relational joins, aggregations, clinical pathology triage, "
        "treatment ROI analysis, geospatial proximity filtering, crew dispatch prioritization, and civic "
        "hazard tracking, along with actual executed results from the EverLeafDB database."
    )

    queries = [
        (
            "Query 1: High-Risk & Critical Tree Inventory (3-Way Relational Join)",
            "Retrieves all CRITICAL and DISEASED specimens joined with botanical species and municipal ward metadata.",
            """SELECT t.tag_number, s.common_name AS species, w.name AS ward,
       t.dbh_cm, t.health_status, t.condition_score
FROM trees t
JOIN species s ON t.species_id = s.species_id
JOIN wards w ON t.ward_id = w.ward_id
WHERE t.health_status IN ('CRITICAL', 'DISEASED')
ORDER BY t.condition_score ASC, t.dbh_cm DESC
LIMIT 8;"""
        ),
        (
            "Query 2: Municipal Ward Canopy Health & Risk Aggregation (GROUP BY)",
            "Computes specimen counts, critical tree counts, and average condition scores across municipal wards.",
            """SELECT w.name AS ward_name, w.zone,
       COUNT(t.tree_id) AS sampled_trees,
       SUM(CASE WHEN t.health_status = 'CRITICAL' THEN 1 ELSE 0 END) AS critical_count,
       ROUND(AVG(t.condition_score), 2) AS avg_condition
FROM wards w
JOIN trees t ON w.ward_id = t.ward_id
GROUP BY w.ward_id, w.name, w.zone
ORDER BY critical_count DESC, avg_condition ASC;"""
        ),
        (
            "Query 3: Clinical Pathology Diagnoses & Vector Confidence",
            "Joins inspections, diagnoses, diseases, and trees to audit confirmed high-severity pathogen detections.",
            """SELECT t.tag_number, d.common_name AS disease, d.severity,
       ROUND(dg.similarity_score * 100, 1) AS match_pct,
       d.recommended_treatment
FROM diagnoses dg
JOIN inspections i ON dg.inspection_id = i.inspection_id
JOIN trees t ON i.tree_id = t.tree_id
JOIN diseases d ON dg.disease_id = d.disease_id
WHERE d.severity = 'CRITICAL'
ORDER BY dg.similarity_score DESC
LIMIT 6;"""
        ),
        (
            "Query 4: Treatment Protocol Efficacy & Cost ROI Analysis",
            "Evaluates historical treatment outcomes and average intervention expenditure per protocol.",
            """SELECT tr_meta.name AS protocol, tr_meta.treatment_type,
       COUNT(tr.record_id) AS cases_treated,
       SUM(CASE WHEN tr.outcome_status = 'SUCCESSFUL' THEN 1 ELSE 0 END) AS cured_cases,
       ROUND(AVG(tr.cost_usd), 2) AS avg_cost_usd
FROM treatment_records tr
JOIN treatments tr_meta ON tr.treatment_id = tr_meta.treatment_id
GROUP BY tr_meta.treatment_id, tr_meta.name, tr_meta.treatment_type
ORDER BY cases_treated DESC
LIMIT 6;"""
        ),
        (
            "Query 5: Spatial Proximity Search Around Cubbon Park Epicenter",
            "Identifies trees nearest to the Cubbon Park Heritage epicenter (12.9763 N, 77.5929 E) using coordinate distance.",
            """SELECT t.tag_number, s.common_name AS species, t.health_status,
       ROUND(t.latitude, 4) AS lat, ROUND(t.longitude, 4) AS lng,
       ROUND(((t.latitude - 12.9763) * (t.latitude - 12.9763) +
              (t.longitude - 77.5929) * (t.longitude - 77.5929)) * 111320 * 111320, 0) AS dist_sq_proxy
FROM trees t
JOIN species s ON t.species_id = s.species_id
WHERE t.ward_id = 'ward_03'
ORDER BY dist_sq_proxy ASC
LIMIT 6;"""
        ),
        (
            "Query 6: P1 Emergency Crew Dispatch & Work Order Queue",
            "Lists active P1 emergency work orders requiring immediate arborist crew deployment.",
            """SELECT wo.work_order_id, t.tag_number, w.name AS ward,
       wo.priority, wo.status, wo.crew_lead, wo.target_completion_date
FROM work_orders wo
JOIN trees t ON wo.tree_id = t.tree_id
JOIN wards w ON wo.ward_id = w.ward_id
WHERE wo.priority = 'P1_EMERGENCY'
ORDER BY wo.created_at DESC
LIMIT 6;"""
        ),
        (
            "Query 7: Citizen Hazard Reports & Triage Status",
            "Retrieves public hazard reports linked to municipal wards for supervisor triage and resolution tracking.",
            """SELECT cr.report_id, cr.reporter_name, w.name AS ward,
       cr.hazard_category, cr.status, cr.submitted_at
FROM citizen_reports cr
JOIN wards w ON cr.ward_id = w.ward_id
ORDER BY cr.submitted_at DESC;"""
        ),
    ]

    for q_title, q_desc, q_sql in queries:
        p_qt = doc.add_paragraph()
        p_qt.paragraph_format.space_before = Pt(8)
        p_qt.paragraph_format.space_after = Pt(2)
        p_qt.paragraph_format.keep_with_next = True
        r_qt = p_qt.add_run(q_title)
        r_qt.bold = True
        r_qt.font.name = "Times New Roman"
        r_qt.font.size = Pt(11.5)
        r_qt.font.color.rgb = RGBColor(0x0F, 0x17, 0x2A)

        add_body_paragraph(doc, q_desc, space_after=4)
        add_code_block(doc, q_sql)

        cur.execute(q_sql)
        headers = [d[0] for d in cur.description]
        rows = cur.fetchall()
        add_styled_table(doc, headers, rows, font_size=8.8)

    conn.close()
    doc.save(OUTPUT_PATH)
    print(f"Successfully generated {OUTPUT_PATH}")


if __name__ == "__main__":
    main()
