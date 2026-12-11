"""Rewrite Chapter 3 of rvce-reports/everleafdb.pdf to the v2 ER design and fix the table of contents.

Chapter 3 (old PDF pages 14-20) is re-typeset from scratch with the ER diagram and relational schema
drawn by build_er_pdf.py (Admin / Supervisor / Field_Inspector as separate entities). Everything else
in the report is kept; only TOC page numbers and one typo on page 6 are patched in place.
Run:  python scripts/fix_report_pdf.py   (writes rvce-reports/everleafdb.pdf, keeps a .bak copy)
"""
import os
import shutil
import sys

import pymupdf as fitz

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from build_er_pdf import REL, TABLES, draw_er, draw_schema  # noqa: E402

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PDF = os.path.join(ROOT, "rvce-reports", "everleafdb.pdf")
BAK = PDF + ".bak"
TMP = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "backups")
CH3_FIRST, CH3_LAST = 13, 19  # 0-based old pages of Chapter 3 (footer 9..15)
FOOTER_OFFSET = 5  # printed page number = pdf page index + 1 - 5

DESC = {
    "Classified_As": "Each botanical species classifies many individual trees",
    "Located_In": "Each ward contains many geo-referenced trees",
    "Susceptible_To": "A species is vulnerable to many diseases and a disease affects many species",
    "Undergoes": "A tree is inspected many times over its lifecycle",
    "Raises": "A tree can have many system-generated risk alerts",
    "Triggers": "An inspection that resembles severe confirmed cases raises alerts",
    "Has_Image": "An inspection holds many photos (leaf, bark, stem, root)",
    "Leads_To": "An inspection can lead to one or more diagnoses",
    "Identified_As": "A catalogued disease is referenced by many diagnoses",
    "Treated_By": "A diagnosis is treated by many treatments, each with start/end date and outcome",
    "Results_In": "A confirmed diagnosis results in maintenance work orders",
    "Conducts": "A field inspector carries out many inspections",
    "Assigned_To": "A field inspector is assigned many work orders",
    "Issues": "A supervisor issues many work orders",
    "Confirms": "A supervisor confirms diagnoses (final human decision)",
    "Oversees": "A supervisor oversees many wards and a ward can have many supervisors (assigned_at)",
    "Works_In": "A ward has many field inspectors; each inspector works in one ward",
    "Maintains": "The admin maintains the audit log of every data change",
}
FK_TARGET = {"species_id": "SPECIES", "ward_id": "WARD", "tree_id": "TREE", "inspection_id": "INSPECTION",
             "disease_id": "DISEASE", "diagnosis_id": "DIAGNOSIS", "treatment_id": "TREATMENT",
             "inspector_id": "FIELD_INSPECTOR", "assigned_to": "FIELD_INSPECTOR", "confirmed_by": "SUPERVISOR",
             "assigned_by": "SUPERVISOR", "supervisor_id": "SUPERVISOR", "admin_id": "ADMIN"}

CSS = """
body { font-family: Times; font-size: 12pt; line-height: 1.35; text-align: justify; }
h1 { font-size: 16pt; font-weight: bold; text-align: center; margin: 0 0 14pt 0; }
h2 { font-size: 14pt; font-weight: bold; margin: 12pt 0 6pt 0; }
h3 { font-size: 13pt; font-weight: bold; margin: 10pt 0 6pt 0; }
h4 { font-size: 12pt; font-weight: bold; font-style: italic; margin: 10pt 0 6pt 0; }
p { margin: 0 0 8pt 0; }
p.cap { text-align: center; font-style: italic; font-size: 11pt; margin-top: 4pt; }
p.code { font-family: monospace; font-size: 10pt; text-align: left; margin-left: 18pt; }
table { border-collapse: collapse; width: 100%; margin: 4pt 0 10pt 0; }
th { font-weight: bold; border-bottom: 1.2pt solid #333; }  /* no fill: Story paints th fills at wrong offsets */
th, td { border: 0.6pt solid #888; padding: 3pt 4pt; font-size: 9.5pt; text-align: left; vertical-align: top; }
ul { margin: 0 0 8pt 0; }
.brk { page-break-before: always; }
li { margin-bottom: 3pt; }
"""


def table(head, rows):
    h = "".join(f"<th>{c}</th>" for c in head)
    b = "".join("<tr>" + "".join(f"<td>{c}</td>" for c in r) + "</tr>" for r in rows)
    return f"<table><tr>{h}</tr>{b}</table>"


