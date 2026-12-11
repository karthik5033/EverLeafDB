"""Rebuild EverLeafDB_ER_Schema_2026.pdf with Admin, Supervisor and Field_Inspector as separate entities.

Keeps page layout/header of the original PDF and swaps in two freshly drawn images:
page 1 relational schema, page 2 EER diagram (Chen notation, no tables on the diagram).
Run:  python scripts/build_er_pdf.py
"""
import math
import os
import sys

import fitz  # PyMuPDF
import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
from matplotlib.patches import Ellipse, Polygon, Rectangle

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SRC = os.path.join(ROOT, "EverLeafDB_ER_Schema_2026.pdf")
OUT = os.path.join(ROOT, "EverLeafDB_ER_Schema_2026_v2.pdf")
TMP = sys.argv[1] if len(sys.argv) > 1 else os.path.join(ROOT, "backups")
plt.rcParams["font.family"] = "DejaVu Serif"

# ----------------------------------------------------------------------------- ER
W, H = 2600, 1826  # same aspect as the image slot on page 2 (2048x1438)

ENT = {  # name: (cx, cy)
    "Species": (275, 300), "Tree": (1000, 300), "Ward": (2250, 300),
    "Alert": (590, 600), "Inspection_Image": (560, 900), "Inspection": (1000, 900),
    "Audit_Log": (1360, 490), "Admin": (1800, 490),
    "Field_Inspector": (1450, 910), "Supervisor": (2250, 910),
    "Work_Order": (1500, 1110),
    "Disease": (275, 1400), "Diagnosis": (1000, 1400), "Treatment": (1000, 1720),
}

ATTR = {  # entity: [(label, dx, dy, is_pk)]
    "Species": [("species_id", -170, 0, 1), ("common_name", -150, -75, 0), ("scientific_name", -80, -150, 0),
                ("typical_lifespan", 70, -125, 0), ("growth_rate", 140, -60, 0)],
    "Tree": [("tree_id", -165, -35, 1), ("location", -140, -110, 0), ("planting_date", -30, -165, 0),
             ("height", 95, -135, 0), ("girth", 150, -95, 0), ("status", 175, -45, 0)],
    "Ward": [("ward_id", -110, -105, 1), ("name", 0, -150, 0), ("boundary", 115, -105, 0)],
    "Alert": [("similarity_score", -60, -90, 0), ("reason", -150, -10, 0), ("alert_id", -130, 55, 1),
              ("status", -40, 95, 0)],
    "Inspection_Image": [("file_ref", -40, -90, 0), ("image_id", -170, -40, 1), ("body_part", -170, 40, 0),
                         ("image_embedding", -60, 95, 0)],
    "Inspection": [("inspection_id", -120, 60, 1), ("inspected_on", -40, 105, 0), ("health_score", 80, -95, 0),
                   ("notes", 150, -50, 0), ("notes_embedding", 130, 60, 0)],
    "Audit_Log": [("log_id", -70, -95, 1), ("action", 60, -95, 0), ("timestamp", -175, 0, 0),
                  ("table_name", -110, 80, 0), ("record_id", 40, 85, 0)],
    "Admin": [("admin_id", -60, -115, 1), ("name", 60, -120, 0), ("email", 150, -55, 0)],
    "Field_Inspector": [("email", -150, -62, 0), ("inspector_id", -20, -105, 1), ("name", 75, -125, 0)],
    "Supervisor": [("supervisor_id", 185, -55, 1), ("name", 195, 5, 0), ("email", 160, 62, 0),
                   ("zone", 40, 95, 0)],
    "Work_Order": [("order_id", -170, -55, 1), ("priority", -175, 5, 0), ("due_date", 105, -95, 0),
                   ("status", 110, 70, 0)],
    "Disease": [("disease_id", -170, 0, 1), ("name", -130, 65, 0), ("category", -45, 110, 0),
                ("severity_level", 85, 100, 0)],
    "Diagnosis": [("confidence_source", -200, 45, 0), ("diagnosis_id", -150, 95, 1),
                  ("diagnosed_on", 165, 60, 0)],
    "Treatment": [("name", -165, -35, 0), ("treatment_id", -185, 25, 1), ("typical_duration", 195, -35, 0),
                  ("method", 175, 25, 0), ("cost", 0, 75, 0)],
}

