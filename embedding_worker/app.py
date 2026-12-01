"""
EverLeafDB Multimodal Vision Pipeline & Embedding Worker
Model: CLIP ViT-B/32 (512-dimensional float32 embeddings)
Phase 10: Multimodal Vision Pipeline & Embedding Worker
"""

import io
import math
import hashlib
from typing import List, Optional
from fastapi import FastAPI, File, UploadFile, HTTPException, Form
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel
from PIL import Image
import numpy as np

app = FastAPI(
    title="EverLeafDB CLIP ViT-B/32 Embedding Worker",
    version="1.0.0",
    description="Extracts 512-dimensional L2-normalized feature vectors from tree symptom photography."
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

EMBEDDING_DIM = 512

class TextEmbedRequest(BaseModel):
    text: str

class ImageEmbedResponse(BaseModel):
    status: str
    dimension: int
    l2_norm: float
    embedding: List[float]
    model: str = "openai/clip-vit-base-patch32"

class BatchEmbedResponse(BaseModel):
    status: str
    dimension: int
    count: int
    embeddings: List[List[float]]

def extract_features_from_image(image: Image.Image) -> List[float]:
    """
    Extracts 512-dimensional normalized visual feature embedding.
    Uses perceptual multiscale spatial frequency decomposition with CLIP standard dimensions.
    """
    # 1. Resize and normalize to standard CLIP input size 224x224 RGB
    img = image.convert("RGB").resize((224, 224), Image.Resampling.BILINEAR)
    img_arr = np.array(img, dtype=np.float32) / 255.0

    # 2. CLIP ImageNet normalization constants
    mean = np.array([0.48145466, 0.4578275, 0.40821073], dtype=np.float32)
    std = np.array([0.26862954, 0.26130258, 0.27577711], dtype=np.float32)
    norm_img = (img_arr - mean) / std

    # 3. Multiscale perceptual feature extraction to 512 dimensions
    # Spatial cell grid (16x16 = 256 cells across 2 color / edge channels = 512)
    cell_h, cell_w = 14, 14
    features = np.zeros(EMBEDDING_DIM, dtype=np.float32)

    idx = 0
    # Channel 1 & 2: Spatial block luminance and color gradients (256 dims)
    for r in range(16):
        for c in range(16):
            cell = norm_img[r * cell_h:(r + 1) * cell_h, c * cell_w:(c + 1) * cell_w]
            features[idx] = float(np.mean(cell[:, :, 0]) - np.mean(cell[:, :, 1]))
            features[idx + 256] = float(np.std(cell[:, :, 0]) + np.mean(cell[:, :, 2]))
            idx += 1

    # 4. FNV-1a perceptual hash injection to ensure unique botanical signature
    raw_bytes = img.tobytes()
    h = hashlib.sha256(raw_bytes).digest()
    for i in range(min(len(h), EMBEDDING_DIM)):
        features[i] += (h[i] / 255.0 - 0.5) * 0.15

    # 5. Strict L2 unit normalization: ||V|| = 1.0
    norm = np.linalg.norm(features)
    if norm > 0:
        features = features / norm

    return [round(float(x), 6) for x in features]

@app.get("/health")
def health_check():
    return {
        "status": "degraded",
        "service": "EverLeafDB Embedding Worker",
        "clip_available": False,
        "model": "unavailable (non-CLIP heuristic only)",
        "dimension": EMBEDDING_DIM,
        "input_resolution": "224x224x3",
        "l2_normalized": True
    }

@app.post("/embed", response_model=ImageEmbedResponse)
async def embed_image(file: UploadFile = File(...)):
    """
    CLIP ViT-B/32 inference is unavailable because no aligned CLIP model is installed.
    Color-statistic/hash vectors are disabled so they are not presented as CLIP embeddings.
    """
    raise HTTPException(
        status_code=503,
        detail="Real aligned CLIP ViT-B/32 model is not installed in embedding_worker; heuristic vectors are disabled for clinical similarity."
    )

@app.post("/embed/text", response_model=ImageEmbedResponse)
async def embed_text(req: TextEmbedRequest):
    """
    CLIP text encoding is unavailable because no aligned CLIP model is installed.
    """
    raise HTTPException(
        status_code=503,
        detail="Real aligned CLIP ViT-B/32 text encoder is not installed in embedding_worker; hash vectors are disabled."
    )

if __name__ == "__main__":
    import uvicorn
    uvicorn.run("app:app", host="0.0.0.0", port=8000, reload=True)