def relation_cell(cols):
    out = []
    for col, pk, fk in cols:
        c = f"<u>{col}</u>" if pk else col
        out.append(f"<i>{c}</i> (FK)" if fk else c)
    return ", ".join(out)


def chapter3_html():
    ent_names = ("Species, Ward, Admin, Supervisor, Field_Inspector, Tree, Inspection, Inspection_Image, "
                 "Disease, Diagnosis, Treatment, Work_Order, Alert and Audit_Log")
    rel_rows = [(lab, a, b, f"{ca} : {cb}", DESC[lab]) for lab, a, ca, b, cb, _, _ in REL]
    fk_rows = [(n, c, FK_TARGET[c]) for n, cols in TABLES for c, _, fk in cols if fk]
    half = (len(fk_rows) + 1) // 2
    fk_txt = [f"{n}.{c} → {t}" for n, c, t in fk_rows] + [""]
    fk_pairs = list(zip(fk_txt[:half], fk_txt[half:half * 2]))
    relations = [(n, relation_cell(cols)) for n, cols in TABLES]
    names = [n for n, _ in TABLES]
    fe_rows = [
        ("Login (/login)", "All users", "Two tabs: Citizen Portal and Authority &amp; Admin; role is chosen at sign-in"),
        ("Analytics dashboard (/analytics)", "Admin, Supervisor",
         "Ward health matrix, overdue inspections, open alerts and treatment success rates"),
        ("Tree map (/map)", "Admin, Supervisor, Field Inspector",
         "Leaflet map with ward polygons and trees coloured by health status"),
        ("Tree registry (/trees)", "Supervisor, Field Inspector",
         "Tree profile with inspection history, diagnoses, treatments and work orders"),
        ("New inspection (/inspections/new)", "Field Inspector",
         "Health scores, notes and photos of leaf, bark, stem and root"),
        ("Similarity search (/similarity)", "Field Inspector, Supervisor",
         "Upload a photo or text, get top-K similar past cases with score, filtered by species, ward or distance"),
        ("Alert triage (/alerts)", "Supervisor", "Review alerts: OPEN → UNDER_REVIEW → ACTIONED → RESOLVED"),
        ("Diagnosis &amp; dispatch", "Supervisor",
         "Confirm diagnosis, add treatment record and issue work order in one transaction"),
        ("Work orders (/work-orders)", "Supervisor, Field Inspector", "Kanban board of P1/P2/P3 work orders"),
        ("Citizen report (/report)", "Citizen", "Submit a geo-tagged hazard photo and track it by code"),
        ("Audit log (/admin/audit)", "Admin", "INSERT / UPDATE / DELETE history and database backups"),
    ]
    return f"""
<h1>CHAPTER 3<br/>DESIGN</h1>
<h2>3.1 E-R Diagram</h2>
<p>The Entity-Relationship model of EverLeafDB contains <b>14 entities</b>: {ent_names}. The three kinds of
staff are modelled as separate entities because they hold different attributes and take part in different
relationships: a Field_Inspector works in one ward and conducts inspections, a Supervisor oversees wards,
confirms diagnoses and issues work orders, and the Admin maintains the audit log. Tree is the central entity:
it belongs to one species, is located in one ward, undergoes many inspections and raises alerts. Each
inspection has many images, can lead to diagnoses and can trigger alerts. A supervisor-confirmed diagnosis is
treated by treatments and results in work orders, completing the lifecycle from planting to treatment. There
are three many-to-many relationships: Susceptible_To (Species–Disease), Treated_By (Diagnosis–Treatment) and
Oversees (Supervisor–Ward).</p>
<p style="text-align:center"><img src="er.png" style="width:468pt"/></p>
<p class="cap">Figure 3.1 — ER diagram of EverLeafDB</p>
<h4 class="brk">Entities and Relationships</h4>
{table(["Relationship", "Entity A", "Entity B", "Cardinality", "Description"], rel_rows)}
<h3 class="brk">3.1.1 Schema Representation</h3>
<p>The relational schema derived from the ER diagram is shown in Figure 3.2. Each strong entity becomes a
relation. Each 1:N relationship becomes a foreign key on the N side. Each M:N relationship becomes an
associative relation whose primary key is made of both foreign keys: Susceptible_To becomes
SPECIES_DISEASE_SUSCEPTIBILITY, Treated_By becomes TREATMENT_RECORD (with start_date, end_date and outcome)
and Oversees becomes SUPERVISOR_WARD (with assigned_at). Underlined attributes are primary keys and italic
attributes are foreign keys.</p>
<p style="text-align:center"><img src="schema.png" style="width:350pt"/></p>
<p class="cap">Figure 3.2 — Relational database schema</p>
<h4 class="brk">Relations of the Schema</h4>
{table(["Relation", "Attributes (<u>primary key</u>, <i>foreign key</i>)"], relations)}
<h4>Foreign Key Relationships</h4>
{table(["Foreign key → Parent table", "Foreign key → Parent table"], fk_pairs)}
<h2>3.2 Normalization</h2>
<p>Normalization removes data redundancy and the insertion, update and deletion anomalies it causes. The
EverLeafDB schema is normalized to Third Normal Form (3NF). The steps below start from a single
un-decomposed "tree inspection record", the way the data is kept in spreadsheets today.</p>
<p><b>Unnormalized Form (UNF):</b> one record holds the tree, its species, ward, inspector, supervisor,
photos, diagnosis and treatment:</p>
<p class="code">TreeRecord(tree_id, species_name, scientific_name, ward_name, ward_boundary, location,
inspector_name, inspector_email, supervisor_name, supervisor_zone, inspection_date, health_score,
{{image_file, body_part}}, disease_name, severity, treatment_name, treatment_cost, outcome)</p>
<p><b>First Normal Form (1NF):</b> every attribute must be atomic and there must be no repeating groups. The
repeating photo group {{image_file, body_part}} moves to INSPECTION_IMAGE, and each diagnosis–treatment pair
becomes its own row. Each image embedding is stored as one atomic vector value per photo.</p>
<p><b>Second Normal Form (2NF):</b> no non-key attribute may depend on only part of a composite key. In the
1NF relation keyed by (tree_id, inspection_id, disease_id, treatment_id) the partial dependencies are split
out:</p>
<ul>
<li>tree_id → species, ward, location, planting_date, height, girth, status → TREE</li>
<li>inspection_id → inspected_on, inspector_id, health_score, notes → INSPECTION</li>
<li>disease_id → name, category, severity_level → DISEASE</li>
<li>treatment_id → name, method, typical_duration, cost → TREATMENT</li>
<li>(diagnosis_id, treatment_id) → start_date, end_date, outcome → TREATMENT_RECORD</li>
</ul>
<p><b>Third Normal Form (3NF):</b> no non-key attribute may depend on another non-key attribute. The
transitive dependencies are removed:</p>
<ul>
<li>tree_id → species_id → common_name, scientific_name, typical_lifespan, growth_rate → SPECIES</li>
<li>tree_id → ward_id → name, boundary → WARD</li>
<li>inspection_id → inspector_id → name, email, ward_id → FIELD_INSPECTOR</li>
<li>diagnosis_id → confirmed_by → name, email, zone → SUPERVISOR</li>
<li>log_id → admin_id → name, email → ADMIN</li>
<li>The M:N relationships become SPECIES_DISEASE_SUSCEPTIBILITY, TREATMENT_RECORD and SUPERVISOR_WARD.</li>
</ul>
<h3>3.2.1 Schema After Normalization</h3>
<p>The final logical schema has <b>{len(names)} relations</b>: {", ".join(names[:-1])} and {names[-1]}.
Every relation is in 3NF. In every relation each determinant is a candidate key, so the schema is also in
BCNF. In the PostgreSQL implementation (Chapter 4) the three staff relations are stored in one users table
with a role column and ward-level row security, and a citizen_reports table is added for public hazard
reports.</p>
<h2 class="brk">3.3 Front End Design</h2>
<p>The front end is a Next.js web application (React, TypeScript, Tailwind CSS) with the Leaflet library for
maps. It talks to the database only through the application's REST API routes. The design follows three
rules: a map-first layout for field use, menus that depend on the user's role, and every similarity result
shows its score and source case so the supervisor can verify it.</p>
{table(["Module", "Users", "Purpose"], fe_rows)}
"""


