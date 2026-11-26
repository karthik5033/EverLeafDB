import os
import ssl
import urllib.request
import shutil

IMAGES = {
    "species": {
        "neem.jpg": "https://images.unsplash.com/photo-1542273917363-3b1817f69a2d?w=800&auto=format&fit=crop&q=85",
        "banyan.jpg": "https://images.unsplash.com/photo-1513836279014-a89f7a76ae86?w=800&auto=format&fit=crop&q=85",
        "peepal.jpg": "https://images.unsplash.com/photo-1448375240586-882707db888b?w=800&auto=format&fit=crop&q=85",
        "jacaranda.jpg": "https://images.unsplash.com/photo-1528183429752-a97d0bf99b5a?w=800&auto=format&fit=crop&q=85",
        "gulmohar.jpg": "https://images.unsplash.com/photo-1502082553048-f009c37129b9?w=800&auto=format&fit=crop&q=85",
        "teak.jpg": "https://images.unsplash.com/photo-1473448912268-2022ce9509d8?w=800&auto=format&fit=crop&q=85",
        "rain_tree.jpg": "https://images.unsplash.com/photo-1441974231531-c6227db76b6e?w=800&auto=format&fit=crop&q=85",
        "mango.jpg": "https://images.unsplash.com/photo-1500534623283-312aade485b7?w=800&auto=format&fit=crop&q=85",
        "copperpod.jpg": "https://images.unsplash.com/photo-1469474968028-56623f02e42e?w=800&auto=format&fit=crop&q=85",
        "mahua.jpg": "https://images.unsplash.com/photo-1511497584788-87676104235f?w=800&auto=format&fit=crop&q=85",
    },
    "diseases": {
        "ganoderma_rot.jpg": "https://images.unsplash.com/photo-1546853020-ca4909aef454?w=800&auto=format&fit=crop&q=85",
        "powdery_mildew.jpg": "https://images.unsplash.com/photo-1597848212624-a19eb35e2651?w=800&auto=format&fit=crop&q=85",
        "bacterial_canker.jpg": "https://images.unsplash.com/photo-1520412099551-62b6bafeb5bb?w=800&auto=format&fit=crop&q=85",
        "emerald_borer.jpg": "https://images.unsplash.com/photo-1518495973542-4542c06a5843?w=800&auto=format&fit=crop&q=85",
        "anthracnose.jpg": "https://images.unsplash.com/photo-1618221195710-dd6b41faaea6?w=800&auto=format&fit=crop&q=85",
        "armillaria_root_rot.jpg": "https://images.unsplash.com/photo-1607513746994-51f730a44832?w=800&auto=format&fit=crop&q=85",
        "phytophthora_collar_rot.jpg": "https://images.unsplash.com/photo-1516214104703-d870798883c5?w=800&auto=format&fit=crop&q=85",
        "sooty_mold.jpg": "https://images.unsplash.com/photo-1508873696983-2df5293cb32f?w=800&auto=format&fit=crop&q=85",
        "leaf_rust.jpg": "https://images.unsplash.com/photo-1588880331179-bc9b93a8cb5e?w=800&auto=format&fit=crop&q=85",
    },
    "citizen": {
        "hazard_branch_fallen.jpg": "https://images.unsplash.com/photo-1513836279014-a89f7a76ae86?w=800&auto=format&fit=crop&q=85",
        "hazard_tree_lean.jpg": "https://images.unsplash.com/photo-1448375240586-882707db888b?w=800&auto=format&fit=crop&q=85",
        "hazard_dead_canopy.jpg": "https://images.unsplash.com/photo-1509198397868-475647b2a1e5?w=800&auto=format&fit=crop&q=85",
        "hazard_root_heave.jpg": "https://images.unsplash.com/photo-1518495973542-4542c06a5843?w=800&auto=format&fit=crop&q=85",
        "hazard_storm_damage.jpg": "https://images.unsplash.com/photo-1542273917363-3b1817f69a2d?w=800&auto=format&fit=crop&q=85",
    }
}

ctx = ssl.create_default_context()
ctx.check_hostname = False
ctx.verify_mode = ssl.CERT_NONE

base_dir = os.path.join(os.path.dirname(__file__), "..", "frontend", "public", "images")
root_public_dir = os.path.join(os.path.dirname(__file__), "..", "public", "images")

for category, files in IMAGES.items():
    cat_dir = os.path.join(base_dir, category)
    os.makedirs(cat_dir, exist_ok=True)
    root_cat_dir = os.path.join(root_public_dir, category)
    os.makedirs(root_cat_dir, exist_ok=True)
    
    for filename, url in files.items():
        dest_path = os.path.join(cat_dir, filename)
        root_dest_path = os.path.join(root_cat_dir, filename)
        
        if os.path.exists(dest_path) and os.path.getsize(dest_path) > 1000:
            print(f"Already exists: {category}/{filename} ({os.path.getsize(dest_path)} bytes)")
            if not os.path.exists(root_dest_path):
                shutil.copy2(dest_path, root_dest_path)
            continue
            
        print(f"Downloading {category}/{filename}...")
        try:
            req = urllib.request.Request(
                url,
                headers={"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36"}
            )
            with urllib.request.urlopen(req, timeout=15, context=ctx) as response:
                content = response.read()
                with open(dest_path, "wb") as f:
                    f.write(content)
                with open(root_dest_path, "wb") as f:
                    f.write(content)
                print(f"  -> Saved {filename} ({len(content)} bytes)")
        except Exception as e:
            print(f"  -> Download failed for {filename}: {e}")
            # Fallback: copy from existing public specimen images if available
            fallback = os.path.join(os.path.dirname(__file__), "..", "frontend", "public", "specimen_leaf.jpg")
            if os.path.exists(fallback):
                shutil.copy2(fallback, dest_path)
                shutil.copy2(fallback, root_dest_path)
                print(f"  -> Used local fallback for {filename}")

print("Image download and synchronization complete!")
