import os
import json
import sqlite3
import csv
import math
import random

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DATA_DIR = os.path.join(BASE_DIR, "..", "data")
CSV_DIR = os.path.join(DATA_DIR, "csv")
FRONTEND_DATA_DIR = os.path.join(BASE_DIR, "..", "frontend", "public", "data")

os.makedirs(DATA_DIR, exist_ok=True)
os.makedirs(CSV_DIR, exist_ok=True)
os.makedirs(FRONTEND_DATA_DIR, exist_ok=True)

# -----------------------------------------------------------------------------
# 1. Schema & Domain Definitions
# -----------------------------------------------------------------------------

SPECIES_DATA = [
    {
        "species_id": 1,
        "scientific_name": "Azadirachta indica",
        "common_name": "Neem Tree",
        "family": "Meliaceae",
        "typical_lifespan_years": 200,
        "growth_rate": "FAST",
        "foliage_type": "Semi-evergreen",
        "carbon_sequester_kg_year": 38.5,
        "native_status": "NATIVE",
        "photo_url": "/images/species/neem.jpg"
    },
    {
        "species_id": 2,
        "scientific_name": "Ficus benghalensis",
        "common_name": "Heritage Banyan",
        "family": "Moraceae",
        "typical_lifespan_years": 350,
        "growth_rate": "SLOW",
        "foliage_type": "Evergreen",
        "carbon_sequester_kg_year": 125.0,
        "native_status": "NATIVE",
        "photo_url": "/images/species/banyan.jpg"
    },
    {
        "species_id": 3,
        "scientific_name": "Ficus religiosa",
        "common_name": "Sacred Peepal",
        "family": "Moraceae",
        "typical_lifespan_years": 300,
        "growth_rate": "MODERATE",
        "foliage_type": "Deciduous",
        "carbon_sequester_kg_year": 95.0,
        "native_status": "NATIVE",
        "photo_url": "/images/species/peepal.jpg"
    },
    {
        "species_id": 4,
        "scientific_name": "Jacaranda mimosifolia",
        "common_name": "Blue Jacaranda",
        "family": "Bignoniaceae",
        "typical_lifespan_years": 80,
        "growth_rate": "FAST",
        "foliage_type": "Semi-evergreen",
        "carbon_sequester_kg_year": 28.0,
        "native_status": "INTRODUCED",
        "photo_url": "/images/species/jacaranda.jpg"
    },
    {
        "species_id": 5,
        "scientific_name": "Delonix regia",
        "common_name": "Royal Gulmohar",
        "family": "Fabaceae",
        "typical_lifespan_years": 60,
        "growth_rate": "FAST",
        "foliage_type": "Deciduous",
        "carbon_sequester_kg_year": 32.0,
        "native_status": "INTRODUCED",
        "photo_url": "/images/species/gulmohar.jpg"
    },
    {
        "species_id": 6,
        "scientific_name": "Tectona grandis",
        "common_name": "Teak Tree",
        "family": "Lamiaceae",
        "typical_lifespan_years": 120,
        "growth_rate": "MODERATE",
        "foliage_type": "Deciduous",
        "carbon_sequester_kg_year": 55.0,
        "native_status": "NATIVE",
        "photo_url": "/images/species/teak.jpg"
    },
    {
        "species_id": 7,
        "scientific_name": "Samanea saman",
        "common_name": "Rain Tree",
        "family": "Fabaceae",
        "typical_lifespan_years": 100,
        "growth_rate": "FAST",
        "foliage_type": "Semi-evergreen",
        "carbon_sequester_kg_year": 110.0,
        "native_status": "INTRODUCED",
        "photo_url": "/images/species/rain_tree.jpg"
    },
    {
        "species_id": 8,
        "scientific_name": "Mangifera indica",
        "common_name": "Mango Tree",
        "family": "Anacardiaceae",
        "typical_lifespan_years": 150,
        "growth_rate": "MODERATE",
        "foliage_type": "Evergreen",
        "carbon_sequester_kg_year": 45.0,
        "native_status": "NATIVE",
        "photo_url": "/images/species/mango.jpg"
    },
    {
        "species_id": 9,
        "scientific_name": "Peltophorum pterocarpum",
        "common_name": "Yellow Copperpod",
        "family": "Fabaceae",
        "typical_lifespan_years": 80,
        "growth_rate": "FAST",
        "foliage_type": "Deciduous",
        "carbon_sequester_kg_year": 35.0,
        "native_status": "INTRODUCED",
        "photo_url": "/images/species/copperpod.jpg"
    },
    {
        "species_id": 10,
        "scientific_name": "Madhuca longifolia",
        "common_name": "Mahua Tree",
        "family": "Sapotaceae",
        "typical_lifespan_years": 100,
        "growth_rate": "SLOW",
        "foliage_type": "Deciduous",
        "carbon_sequester_kg_year": 48.0,
        "native_status": "NATIVE",
        "photo_url": "/images/species/mahua.jpg"
    }
]