def build_chapter3(er_png, schema_png):
    arch = fitz.Archive()
    arch.add(open(er_png, "rb").read(), "er.png")
    arch.add(open(schema_png, "rb").read(), "schema.png")
    story = fitz.Story(html=chapter3_html(), user_css=CSS, archive=arch)
    out = fitz.open()
    page_rect = fitz.Rect(0, 0, 612, 792)
    where = fitz.Rect(72, 72, 540, 725)
    more = True
    buf = fitz.DocumentWriter(os.path.join(TMP, "ch3.pdf"))
    while more:
        dev = buf.begin_page(page_rect)
        more, _ = story.place(where)
        story.draw(dev)
        buf.end_page()
    buf.close()
    out = fitz.open(os.path.join(TMP, "ch3.pdf"))
    return out


def add_footers(doc, first_pno):
    for i, page in enumerate(doc):
        num = str(first_pno + i)
        w = fitz.get_text_length(num, fontname="tiro", fontsize=11)
        page.insert_text((306 - w / 2, 754), num, fontname="tiro", fontsize=11)


def heading_pages(doc):
    """{heading prefix: printed page number} for every heading in the report."""
    found = {}
    for i, page in enumerate(doc):
        if i < 5:  # cover, certificate, declaration, TOC
            continue
        for b in page.get_text("dict")["blocks"]:
            for line in b.get("lines", []):
                txt = "".join(s["text"] for s in line["spans"]).replace("​", "").strip()
                if not txt or "Bold" not in line["spans"][0]["font"] and "bold" not in line["spans"][0]["font"]:
                    continue
                key = txt.split(" ")[0] if txt[0].isdigit() else txt.split(" ")[0] + " " + (txt.split(" ") + [""])[1]
                found.setdefault(key, i + 1 - FOOTER_OFFSET)
    return found