# (label, entity A, card A, entity B, card B, diamond position or None=midpoint, rel attrs [(label,dx,dy)])
REL = [
    ("Classified_As", "Species", "1", "Tree", "N", None, []),
    ("Located_In", "Tree", "N", "Ward", "1", (1680, 300), []),
    ("Susceptible_To", "Species", "M", "Disease", "N", (275, 1120), []),
    ("Undergoes", "Tree", "1", "Inspection", "N", (1000, 590), []),
    ("Raises", "Tree", "1", "Alert", "N", (780, 450), []),
    ("Triggers", "Inspection", "1", "Alert", "N", (780, 750), []),
    ("Has_Image", "Inspection", "1", "Inspection_Image", "N", (790, 900), []),
    ("Leads_To", "Inspection", "1", "Diagnosis", "N", (1000, 1150), []),
    ("Identified_As", "Disease", "1", "Diagnosis", "N", (640, 1400), []),
    ("Treated_By", "Diagnosis", "M", "Treatment", "N", (1000, 1560),
     [("outcome", -175, 0), ("end_date", 160, -40), ("start_date", 160, 40)]),
    ("Results_In", "Diagnosis", "1", "Work_Order", "N", (1250, 1255), []),
    ("Conducts", "Field_Inspector", "1", "Inspection", "N", (1225, 905), []),
    ("Assigned_To", "Work_Order", "N", "Field_Inspector", "1", (1475, 1010), []),
    ("Issues", "Supervisor", "1", "Work_Order", "N", None, []),
    ("Confirms", "Supervisor", "1", "Diagnosis", "N", (1600, 1400), []),
    ("Oversees", "Supervisor", "M", "Ward", "N", (2250, 605), [("assigned_at", 150, 0)]),
    ("Works_In", "Field_Inspector", "N", "Ward", "1", None, []),
    ("Maintains", "Admin", "1", "Audit_Log", "N", (1580, 490), []),
]

EH = 38  # entity box height
FLIP = {("Works_In", "Ward")}  # put this cardinality on the other side of its line


def ent_w(name):
    return len(name) * 13.5 + 46


def ell_w(label):
    return len(label) * 8.6 + 26


def rel_w(label):
    return max(130, len(label) * 9.5 + 44)


def clip_rect(cx, cy, w, h, tx, ty):
    """Point where the segment centre->(tx,ty) leaves the w x h box."""
    dx, dy = tx - cx, ty - cy
    if dx == 0 and dy == 0:
        return cx, cy
    s = min((w / 2) / abs(dx) if dx else 1e9, (h / 2) / abs(dy) if dy else 1e9)
    return cx + dx * s, cy + dy * s


def underline(ax, txt):
    fig = ax.figure
    bb = txt.get_window_extent(renderer=fig.canvas.get_renderer())
    inv = ax.transData.inverted()
    (x0, y0), (x1, y1) = inv.transform([(bb.x0, bb.y0), (bb.x1, bb.y0)])
    ax.plot([x0, x1], [y0 - 2, y1 - 2], color="black", lw=0.9, zorder=6)