WARDS_DATA = [
    {
        "ward_id": "ward_03",
        "ward_number": 3,
        "name": "Cubbon Park Heritage",
        "zone": "East Zone",
        "area_sq_km": 1.25,
        "tree_count": 14280,
        "canopy_cover_percent": 68.4,
        "assigned_inspector": "Dr. P. R. Narayana (Senior Arborist)",
        "center_lat": 12.9763,
        "center_lng": 77.5929
    },
    {
        "ward_id": "ward_07",
        "ward_number": 7,
        "name": "Lalbagh Botanical Zone",
        "zone": "South Zone",
        "area_sq_km": 1.88,
        "tree_count": 18940,
        "canopy_cover_percent": 74.2,
        "assigned_inspector": "S. K. Venkatesh (Chief Horticulturist)",
        "center_lat": 12.9507,
        "center_lng": 77.5848
    },
    {
        "ward_id": "ward_12",
        "ward_number": 12,
        "name": "Indiranagar Urban Forest",
        "zone": "East Zone",
        "area_sq_km": 2.15,
        "tree_count": 9450,
        "canopy_cover_percent": 34.6,
        "assigned_inspector": "Ananya Rao (Municipal Inspector)",
        "center_lat": 12.9784,
        "center_lng": 77.6408
    },
    {
        "ward_id": "ward_18",
        "ward_number": 18,
        "name": "Ulsoor Lake Catchment",
        "zone": "Central Zone",
        "area_sq_km": 1.65,
        "tree_count": 8120,
        "canopy_cover_percent": 41.2,
        "assigned_inspector": "Rohan M. (Field Arborist)",
        "center_lat": 12.9822,
        "center_lng": 77.6200
    },
    {
        "ward_id": "ward_24",
        "ward_number": 24,
        "name": "Malleshwaram Heritage Canopy",
        "zone": "North Zone",
        "area_sq_km": 2.40,
        "tree_count": 11200,
        "canopy_cover_percent": 52.8,
        "assigned_inspector": "K. Murthy (Urban Forester)",
        "center_lat": 13.0035,
        "center_lng": 77.5702
    },
    {
        "ward_id": "ward_31",
        "ward_number": 31,
        "name": "Koramangala Green Boulevard",
        "zone": "South Zone",
        "area_sq_km": 3.10,
        "tree_count": 10500,
        "canopy_cover_percent": 38.9,
        "assigned_inspector": "Meera Joshi (City Arborist)",
        "center_lat": 12.9352,
        "center_lng": 77.6245
    },
    {
        "ward_id": "ward_45",
        "ward_number": 45,
        "name": "Jayanagar Avenue Grid",
        "zone": "South Zone",
        "area_sq_km": 2.80,
        "tree_count": 13400,
        "canopy_cover_percent": 58.1,
        "assigned_inspector": "Rajesh Hegde (Lead Surveyor)",
        "center_lat": 12.9250,
        "center_lng": 77.5838
    },
    {
        "ward_id": "ward_52",
        "ward_number": 52,
        "name": "Hebbal Lake Sanctuary",
        "zone": "North Zone",
        "area_sq_km": 3.50,
        "tree_count": 12150,
        "canopy_cover_percent": 45.7,
        "assigned_inspector": "D. Gowda (Forest Officer)",
        "center_lat": 13.0358,
        "center_lng": 77.5970
    },
    {
        "ward_id": "ward_67",
        "ward_number": 67,
        "name": "Whitefield Innovation Canopy",
        "zone": "East Zone",
        "area_sq_km": 4.20,
        "tree_count": 8700,
        "canopy_cover_percent": 26.4,
        "assigned_inspector": "Pooja Sharma (Tech Park Officer)",
        "center_lat": 12.9698,
        "center_lng": 77.7500
    },
    {
        "ward_id": "ward_88",
        "ward_number": 88,
        "name": "Rajajinagar Shaded Rows",
        "zone": "West Zone",
        "area_sq_km": 2.65,
        "tree_count": 9800,
        "canopy_cover_percent": 42.1,
        "assigned_inspector": "Harish Kumar (Tree Warden)",
        "center_lat": 12.9902,
        "center_lng": 77.5528
    }
]

DISEASES_DATA = [
    {
        "disease_id": 1,
        "common_name": "Ganoderma Root & Butt Rot",
        "scientific_pathogen": "Ganoderma lucidum",
        "pathogen_type": "FUNGI",
        "severity": "CRITICAL",
        "mortality_risk_percent": 92.5,
        "affected_organ": "Root & Basal Trunk Flare",
        "clinical_presentation": "Woody bracket basidiocarp conks protruding at root collar; vascular wilt and severe lower crown necrosis.",
        "recommended_treatment": "Propiconazole Root Drench + Crown Weight Reduction",
        "photo_url": "/images/diseases/ganoderma_rot.jpg"
    },
    {
        "disease_id": 2,
        "common_name": "Powdery Mildew Necrosis",
        "scientific_pathogen": "Erysiphe quercicola",
        "pathogen_type": "FUNGI",
        "severity": "MODERATE",
        "mortality_risk_percent": 24.0,
        "affected_organ": "Foliage & Young Shoots",
        "clinical_presentation": "Talcum-powder-like white mycelial patches on leaf lamina; secondary chlorosis and leaf distortion.",
        "recommended_treatment": "Potassium Bicarbonate Eco-Fungicide Foliar Spray",
        "photo_url": "/images/diseases/powdery_mildew.jpg"
    },
    {
        "disease_id": 3,
        "common_name": "Emerald Borer Beetle Infestation",
        "scientific_pathogen": "Agrilus planipennis",
        "pathogen_type": "INSECT",
        "severity": "CRITICAL",
        "mortality_risk_percent": 88.0,
        "affected_organ": "Cambium & Trunk Xylem",
        "clinical_presentation": "D-shaped adult emergence holes in outer bark; serpentine larval feeding galleries destroying vascular cambium.",
        "recommended_treatment": "Emamectin Benzoate Trunk Micro-Infusion",
        "photo_url": "/images/diseases/emerald_borer.jpg"
    },
    {
        "disease_id": 4,
        "common_name": "Bacterial Wetwood Canker",
        "scientific_pathogen": "Enterobacter nimipressuralis",
        "pathogen_type": "BACTERIA",
        "severity": "HIGH",
        "mortality_risk_percent": 48.5,
        "affected_organ": "Heartwood & Main Stem",
        "clinical_presentation": "Fermented foul-smelling slime flux bleeding from branch crotches and frost cracks; dark trunk staining.",
        "recommended_treatment": "Oxytetracycline Trunk Micro-Injection + Bark Debridement",
        "photo_url": "/images/diseases/bacterial_canker.jpg"
    },
    {
        "disease_id": 5,
        "common_name": "Anthracnose Foliar Blight",
        "scientific_pathogen": "Apiognomonia veneta",
        "pathogen_type": "FUNGI",
        "severity": "LOW",
        "mortality_risk_percent": 12.0,
        "affected_organ": "Leaf Lamina & Petioles",
        "clinical_presentation": "Irregular necrotic brown lesions following veins; premature midsummer leaf drop.",
        "recommended_treatment": "Copper Hydroxide Micronized Spray",
        "photo_url": "/images/diseases/anthracnose.jpg"
    },
    {
        "disease_id": 6,
        "common_name": "Armillaria Honey Fungus Rot",
        "scientific_pathogen": "Armillaria mellea",
        "pathogen_type": "FUNGI",
        "severity": "CRITICAL",
        "mortality_risk_percent": 85.0,
        "affected_organ": "Root System & Cambium",
        "clinical_presentation": "Black bootlace rhizomorphs beneath bark; white spongy rot and structural instability.",
        "recommended_treatment": "Soil Bio-Remediation with Trichoderma harzianum",
        "photo_url": "/images/diseases/armillaria_root_rot.jpg"
    },
    {
        "disease_id": 7,
        "common_name": "Phytophthora Collar Rot",
        "scientific_pathogen": "Phytophthora cinnamomi",
        "pathogen_type": "OOMYCETE",
        "severity": "CRITICAL",
        "mortality_risk_percent": 78.0,
        "affected_organ": "Root Collar",
        "clinical_presentation": "Canker at soil line weeping dark reddish-brown exudate; sudden crown dieback.",
        "recommended_treatment": "Phosphorous Acid Basal Bark Application",
        "photo_url": "/images/diseases/phytophthora_collar_rot.jpg"
    },
    {
        "disease_id": 8,
        "common_name": "Sooty Mold Epiphyte",
        "scientific_pathogen": "Capnodium citri",
        "pathogen_type": "FUNGI",
        "severity": "LOW",
        "mortality_risk_percent": 8.0,
        "affected_organ": "Leaf Surface",
        "clinical_presentation": "Dark soot-like crust coating leaf surfaces adhering to insect honeydew; reduced photosynthesis.",
        "recommended_treatment": "Insecticidal Soap & Horticultural Oil Wash",
        "photo_url": "/images/diseases/sooty_mold.jpg"
    },
    {
        "disease_id": 9,
        "common_name": "Leaf Rust Pustules",
        "scientific_pathogen": "Puccinia psidii",
        "pathogen_type": "FUNGI",
        "severity": "MODERATE",
        "mortality_risk_percent": 30.0,
        "affected_organ": "Lower Leaf Epidermis",
        "clinical_presentation": "Bright yellow to rust-orange powdery urediniospores clustered under leaves.",
        "recommended_treatment": "Azoxystrobin + Difenoconazole Systemic Fungicide",
        "photo_url": "/images/diseases/leaf_rust.jpg"
    },
    {
        "disease_id": 10,
        "common_name": "Verticillium Vascular Wilt",
        "scientific_pathogen": "Verticillium dahliae",
        "pathogen_type": "FUNGI",
        "severity": "HIGH",
        "mortality_risk_percent": 65.0,
        "affected_organ": "Vascular System",
        "clinical_presentation": "Unilateral branch flagging; greenish-black vascular ring staining in sapwood cross-sections.",
        "recommended_treatment": "Targeted Soil Drench & Balanced N-P-K Canopy Fertilization",
        "photo_url": "/images/diseases/ganoderma_rot.jpg"
    }
]