def fix_toc(doc, pages):
    for pno in (3, 4):
        page = doc[pno]
        lines = []
        for b in page.get_text("dict")["blocks"]:
            for line in b.get("lines", []):
                for s in line["spans"]:
                    lines.append(s)
        labels = [s for s in lines if s["bbox"][0] < 300 and s["text"].strip()]
        nums = [s for s in lines if s["bbox"][0] > 500 and s["text"].strip().isdigit()]
        for n in nums:
            lab = min(labels, key=lambda s: abs(s["bbox"][1] - n["bbox"][1]))
            if abs(lab["bbox"][1] - n["bbox"][1]) > 3:
                continue
            t = lab["text"].replace("​", "").strip()
            key = t.split(" ")[0] if t[0].isdigit() else " ".join(t.split(" ")[:2])
            key = {"REFERENCES": "REFERENCES"}.get(t, key)
            new = pages.get(key)
            if new is None or str(new) == n["text"].strip():
                continue
            r = fitz.Rect(n["bbox"])
            page.add_redact_annot(r + (-2, -1, 2, 1))
            page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
            bold = "Bold" in n["font"]
            txt = str(new)
            w = fitz.get_text_length(txt, fontname="tibo" if bold else "tiro", fontsize=n["size"])
            page.insert_text((r.x1 - w, n["origin"][1]), txt, fontname="tibo" if bold else "tiro",
                             fontsize=n["size"])
            print(f"TOC {t}: {n['text'].strip()} -> {txt}")


def fix_typo(doc):
    page = doc[5]
    for r in page.search_for("supervisor.analysis."):
        page.add_redact_annot(r)
        page.apply_redactions(images=fitz.PDF_REDACT_IMAGE_NONE)
        page.insert_text((r.x0, r.y1 - 2.6), "supervisor.", fontname="tiro", fontsize=12)


def main():
    os.makedirs(TMP, exist_ok=True)
    if not os.path.exists(BAK):
        shutil.copy2(PDF, BAK)
    src = fitz.open(BAK)
    er_png, schema_png = os.path.join(TMP, "er_v2.png"), os.path.join(TMP, "schema_v2.png")
    draw_er(er_png)
    draw_schema(schema_png)
    ch3 = build_chapter3(er_png, schema_png)
    old_n = CH3_LAST - CH3_FIRST + 1
    if len(ch3) != old_n:
        sys.exit(f"Chapter 3 is {len(ch3)} pages, needs {old_n} to keep later page numbers; adjust layout")
    add_footers(ch3, CH3_FIRST + 1 - FOOTER_OFFSET)

    out = fitz.open()
    out.insert_pdf(src, to_page=CH3_FIRST - 1)
    out.insert_pdf(ch3)
    out.insert_pdf(src, from_page=CH3_LAST + 1)
    assert len(out) == len(src)
    pages = heading_pages(out)
    fix_toc(out, pages)
    fix_typo(out)
    out.save(PDF, garbage=4, deflate=True)
    print(PDF, len(out), "pages")


if __name__ == "__main__":
    main()