def draw_er(path):
    fig = plt.figure(figsize=(W / 100, H / 100), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, W)
    ax.set_ylim(H, 0)
    ax.axis("off")
    line = dict(color="black", lw=1.2, zorder=1)

    ax.text(W / 2, 55, "EverLeafDB – Entity Relationship Diagram", ha="center", va="center",
            fontsize=26, fontweight="bold")
    ax.text(W / 2, 98, "Urban Tree Lifecycle Management with Spatial and Vector Similarity Search",
            ha="center", va="center", fontsize=14)

    # entities
    for name, (cx, cy) in ENT.items():
        w = ent_w(name)
        ax.add_patch(Rectangle((cx - w / 2, cy - EH / 2), w, EH, fc="white", ec="black", lw=1.6, zorder=3))
        ax.text(cx, cy, name, ha="center", va="center", fontsize=14, fontweight="bold", zorder=4)

    # attributes
    def attr(cx, cy, label, dx, dy, pk):
        ax.plot([cx, cx + dx], [cy, cy + dy], **line)
        ax.add_patch(Ellipse((cx + dx, cy + dy), ell_w(label), 30, fc="white", ec="black", lw=1.0, zorder=3))
        t = ax.text(cx + dx, cy + dy, label, ha="center", va="center", fontsize=10.5, zorder=4)
        if pk:
            underline(ax, t)

    for name, attrs in ATTR.items():
        cx, cy = ENT[name]
        for label, dx, dy, pk in attrs:
            attr(cx, cy, label, dx, dy, pk)

    # relationships
    for label, a, ca, b, cb, pos, rattrs in REL:
        (ax_, ay), (bx, by) = ENT[a], ENT[b]
        px, py = pos or ((ax_ + bx) / 2, (ay + by) / 2)
        ax.plot([ax_, px, bx], [ay, py, by], **line)
        rw, rh = rel_w(label), 62
        ax.add_patch(Polygon([(px - rw / 2, py), (px, py - rh / 2), (px + rw / 2, py), (px, py + rh / 2)],
                             closed=True, fc="white", ec="black", lw=1.3, zorder=3))
        ax.text(px, py, label, ha="center", va="center", fontsize=10, fontweight="bold", zorder=4)
        for ent, card in ((a, ca), (b, cb)):
            ex, ey = ENT[ent]
            bx_, by_ = clip_rect(ex, ey, ent_w(ent), EH, px, py)
            d = math.hypot(px - ex, py - ey)
            ux, uy = (px - ex) / d, (py - ey) / d
            sgn = -1 if (label, ent) in FLIP else 1
            ax.text(bx_ + ux * 20 - sgn * uy * 16, by_ + uy * 20 + sgn * ux * 16, card, ha="center", va="center",
                    fontsize=13, fontweight="bold", zorder=5)
        for rl, dx, dy in rattrs:
            attr(px, py, rl, dx, dy, 0)

    # legend
    lx, ly = 70, 1670
    ax.add_patch(Rectangle((lx, ly), 420, 135, fc="white", ec="black", lw=1.0, zorder=2))
    ax.text(lx + 15, ly + 22, "Legend", fontsize=12, fontweight="bold", va="center")
    ax.add_patch(Rectangle((lx + 15, ly + 40), 36, 20, fc="white", ec="black", lw=1.2, zorder=3))
    ax.text(lx + 62, ly + 50, "Entity", fontsize=10.5, va="center")
    ax.add_patch(Polygon([(lx + 200, ly + 50), (lx + 220, ly + 40), (lx + 240, ly + 50), (lx + 220, ly + 60)],
                         closed=True, fc="white", ec="black", lw=1.2, zorder=3))
    ax.text(lx + 250, ly + 50, "Relationship", fontsize=10.5, va="center")
    ax.add_patch(Ellipse((lx + 33, ly + 80), 36, 20, fc="white", ec="black", lw=1.0, zorder=3))
    ax.text(lx + 62, ly + 80, "Attribute (underlined = primary key)", fontsize=10.5, va="center")
    ax.text(lx + 15, ly + 112, "1 / N / M = cardinality of the relationship", fontsize=10.5, va="center")

    fig.savefig(path, dpi=160, facecolor="white")
    plt.close(fig)