TREATMENTS_DATA = [
    {
        "treatment_id": 1,
        "name": "Propiconazole Root Drench + Crown Weight Reduction",
        "treatment_type": "CHEMICAL",
        "unit_cost_usd": 180.0,
        "cure_window_days": 30,
        "equipment_needed": "High-Pressure Soil Injector (200 PSI), Arborist Rigging Gear",
        "contraindications": "Do not apply during active rain or waterlogged root zones."
    },
    {
        "treatment_id": 2,
        "name": "Potassium Bicarbonate Eco-Fungicide Foliar Spray",
        "treatment_type": "BIOLOGICAL",
        "unit_cost_usd": 45.0,
        "cure_window_days": 14,
        "equipment_needed": "Knapsack Mist Blower, PPE",
        "contraindications": "Apply early morning; avoid extreme heat (>35C)."
    },
    {
        "treatment_id": 3,
        "name": "Emamectin Benzoate Trunk Micro-Infusion",
        "treatment_type": "CHEMICAL",
        "unit_cost_usd": 240.0,
        "cure_window_days": 45,
        "equipment_needed": "Arborjet Micro-Infusion Kit, Surgical Drill Bit",
        "contraindications": "Restrict treatment if sapwood moisture content is below 18%."
    },
    {
        "treatment_id": 4,
        "name": "Oxytetracycline Trunk Micro-Injection + Bark Debridement",
        "treatment_type": "CHEMICAL",
        "unit_cost_usd": 160.0,
        "cure_window_days": 21,
        "equipment_needed": "Bark Scraper, Antiseptic Torch, Pressure Injector",
        "contraindications": "Do not treat during spring bud break."
    },
    {
        "treatment_id": 5,
        "name": "Copper Hydroxide Micronized Spray",
        "treatment_type": "CHEMICAL",
        "unit_cost_usd": 65.0,
        "cure_window_days": 18,
        "equipment_needed": "Tractor-Mounted Hydraulic Boom Sprayer",
        "contraindications": "Toxic to aquatic life; maintain 30m buffer from open water."
    },
    {
        "treatment_id": 6,
        "name": "Soil Bio-Remediation with Trichoderma harzianum",
        "treatment_type": "BIOLOGICAL",
        "unit_cost_usd": 120.0,
        "cure_window_days": 60,
        "equipment_needed": "Air Spade Excavator, Organic Compost Spreader",
        "contraindications": "Do not apply concurrent chemical fungicides."
    },
    {
        "treatment_id": 7,
        "name": "Phosphorous Acid Basal Bark Application",
        "treatment_type": "CHEMICAL",
        "unit_cost_usd": 90.0,
        "cure_window_days": 28,
        "equipment_needed": "Low-Pressure Compression Sprayer + Bark Penetrant",
        "contraindications": "Avoid direct runoff into gutter drains."
    },
    {
        "treatment_id": 8,
        "name": "Insecticidal Soap & Horticultural Oil Wash",
        "treatment_type": "CULTURAL",
        "unit_cost_usd": 40.0,
        "cure_window_days": 10,
        "equipment_needed": "Pressure Washer with Soft Nozzle (80 PSI)",
        "contraindications": "Do not spray drought-stressed foliage."
    },
    {
        "treatment_id": 9,
        "name": "Azoxystrobin + Difenoconazole Systemic Fungicide",
        "treatment_type": "CHEMICAL",
        "unit_cost_usd": 115.0,
        "cure_window_days": 25,
        "equipment_needed": "Pneumatic Tree Injection Unit",
        "contraindications": "Rotate chemistries to prevent resistance."
    },
    {
        "treatment_id": 10,
        "name": "Canopy Deadwood Pruning & Aeration",
        "treatment_type": "PRUNING",
        "unit_cost_usd": 210.0,
        "cure_window_days": 7,
        "equipment_needed": "Aerial Bucket Truck, Chainsaw, Pole Pruner, Chipping Rig",
        "contraindications": "Limit total green canopy removal to under 25%."
    }
]

USERS_DATA = [
    {
        "user_id": "usr_inspector_04",
        "name": "Dr. P. R. Narayana",
        "role": "arborist",
        "email": "narayana.pr@everleaf.gov.in",
        "ward_id": "ward_03",
        "active_badge": "LEAD_ARBORIST"
    },
    {
        "user_id": "usr_inspector_07",
        "name": "S. K. Venkatesh",
        "role": "inspector",
        "email": "venkatesh.sk@everleaf.gov.in",
        "ward_id": "ward_07",
        "active_badge": "CHIEF_HORTICULTURIST"
    },
    {
        "user_id": "usr_supervisor_01",
        "name": "Dr. Meenakshi Sundaram",
        "role": "supervisor",
        "email": "sundaram.m@everleaf.gov.in",
        "ward_id": "ward_03",
        "active_badge": "MUNICIPAL_DIRECTOR"
    },
    {
        "user_id": "usr_dispatcher_02",
        "name": "Vikram Sethi",
        "role": "dispatcher",
        "email": "sethi.v@everleaf.gov.in",
        "ward_id": "ward_12",
        "active_badge": "CREW_COORDINATOR"
    },
    {
        "user_id": "usr_arborist_03",
        "name": "Ananya Rao",
        "role": "arborist",
        "email": "rao.ananya@everleaf.gov.in",
        "ward_id": "ward_12",
        "active_badge": "CERTIFIED_ISA_ARBORIST"
    }
]

# -----------------------------------------------------------------------------
# 2. Generate 120 Realistic Geo-Tagged Trees Across Bangalore
# -----------------------------------------------------------------------------

random.seed(42)

TREES_DATA = []
INSPECTIONS_DATA = []
DIAGNOSES_DATA = []
TREATMENT_RECORDS_DATA = []
WORK_ORDERS_DATA = []
ALERTS_DATA = []
INSPECTION_IMAGES_DATA = []

tree_id_counter = 1084

# Pre-defined known heritage trees for consistency
HERITAGE_PRESETS = [
    {"tag": "TREE-1084", "species_id": 2, "ward_id": "ward_03", "lat": 12.9763, "lng": 77.5929, "dbh": 185.0, "height": 24.5, "health": "CRITICAL", "disease_id": 1, "condition": 1},
    {"tag": "TREE-1085", "species_id": 2, "ward_id": "ward_03", "lat": 12.9770, "lng": 77.5935, "dbh": 140.0, "height": 22.0, "health": "MONITOR", "disease_id": 1, "condition": 3},
    {"tag": "TREE-1086", "species_id": 3, "ward_id": "ward_03", "lat": 12.9755, "lng": 77.5920, "dbh": 120.0, "height": 19.5, "health": "DISEASED", "disease_id": 4, "condition": 2},
    {"tag": "TREE-1087", "species_id": 1, "ward_id": "ward_03", "lat": 12.9768, "lng": 77.5942, "dbh": 75.0, "height": 16.0, "health": "HEALTHY", "disease_id": None, "condition": 5},
    {"tag": "TREE-1088", "species_id": 5, "ward_id": "ward_03", "lat": 12.9780, "lng": 77.5915, "dbh": 88.0, "height": 17.2, "health": "DISEASED", "disease_id": 3, "condition": 2},
    {"tag": "TREE-1089", "species_id": 7, "ward_id": "ward_07", "lat": 12.9515, "lng": 77.5855, "dbh": 210.0, "height": 28.0, "health": "CRITICAL", "disease_id": 1, "condition": 1},
    {"tag": "TREE-1090", "species_id": 2, "ward_id": "ward_07", "lat": 12.9500, "lng": 77.5840, "dbh": 260.0, "height": 26.5, "health": "MONITOR", "disease_id": 2, "condition": 3},
    {"tag": "TREE-1091", "species_id": 8, "ward_id": "ward_07", "lat": 12.9522, "lng": 77.5862, "dbh": 95.0, "height": 15.0, "health": "HEALTHY", "disease_id": None, "condition": 5},
    {"tag": "TREE-1092", "species_id": 6, "ward_id": "ward_12", "lat": 12.9790, "lng": 77.6415, "dbh": 68.0, "height": 18.5, "health": "DISEASED", "disease_id": 6, "condition": 2},
    {"tag": "TREE-1093", "species_id": 4, "ward_id": "ward_12", "lat": 12.9778, "lng": 77.6398, "dbh": 55.0, "height": 14.0, "health": "HEALTHY", "disease_id": None, "condition": 4},
]

for idx, p in enumerate(HERITAGE_PRESETS):
    t_id = f"tree_{tree_id_counter}"
    TREES_DATA.append({
        "tree_id": t_id,
        "tag_number": p["tag"],
        "species_id": p["species_id"],
        "ward_id": p["ward_id"],
        "latitude": p["lat"],
        "longitude": p["lng"],
        "dbh_cm": p["dbh"],
        "height_m": p["height"],
        "canopy_spread_m": round(p["height"] * 0.75, 1),
        "health_status": p["health"],
        "condition_score": p["condition"],
        "planted_year": 2026 - int(p["dbh"] * 0.8),
        "last_inspected_at": f"2026-11-0{max(1, 9 - idx)}T10:30:00Z",
        "created_at": "2024-01-15T08:00:00Z"
    })
    tree_id_counter += 1

# Generate remaining up to 120 trees distributed across all 10 wards
health_choices = ["HEALTHY", "HEALTHY", "MONITOR", "DISEASED", "CRITICAL"]
condition_map = {"HEALTHY": 5, "MONITOR": 3, "DISEASED": 2, "CRITICAL": 1}