# ------------------------------------------------------------------------- schema
TABLES = [  # (name, [(col, pk, fk)])
    ("SPECIES", [("species_id", 1, 0), ("common_name", 0, 0), ("scientific_name", 0, 0),
                 ("typical_lifespan", 0, 0), ("growth_rate", 0, 0)]),
    ("WARD", [("ward_id", 1, 0), ("name", 0, 0), ("boundary", 0, 0)]),
    ("ADMIN", [("admin_id", 1, 0), ("name", 0, 0), ("email", 0, 0)]),
    ("SUPERVISOR", [("supervisor_id", 1, 0), ("name", 0, 0), ("email", 0, 0), ("zone", 0, 0)]),
    ("FIELD_INSPECTOR", [("inspector_id", 1, 0), ("name", 0, 0), ("email", 0, 0), ("ward_id", 0, 1)]),
    ("SUPERVISOR_WARD", [("supervisor_id", 1, 1), ("ward_id", 1, 1), ("assigned_at", 0, 0)]),
    ("TREE", [("tree_id", 1, 0), ("species_id", 0, 1), ("ward_id", 0, 1), ("location", 0, 0),
              ("planting_date", 0, 0), ("height", 0, 0), ("girth", 0, 0), ("status", 0, 0)]),
    ("INSPECTION", [("inspection_id", 1, 0), ("tree_id", 0, 1), ("inspector_id", 0, 1), ("inspected_on", 0, 0),
                    ("health_score", 0, 0), ("notes", 0, 0), ("notes_embedding", 0, 0)]),
    ("INSPECTION_IMAGE", [("image_id", 1, 0), ("inspection_id", 0, 1), ("file_ref", 0, 0), ("body_part", 0, 0),
                          ("image_embedding", 0, 0)]),
    ("DISEASE", [("disease_id", 1, 0), ("name", 0, 0), ("category", 0, 0), ("severity_level", 0, 0)]),
    ("SPECIES_DISEASE_SUSCEPTIBILITY", [("species_id", 1, 1), ("disease_id", 1, 1)]),
    ("DIAGNOSIS", [("diagnosis_id", 1, 0), ("inspection_id", 0, 1), ("disease_id", 0, 1),
                   ("confidence_source", 0, 0), ("confirmed_by", 0, 1), ("diagnosed_on", 0, 0)]),
    ("TREATMENT", [("treatment_id", 1, 0), ("name", 0, 0), ("method", 0, 0), ("typical_duration", 0, 0),
                   ("cost", 0, 0)]),
    ("TREATMENT_RECORD", [("diagnosis_id", 1, 1), ("treatment_id", 1, 1), ("start_date", 0, 0),
                          ("end_date", 0, 0), ("outcome", 0, 0)]),
    ("WORK_ORDER", [("order_id", 1, 0), ("tree_id", 0, 1), ("diagnosis_id", 0, 1), ("assigned_to", 0, 1),
                    ("assigned_by", 0, 1), ("priority", 0, 0), ("status", 0, 0), ("due_date", 0, 0)]),
    ("ALERT", [("alert_id", 1, 0), ("tree_id", 0, 1), ("inspection_id", 0, 1), ("reason", 0, 0),
               ("similarity_score", 0, 0), ("status", 0, 0)]),
    ("AUDIT_LOG", [("log_id", 1, 0), ("admin_id", 0, 1), ("action", 0, 0), ("table_name", 0, 0),
                   ("record_id", 0, 0), ("timestamp", 0, 0)]),
]
SW, SH = 1611, 2048


def draw_schema(path):
    fig = plt.figure(figsize=(SW / 100, SH / 100), dpi=100)
    ax = fig.add_axes([0, 0, 1, 1])
    ax.set_xlim(0, SW)
    ax.set_ylim(SH, 0)
    ax.axis("off")
    ax.text(SW / 2, 45, "EverLeafDB – Relational Schema", ha="center", va="center", fontsize=30,
            fontweight="bold")
    ax.text(SW / 2, 85, "Normalized up to 3NF", ha="center", va="center", fontsize=15)
    y, pitch, rh = 132, 104, 44
    for name, cols in TABLES:
        ax.text(63, y, name, fontsize=15, fontweight="bold", va="center")
        x = 63
        for col, pk, fk in cols:
            w = len(col) * 12.5 + 46
            ax.add_patch(Rectangle((x, y + 18), w, rh, fc="white", ec="black", lw=1.4))
            t = ax.text(x + w / 2, y + 18 + rh / 2, col, ha="center", va="center", fontsize=15,
                        style="italic" if fk else "normal")
            if pk:
                underline(ax, t)
            x += w
        y += pitch
    y += 5
    ax.text(63, y, "Legend:", fontsize=14, fontweight="bold", va="center")
    t = ax.text(182, y, "underlined", fontsize=14, va="center")
    underline(ax, t)
    ax.text(288, y, " = primary key", fontsize=14, va="center")
    ax.text(567, y, "italic = foreign key", fontsize=14, style="italic", va="center")
    ax.text(63, y + 38, "inspector_id, assigned_to → FIELD_INSPECTOR;   confirmed_by, assigned_by → SUPERVISOR;"
            "   supervisor_id → SUPERVISOR", fontsize=13, va="center")
    fig.savefig(path, dpi=150, facecolor="white")
    plt.close(fig)


# --------------------------------------------------------------------------- PDF
def main():
    er_png = os.path.join(TMP, "er_v2.png")
    schema_png = os.path.join(TMP, "schema_v2.png")
    draw_er(er_png)
    draw_schema(schema_png)
    doc = fitz.open(SRC)
    # page 1: header image + schema image (largest); page 2: the ER image
    p1 = doc[0]
    xref_schema = max(p1.get_images(), key=lambda i: i[2] * i[3])[0]
    p1.replace_image(xref_schema, filename=schema_png)
    p2 = doc[1]
    p2.replace_image(p2.get_images()[0][0], filename=er_png)
    doc.save(OUT, garbage=4, deflate=True)
    print(OUT)


if __name__ == "__main__":
    main()