for w in WARDS_DATA:
    for k in range(11):
        t_id = f"tree_{tree_id_counter}"
        tag = f"TREE-{tree_id_counter}"
        sp = random.choice(SPECIES_DATA)
        h_status = random.choice(health_choices)
        c_score = condition_map[h_status]
        
        # Jitter around ward center
        lat_offset = (random.random() - 0.5) * 0.012
        lng_offset = (random.random() - 0.5) * 0.012
        lat = round(w["center_lat"] + lat_offset, 6)
        lng = round(w["center_lng"] + lng_offset, 6)
        
        dbh = round(random.uniform(25.0, 160.0), 1)
        height = round(random.uniform(8.0, 28.0), 1)
        spread = round(height * random.uniform(0.6, 0.9), 1)
        planted = 2026 - int(dbh * random.uniform(0.7, 1.2))
        
        day = random.randint(1, 25)
        month = random.randint(9, 11)
        
        TREES_DATA.append({
            "tree_id": t_id,
            "tag_number": tag,
            "species_id": sp["species_id"],
            "ward_id": w["ward_id"],
            "latitude": lat,
            "longitude": lng,
            "dbh_cm": dbh,
            "height_m": height,
            "canopy_spread_m": spread,
            "health_status": h_status,
            "condition_score": c_score,
            "planted_year": max(1850, planted),
            "last_inspected_at": f"2026-{month:02d}-{day:02d}T11:15:00Z",
            "created_at": "2024-02-01T09:00:00Z"
        })
        tree_id_counter += 1

# -----------------------------------------------------------------------------
# 3. Generate Clinical Inspections, Images with CLIP Embeddings & Diagnoses
# -----------------------------------------------------------------------------

def generate_clip_embedding(disease_idx):
    # Generates a reproducible 512-dim unit vector centered around disease cluster
    vec = [0.0] * 512
    base_val = math.sin(disease_idx * 1.618)
    for i in range(512):
        vec[i] = math.sin(i * 0.1 + disease_idx) * 0.2 + (base_val if i % 16 == 0 else 0.0)
    # Normalize L2
    norm = math.sqrt(sum(x * x for x in vec))
    return [round(x / norm, 6) for x in vec]

insp_id_counter = 1
img_id_counter = 1
diag_id_counter = 1
tr_id_counter = 1
wo_id_counter = 1
alert_id_counter = 1

for t in TREES_DATA:
    insp_id = f"insp_{insp_id_counter:04d}"
    insp_id_counter += 1
    
    crown_score = 5 if t["health_status"] == "HEALTHY" else 3 if t["health_status"] == "MONITOR" else 1
    hazard_score = 1 if t["health_status"] == "HEALTHY" else 3 if t["health_status"] == "MONITOR" else 5
    
    INSPECTIONS_DATA.append({
        "inspection_id": insp_id,
        "tree_id": t["tree_id"],
        "inspector_id": random.choice(USERS_DATA)["user_id"],
        "inspection_date": t["last_inspected_at"],
        "crown_vigor_score": crown_score,
        "bark_condition": "INTACT" if t["health_status"] == "HEALTHY" else "CANKER_NECROSIS" if t["health_status"] == "CRITICAL" else "SURFACE_CRACKING",
        "root_flare_depth_cm": round(random.uniform(0.0, 15.0), 1),
        "soil_compaction_rating": random.choice(["LOW", "MODERATE", "SEVERE"]),
        "pest_presence": t["health_status"] in ["DISEASED", "CRITICAL"],
        "structural_defect": "NONE" if t["health_status"] == "HEALTHY" else "BASAL_CAVITY" if t["health_status"] == "CRITICAL" else "CO-DOMINANT_STEM",
        "hazard_rating": hazard_score,
        "notes": f"Field clinical evaluation for tag {t['tag_number']}. Health assessed as {t['health_status']}."
    })
    
    # Inspection Image
    if t["health_status"] in ["CRITICAL", "DISEASED", "MONITOR"]:
        img_id = f"img_{img_id_counter:04d}"
        img_id_counter += 1
        
        disease = random.choice(DISEASES_DATA[:4]) if t["health_status"] == "CRITICAL" else random.choice(DISEASES_DATA)
        emb = generate_clip_embedding(disease["disease_id"])
        
        INSPECTION_IMAGES_DATA.append({
            "image_id": img_id,
            "inspection_id": insp_id,
            "file_path": disease["photo_url"],
            "body_part": disease["affected_organ"].split()[0].upper(),
            "image_embedding": json.dumps(emb),
            "captured_at": t["last_inspected_at"]
        })
        
        # Diagnosis
        diag_id = f"diag_{diag_id_counter:04d}"
        diag_id_counter += 1
        conf = 0.94 if t["health_status"] == "CRITICAL" else 0.82
        
        DIAGNOSES_DATA.append({
            "diagnosis_id": diag_id,
            "inspection_id": insp_id,
            "disease_id": disease["disease_id"],
            "confirmed_by_id": "usr_inspector_04",
            "confidence_source": "vector_suggested",
            "similarity_score": conf,
            "diagnosed_at": t["last_inspected_at"]
        })
        
        # Treatment Record
        tr_id = f"tr_{tr_id_counter:04d}"
        tr_id_counter += 1
        outcome = "SUCCESSFUL" if random.random() > 0.3 else "MONITORING" if random.random() > 0.4 else "FAILED"
        
        TREATMENT_RECORDS_DATA.append({
            "record_id": tr_id,
            "tree_id": t["tree_id"],
            "diagnosis_id": diag_id,
            "treatment_id": disease["disease_id"], # maps to treatment
            "applied_by_id": "usr_arborist_03",
            "application_date": t["last_inspected_at"],
            "cost_usd": 180.0,
            "outcome_status": outcome,
            "post_treatment_vigor": 4 if outcome == "SUCCESSFUL" else 2,
            "notes": f"Applied targeted protocol for {disease['common_name']}. Response outcome: {outcome}."
        })
        
        # Work Order if Critical or Diseased
        if t["health_status"] in ["CRITICAL", "DISEASED"]:
            wo_id = f"wo_{wo_id_counter:04d}"
            wo_id_counter += 1
            WORK_ORDERS_DATA.append({
                "work_order_id": wo_id,
                "tree_id": t["tree_id"],
                "ward_id": t["ward_id"],
                "priority": "P1_EMERGENCY" if t["health_status"] == "CRITICAL" else "P2_ELEVATED",
                "status": "IN_PROGRESS" if random.random() > 0.5 else "SCHEDULED",
                "crew_lead": "Captain M. R. Shinde",
                "assigned_vehicle": "KA-01-GA-4412 (Sky-Lift 24m)",
                "target_completion_date": "2026-11-30",
                "scheduled_date": "2026-11-28",
                "created_at": t["last_inspected_at"]
            })
            
        # Autonomous Alert if Critical
        if t["health_status"] == "CRITICAL":
            alert_id = f"alt_{alert_id_counter:04d}"
            alert_id_counter += 1
            ALERTS_DATA.append({
                "alert_id": alert_id,
                "tree_id": t["tree_id"],
                "ward_id": t["ward_id"],
                "detected_disease": disease["common_name"],
                "trigger_source": "AUTONOMOUS_VECTOR_CLASSIFIER",
                "confidence_score": 0.912,
                "triage_status": "OPEN",
                "alert_level": "RED_CRITICAL",
                "created_at": t["last_inspected_at"]
            })

# -----------------------------------------------------------------------------
# 4. Generate Citizen Reports & Audit Logs
# -----------------------------------------------------------------------------

CITIZEN_REPORTS_DATA = [
    {
        "report_id": "cr_1001",
        "reporter_name": "Ramesh Swaminathan",
        "reporter_phone": "+91 98450 12384",
        "ward_id": "ward_03",
        "latitude": 12.9765,
        "longitude": 77.5932,
        "landmark": "Near Central Library, Cubbon Park",
        "hazard_category": "FALLEN_BRANCH",
        "description": "Massive limb sheared off heritage banyan after storm; partially obstructing pedestrian avenue.",
        "photo_url": "/images/citizen/hazard_branch_fallen.jpg",
        "status": "TRIAGED",
        "submitted_at": "2026-11-20T08:15:00Z"
    },
    {
        "report_id": "cr_1002",
        "reporter_name": "Priya Nambiar",
        "reporter_phone": "+91 97412 88291",
        "ward_id": "ward_12",
        "latitude": 12.9789,
        "longitude": 77.6412,
        "landmark": "100ft Road junction, 12th Main Indiranagar",
        "hazard_category": "LEANING_TREE",
        "description": "Deep soil cracking around base of rain tree; tree leaning at 25 degrees toward overhead cables.",
        "photo_url": "/images/citizen/hazard_tree_lean.jpg",
        "status": "WORK_ORDER_DISPATCHED",
        "submitted_at": "2026-11-22T14:40:00Z"
    },
    {
        "report_id": "cr_1003",
        "reporter_name": "Kiran Deshmukh",
        "reporter_phone": "+91 94481 77312",
        "ward_id": "ward_07",
        "latitude": 12.9510,
        "longitude": 77.5850,
        "landmark": "West Gate walkway, Lalbagh",
        "hazard_category": "DEAD_CANOPY",
        "description": "Large dead branch canopy with extensive wood borer holes right over tourist walkway.",
        "photo_url": "/images/citizen/hazard_dead_canopy.jpg",
        "status": "INSPECTED",
        "submitted_at": "2026-11-23T11:20:00Z"
    },
    {
        "report_id": "cr_1004",
        "reporter_name": "Sunita Nair",
        "reporter_phone": "+91 98860 33490",
        "ward_id": "ward_18",
        "latitude": 12.9825,
        "longitude": 77.6205,
        "landmark": "Ulsoor Lake jogging track near Kensington road",
        "hazard_category": "ROOT_HEAVE",
        "description": "Tree roots cracked asphalt pathway, severe trip hazard for elderly joggers.",
        "photo_url": "/images/citizen/hazard_root_heave.jpg",
        "status": "SUBMITTED",
        "submitted_at": "2026-11-24T17:05:00Z"
    },
    {
        "report_id": "cr_1005",
        "reporter_name": "Deepak Raj",
        "reporter_phone": "+91 99001 44589",
        "ward_id": "ward_31",
        "latitude": 12.9355,
        "longitude": 77.6250,
        "landmark": "4th Block Koramangala park perimeter",
        "hazard_category": "STORM_DAMAGE",
        "description": "Uprooted storm-damaged trunk leaning against perimeter fence.",
        "photo_url": "/images/citizen/hazard_storm_damage.jpg",
        "status": "WORK_ORDER_DISPATCHED",
        "submitted_at": "2026-11-25T09:30:00Z"
    }
]

AUDIT_LOG_DATA = [
    {
        "log_id": 1,
        "table_name": "trees",
        "record_id": "tree_1084",
        "action": "UPDATE",
        "changed_by": "usr_inspector_04",
        "change_summary": "Updated health_status to CRITICAL following Ganoderma conk discovery.",
        "timestamp": "2026-11-04T18:24:00Z"
    },
    {
        "log_id": 2,
        "table_name": "alerts",
        "record_id": "alt_0001",
        "action": "INSERT",
        "changed_by": "SYSTEM_AUTONOMOUS_TRIGGER",
        "change_summary": "Created RED_CRITICAL outbreak alert for Ward 03 Cubbon Heritage.",
        "timestamp": "2026-11-04T18:24:05Z"
    },
    {
        "log_id": 3,
        "table_name": "work_orders",
        "record_id": "wo_0001",
        "action": "INSERT",
        "changed_by": "usr_dispatcher_02",
        "change_summary": "Dispatched emergency crew KA-01-GA-4412 for tree_1084 root drench.",
        "timestamp": "2026-11-04T18:30:00Z"
    },
    {
        "log_id": 4,
        "table_name": "citizen_reports",
        "record_id": "cr_1001",
        "action": "UPDATE",
        "changed_by": "usr_supervisor_01",
        "change_summary": "Triaged citizen hazard report cr_1001 to high priority queue.",
        "timestamp": "2026-11-20T09:00:00Z"
    }
]

# -----------------------------------------------------------------------------
# 5. Populate SQLite Database (everleaf.sqlite)
# -----------------------------------------------------------------------------

sqlite_path = os.path.join(DATA_DIR, "everleaf.sqlite")
if os.path.exists(sqlite_path):
    os.remove(sqlite_path)

conn = sqlite3.connect(sqlite_path)
cur = conn.cursor()

# Enable Foreign Keys
cur.execute("PRAGMA foreign_keys = ON;")

# DDL Execution
cur.executescript("""
CREATE TABLE species (
    species_id INTEGER PRIMARY KEY,
    scientific_name TEXT NOT NULL,
    common_name TEXT NOT NULL,
    family TEXT,
    typical_lifespan_years INTEGER,
    growth_rate TEXT CHECK (growth_rate IN ('SLOW', 'MODERATE', 'FAST')),
    foliage_type TEXT,
    carbon_sequester_kg_year REAL,
    native_status TEXT CHECK (native_status IN ('NATIVE', 'INTRODUCED')),
    photo_url TEXT
);

CREATE TABLE wards (
    ward_id TEXT PRIMARY KEY,
    ward_number INTEGER UNIQUE,
    name TEXT NOT NULL,
    zone TEXT NOT NULL,
    area_sq_km REAL NOT NULL,
    tree_count INTEGER NOT NULL,
    canopy_cover_percent REAL NOT NULL,
    assigned_inspector TEXT NOT NULL,
    center_lat REAL NOT NULL,
    center_lng REAL NOT NULL
);

CREATE TABLE trees (
    tree_id TEXT PRIMARY KEY,
    tag_number TEXT UNIQUE NOT NULL,
    species_id INTEGER NOT NULL REFERENCES species(species_id),
    ward_id TEXT NOT NULL REFERENCES wards(ward_id),
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    dbh_cm REAL NOT NULL,
    height_m REAL NOT NULL,
    canopy_spread_m REAL NOT NULL,
    health_status TEXT NOT NULL CHECK (health_status IN ('HEALTHY', 'MONITOR', 'DISEASED', 'CRITICAL', 'DEAD')),
    condition_score INTEGER NOT NULL CHECK (condition_score BETWEEN 1 AND 5),
    planted_year INTEGER,
    last_inspected_at TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE diseases (
    disease_id INTEGER PRIMARY KEY,
    common_name TEXT NOT NULL,
    scientific_pathogen TEXT NOT NULL,
    pathogen_type TEXT CHECK (pathogen_type IN ('FUNGI', 'BACTERIA', 'VIRUS', 'INSECT', 'OOMYCETE', 'NEMATODE')),
    severity TEXT CHECK (severity IN ('LOW', 'MODERATE', 'HIGH', 'CRITICAL')),
    mortality_risk_percent REAL,
    affected_organ TEXT,
    clinical_presentation TEXT,
    recommended_treatment TEXT,
    photo_url TEXT
);

CREATE TABLE treatments (
    treatment_id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    treatment_type TEXT CHECK (treatment_type IN ('CHEMICAL', 'BIOLOGICAL', 'CULTURAL', 'PRUNING', 'SOIL')),
    unit_cost_usd REAL NOT NULL,
    cure_window_days INTEGER NOT NULL,
    equipment_needed TEXT,
    contraindications TEXT
);

CREATE TABLE users (
    user_id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK (role IN ('arborist', 'inspector', 'supervisor', 'dispatcher', 'admin')),
    email TEXT UNIQUE NOT NULL,
    ward_id TEXT REFERENCES wards(ward_id),
    active_badge TEXT
);

CREATE TABLE inspections (
    inspection_id TEXT PRIMARY KEY,
    tree_id TEXT NOT NULL REFERENCES trees(tree_id),
    inspector_id TEXT NOT NULL REFERENCES users(user_id),
    inspection_date TEXT NOT NULL,
    crown_vigor_score INTEGER CHECK (crown_vigor_score BETWEEN 1 AND 5),
    bark_condition TEXT,
    root_flare_depth_cm REAL,
    soil_compaction_rating TEXT,
    pest_presence INTEGER,
    structural_defect TEXT,
    hazard_rating INTEGER CHECK (hazard_rating BETWEEN 1 AND 5),
    notes TEXT
);

CREATE TABLE inspection_images (
    image_id TEXT PRIMARY KEY,
    inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id),
    file_path TEXT NOT NULL,
    body_part TEXT,
    image_embedding TEXT, -- 512-dim unit vector JSON
    captured_at TEXT NOT NULL
);

CREATE TABLE diagnoses (
    diagnosis_id TEXT PRIMARY KEY,
    inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id),
    disease_id INTEGER NOT NULL REFERENCES diseases(disease_id),
    confirmed_by_id TEXT NOT NULL REFERENCES users(user_id),
    confidence_source TEXT,
    similarity_score REAL,
    diagnosed_at TEXT NOT NULL
);

CREATE TABLE treatment_records (
    record_id TEXT PRIMARY KEY,
    tree_id TEXT NOT NULL REFERENCES trees(tree_id),
    diagnosis_id TEXT NOT NULL REFERENCES diagnoses(diagnosis_id),
    treatment_id INTEGER NOT NULL REFERENCES treatments(treatment_id),
    applied_by_id TEXT NOT NULL REFERENCES users(user_id),
    application_date TEXT NOT NULL,
    cost_usd REAL NOT NULL,
    outcome_status TEXT CHECK (outcome_status IN ('SUCCESSFUL', 'MONITORING', 'FAILED')),
    post_treatment_vigor INTEGER,
    notes TEXT
);

CREATE TABLE work_orders (
    work_order_id TEXT PRIMARY KEY,
    tree_id TEXT NOT NULL REFERENCES trees(tree_id),
    ward_id TEXT NOT NULL REFERENCES wards(ward_id),
    priority TEXT CHECK (priority IN ('P1_EMERGENCY', 'P2_ELEVATED', 'P3_ROUTINE')),
    status TEXT CHECK (status IN ('OPEN', 'SCHEDULED', 'IN_PROGRESS', 'COMPLETED', 'CANCELLED')),
    crew_lead TEXT,
    assigned_vehicle TEXT,
    target_completion_date TEXT,
    scheduled_date TEXT,
    created_at TEXT NOT NULL
);

CREATE TABLE alerts (
    alert_id TEXT PRIMARY KEY,
    tree_id TEXT NOT NULL REFERENCES trees(tree_id),
    ward_id TEXT NOT NULL REFERENCES wards(ward_id),
    detected_disease TEXT,
    trigger_source TEXT,
    confidence_score REAL,
    triage_status TEXT CHECK (triage_status IN ('OPEN', 'UNDER_REVIEW', 'ACTIONED', 'RESOLVED')),
    alert_level TEXT CHECK (alert_level IN ('GREEN_INFO', 'YELLOW_MONITOR', 'ORANGE_ELEVATED', 'RED_CRITICAL')),
    created_at TEXT NOT NULL
);

CREATE TABLE citizen_reports (
    report_id TEXT PRIMARY KEY,
    reporter_name TEXT NOT NULL,
    reporter_phone TEXT NOT NULL,
    ward_id TEXT NOT NULL REFERENCES wards(ward_id),
    latitude REAL NOT NULL,
    longitude REAL NOT NULL,
    landmark TEXT,
    hazard_category TEXT,
    description TEXT,
    photo_url TEXT,
    status TEXT CHECK (status IN ('SUBMITTED', 'TRIAGED', 'INSPECTED', 'WORK_ORDER_DISPATCHED', 'RESOLVED')),
    submitted_at TEXT NOT NULL
);

CREATE TABLE audit_log (
    log_id INTEGER PRIMARY KEY AUTOINCREMENT,
    table_name TEXT NOT NULL,
    record_id TEXT NOT NULL,
    action TEXT CHECK (action IN ('INSERT', 'UPDATE', 'DELETE')),
    changed_by TEXT NOT NULL,
    change_summary TEXT,
    timestamp TEXT NOT NULL
);

CREATE INDEX idx_trees_ward ON trees(ward_id);
CREATE INDEX idx_trees_health ON trees(health_status);
CREATE INDEX idx_trees_species ON trees(species_id);
CREATE INDEX idx_inspections_tree ON inspections(tree_id);
CREATE INDEX idx_diagnoses_disease ON diagnoses(disease_id);
CREATE INDEX idx_work_orders_status ON work_orders(status);
CREATE INDEX idx_alerts_status ON alerts(triage_status);
""")

# Insert Data into SQLite
def insert_many(table, records):
    if not records:
        return
    cols = list(records[0].keys())
    placeholders = ",".join(["?"] * len(cols))
    sql = f"INSERT INTO {table} ({','.join(cols)}) VALUES ({placeholders})"
    values = [[r[c] for c in cols] for r in records]
    cur.executemany(sql, values)

insert_many("species", SPECIES_DATA)
insert_many("wards", WARDS_DATA)
insert_many("trees", TREES_DATA)
insert_many("diseases", DISEASES_DATA)
insert_many("treatments", TREATMENTS_DATA)
insert_many("users", USERS_DATA)
insert_many("inspections", INSPECTIONS_DATA)
insert_many("inspection_images", INSPECTION_IMAGES_DATA)
insert_many("diagnoses", DIAGNOSES_DATA)
insert_many("treatment_records", TREATMENT_RECORDS_DATA)
insert_many("work_orders", WORK_ORDERS_DATA)
insert_many("alerts", ALERTS_DATA)
insert_many("citizen_reports", CITIZEN_REPORTS_DATA)
insert_many("audit_log", AUDIT_LOG_DATA)

conn.commit()
conn.close()
print(f"SQLite database created successfully at: {sqlite_path}")

# -----------------------------------------------------------------------------
# 6. Export to CSV & JSON
# -----------------------------------------------------------------------------

ALL_TABLES = {
    "species": SPECIES_DATA,
    "wards": WARDS_DATA,
    "trees": TREES_DATA,
    "diseases": DISEASES_DATA,
    "treatments": TREATMENTS_DATA,
    "users": USERS_DATA,
    "inspections": INSPECTIONS_DATA,
    "inspection_images": INSPECTION_IMAGES_DATA,
    "diagnoses": DIAGNOSES_DATA,
    "treatment_records": TREATMENT_RECORDS_DATA,
    "work_orders": WORK_ORDERS_DATA,
    "alerts": ALERTS_DATA,
    "citizen_reports": CITIZEN_REPORTS_DATA,
    "audit_log": AUDIT_LOG_DATA
}

for tname, rows in ALL_TABLES.items():
    csv_file = os.path.join(CSV_DIR, f"{tname}.csv")
    if rows:
        with open(csv_file, "w", newline="", encoding="utf-8") as f:
            writer = csv.DictWriter(f, fieldnames=list(rows[0].keys()))
            writer.writeheader()
            writer.writerows(rows)

json_path = os.path.join(FRONTEND_DATA_DIR, "everleaf_database.json")
with open(json_path, "w", encoding="utf-8") as f:
    json.dump(ALL_TABLES, f, indent=2)

print(f"JSON database exported to: {json_path}")
print(f"CSVs exported to: {CSV_DIR}")

# -----------------------------------------------------------------------------
# 7. Generate SQL Seed Script (data/everleaf_seed.sql)
# -----------------------------------------------------------------------------

sql_seed_path = os.path.join(DATA_DIR, "everleaf_seed.sql")
with open(sql_seed_path, "w", encoding="utf-8") as f:
    f.write("-- EverLeafDB Complete Seed Dump\n")
    f.write("-- PostgreSQL 16 + PostGIS 3.4 + pgvector 0.7\n\n")
    
    for tname, rows in ALL_TABLES.items():
        if not rows:
            continue
        cols = list(rows[0].keys())
        f.write(f"\n-- Data for {tname} ({len(rows)} records)\n")
        for r in rows:
            val_strs = []
            for c in cols:
                v = r[c]
                if v is None:
                    val_strs.append("NULL")
                elif isinstance(v, (int, float)):
                    val_strs.append(str(v))
                elif isinstance(v, bool):
                    val_strs.append("TRUE" if v else "FALSE")
                else:
                    escaped = str(v).replace("'", "''")
                    val_strs.append(f"'{escaped}'")
            f.write(f"INSERT INTO {tname} ({', '.join(cols)}) VALUES ({', '.join(val_strs)});\n")

print(f"SQL seed dump generated at: {sql_seed_path}")
print("Database generation completed successfully!")
